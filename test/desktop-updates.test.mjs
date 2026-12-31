import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createHash, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from 'electron-updater/out/providerFactory.js';
import { AppUpdater } from 'electron-updater/out/AppUpdater.js';
import { configureUpdates, UPDATE_PUBLIC_KEY } from '../src/updateGuard.mjs';

const base = 'https://updates.example.org/releases/latest/download';
function setup(t, current, minimum) {
  const updater = new EventEmitter();
  updater.setFeedURL = options => { updater.feed = options; };
  updater.downloadUpdate = t.mock.fn(async () => {});
  const decision = t.mock.fn();
  configureUpdates(updater, base, current, minimum, decision);
  assert.equal(updater.autoDownload, false);
  assert.equal(updater.allowDowngrade, false);
  return { updater, decision };
}

for (const [current, candidate, minimum, rejection] of [
  ['1.2.3', '1.2.10', '1.2.0', null],
  ['0.11.0', '0.12.1', '0.12.1', null],
  ['0.11.0', '0.12.0', '0.12.1', 'below-minimum'],
  ['1.0.0', '0.12.1', '0.12.1', 'downgrade'],
]) {
  test(`${current} → ${candidate} with floor ${minimum}: ${rejection ?? 'explicit download'}`, t => {
    const warn = t.mock.method(console, 'warn', () => {});
    const { updater, decision } = setup(t, current, minimum);
    updater.emit('update-available', { version: candidate });
    assert.deepEqual(decision.mock.calls[0].arguments, [{ version: candidate }, rejection]);
    assert.equal(updater.downloadUpdate.mock.callCount(), rejection ? 0 : 1);
    assert.equal(warn.mock.callCount(), rejection ? 1 : 0);
    if (rejection) assert.ok(warn.mock.calls[0].arguments[0].includes(rejection));
  });
}

test('CLI signs exact bytes and the configured provider checks each platform feed before parsing', async t => {
  const { updater } = setup(t, '1.0.0', '1.0.0');
  assert.equal(updater.feed.publicKey, UPDATE_PUBLIC_KEY);
  assert.equal(createPublicKey(UPDATE_PUBLIC_KEY).asymmetricKeyType, 'ed25519');
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const dir = mkdtempSync(join(tmpdir(), 'postacim-sign-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'latest.yml');
  const bytes = Buffer.from('version: 1.1.0\r\nfiles:\r\n  - url: desktop.exe\r\n    sha512: digest\r\n');
  writeFileSync(file, bytes);
  const script = fileURLToPath(new URL('../scripts/sign-update-manifest.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, file], {
    env: { POSTACIM_UPDATE_SIGNING_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }) },
  });
  assert.equal(result.status, 0, result.stderr.toString());
  const signature = readFileSync(file + '.sig');
  let document = bytes;
  let sig = signature;
  const requests = [];
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url.href);
    if (!url.pathname.endsWith('.sig')) return new Response(document);
    return sig ? new Response(sig) : new Response(null, { status: 404 });
  });
  const warn = t.mock.method(console, 'warn', () => {});
  for (const [platform, channel] of [['win32', 'latest'], ['linux', process.arch === 'x64' ? 'latest-linux' : 'latest-linux-' + process.arch], ['darwin', 'latest-mac']]) {
    const provider = createClient({ ...updater.feed, publicKey }, updater, { platform });
    const info = await provider.getLatestVersion();
    assert.equal(info.version, '1.1.0');
    assert.equal(provider.resolveFiles(info)[0].url.href, base + '/desktop.exe');
    assert.deepEqual(requests.splice(0), [base + '/' + channel + '.yml', base + '/' + channel + '.yml.sig']);
  }
  const provider = createClient({ ...updater.feed, publicKey }, updater, { platform: 'win32' });
  await assert.rejects(createClient(updater.feed, updater, { platform: 'win32' }).getLatestVersion(), /Invalid Ed25519/);
  document = Buffer.concat([bytes, Buffer.from('\n')]);
  await assert.rejects(provider.getLatestVersion(), /Invalid Ed25519/);
  document = bytes;
  sig = signature.subarray(1);
  await assert.rejects(provider.getLatestVersion(), /Invalid Ed25519/);
  sig = null;
  await assert.rejects(provider.getLatestVersion(), /404/);
  assert.equal(warn.mock.callCount(), 4);
  assert.equal(updater.downloadUpdate.mock.callCount(), 0);
});

test('AppUpdater checks every manifest before handing an eligible artifact to the downloader', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'postacim-updater-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const app = { version: '1.0.0', userDataPath: dir, isPackaged: true, whenReady: async () => {} };
  const updater = new AppUpdater(null, app);
  updater.logger = null;
  const setFeed = updater.setFeedURL.bind(updater);
  t.mock.method(updater, 'setFeedURL', options => {
    assert.equal(options.publicKey, UPDATE_PUBLIC_KEY);
    setFeed({ ...options, publicKey });
  });
  const download = t.mock.fn(async () => []);
  updater.doDownloadUpdate = download;
  const decision = t.mock.fn();
  const warn = t.mock.method(console, 'warn', () => {});
  configureUpdates(updater, base, app.version, '1.2.0', decision);

  const digest = createHash('sha512').update(readFileSync(import.meta.filename)).digest('base64');
  const manifest = version => Buffer.from(`version: ${version}\nfiles:\n  - url: desktop-updates.test.mjs\n    sha512: ${digest}\n`);
  let bytes = manifest('1.1.0');
  let signature = sign(null, bytes, privateKey);
  t.mock.method(globalThis, 'fetch', async url => new Response(url.pathname.endsWith('.sig') ? signature : bytes));

  await updater.checkForUpdates();
  assert.equal(decision.mock.calls[0].arguments[1], 'below-minimum');
  assert.equal(download.mock.callCount(), 0);

  bytes = manifest('1.2.0');
  await assert.rejects(updater.checkForUpdates(), /Invalid Ed25519/);
  assert.equal(decision.mock.callCount(), 1);
  assert.equal(download.mock.callCount(), 0);
  assert.equal(warn.mock.callCount(), 2);

  signature = sign(null, bytes, privateKey);
  const result = await updater.checkForUpdates();
  assert.equal(result.downloadPromise, null);
  assert.equal(decision.mock.calls[1].arguments[1], null);
  assert.equal(download.mock.callCount(), 1);
  const { info, provider } = download.mock.calls[0].arguments[0].updateInfoAndProvider;
  assert.equal(info.version, '1.2.0');
  assert.equal(provider.resolveFiles(info)[0].info.sha512, digest);
});
