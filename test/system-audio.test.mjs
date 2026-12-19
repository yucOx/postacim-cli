// Linux yayın sesi köprüsü — sahte pactl ile. Sahte, gerçek komutun çıktı
// biçimini (pactl list short <tablo>: boşlukla ayrılmış sütunlar, örnek seçimi
// "float32le 2ch 48000Hz" boşluk içerir) PipeWire 1.6 üzerinde kaydedilen
// biçimde taklit eder. Gerçek PipeWire gerekmez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSystemAudio, SOURCE_LABEL, SOURCE_NAME } from '../src/system-audio.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LOAD_ARGS = [
  'load-module',
  'module-remap-source',
  `source_name=${SOURCE_NAME}`,
  'master=bluez_output.AA.BB.monitor',
  `source_properties="device.description='${SOURCE_LABEL}'"`,
];

/** sahte pactl: sources (name → { idx, readers }) + modules (index → arglar).
 *  Async ve senkron yollar aynı tabloyu işler. */
function fakePactl() {
  const state = { next: 500, fail: false, sources: new Map(), modules: new Map() };
  const calls = [];
  const runSyncCalls = [];
  const exec = (args) => {
    const [cmd, , table] = args;
    if (state.fail) return null;
    if (cmd === 'get-default-sink') return 'bluez_output.AA.BB\n';
    if (cmd === 'load-module') {
      const name = /(?:^|\s)source_name=(\S+)/.exec(args.join(' '))[1];
      const idx = String(state.next++);
      state.modules.set(idx, args.slice(1).join(' '));
      state.sources.set(name, { idx: String(state.next++), readers: 0 });
      return `${idx}\n`;
    }
    if (cmd === 'unload-module') {
      const gone = /source_name=(\S+)/.exec(state.modules.get(args[1]) ?? '')?.[1];
      state.modules.delete(args[1]);
      if (gone) state.sources.delete(gone);
      return '';
    }
    if (cmd === 'list' && table === 'sources') {
      return [...state.sources]
        .map(([name, s]) => `${s.idx}\t${name}\tPipeWire\tfloat32le 2ch 48000Hz\t${s.readers > 0 ? 'RUNNING' : 'IDLE'}`)
        .join('\n');
    }
    if (cmd === 'list' && table === 'modules') {
      return [...state.modules].map(([idx, a]) => `${idx} ${a}`).join('\n');
    }
    return '';
  };
  const run = async (args) => {
    calls.push(args);
    return exec(args);
  };
  const runSync = (args) => {
    calls.push([...args]);
    runSyncCalls.push(args);
    return exec(args);
  };
  return { bridge: createSystemAudio(run, runSync), state, calls, runSyncCalls };
}

test('start: varsayılan çıkışı izleyen sanal mikrofonu tam argümanla yükler', async () => {
  const { bridge, state, calls } = fakePactl();
  await bridge.start();
  assert.deepEqual(calls, [['list', 'short', 'modules'], ['get-default-sink'], LOAD_ARGS]);
  assert.ok(state.sources.has(SOURCE_NAME));
  await bridge.stop(); // yok eden setInterval testi asılı bırakmasın
});

test('yayın bitince kaldırır: okuyucu gittikten 2 tur sonra unload', async () => {
  const { bridge, state } = fakePactl();
  await bridge.start();
  state.sources.get(SOURCE_NAME).readers = 1;
  await sleep(1500 * 1.5); // 1-2 tur: RUNNING görülmüş olmalı
  assert.equal(state.modules.size, 1, 'okurken modül duruyor');
  state.sources.get(SOURCE_NAME).readers = 0;
  await sleep(1500 * 2.5); // 2 boş tur + pay
  assert.equal(state.modules.size, 0, 'okuyucu gidince kaldırıldı');
  assert.equal(state.sources.size, 0);
});

test('okuyucu başlamadıysa modül hemen kalkmaz: 21 sn\'ye kadar bekletilir', async () => {
  const { bridge, state } = fakePactl();
  await bridge.start();
  await sleep(1500 * 3.5); // 3 boş tur — henüz kaldırılmamalı
  assert.equal(state.modules.size, 1);
  await bridge.stop();
});

test('çıkışta senkron kaldırır', async () => {
  const { bridge, state, runSyncCalls } = fakePactl();
  await bridge.start();
  bridge.stopSync();
  assert.deepEqual(runSyncCalls, [['unload-module', '500']]);
  assert.equal(state.modules.size, 0);
});

test('önceki oturumdan kalan kopyayı temizler, güncel varsayılan çıkışa bağlar', async () => {
  const { bridge, state, calls } = fakePactl();
  state.modules.set('77', `module-remap-source source_name=${SOURCE_NAME} master=old.monitor`);
  state.sources.set(SOURCE_NAME, { idx: '9', readers: 0 });
  await bridge.start();
  assert.deepEqual(calls[0], ['list', 'short', 'modules']);
  assert.deepEqual(calls[1], ['unload-module', '77'], 'bayat modül kaldırıldı');
  assert.deepEqual(calls.slice(2), [['get-default-sink'], LOAD_ARGS]);
  assert.equal(state.modules.size, 1, 'yalnız yeni modül');
  assert.ok(state.modules.get('500').includes('master=bluez_output.AA.BB.monitor'));
  await bridge.stop();
});

test('pactl yoksa (her çağrı null) hata vermez, yüklenmiş modül kalmaz', async () => {
  const { bridge, state } = fakePactl();
  state.fail = true;
  await bridge.start();
  assert.equal(state.modules.size, 0);
  bridge.stopSync();
});
