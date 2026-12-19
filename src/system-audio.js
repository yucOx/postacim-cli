// postacim masaüstü — Linux yayın sesi.
//
// Electron'da sistem sesi (loopback) yalnız Windows/macOS'ta var. Linux'ta ana
// süreç PipeWire/PulseAudio'a doğrudan erişir (portal gerekmez): varsayılan
// çıkışı izleyen bir sanal mikrofon (module-remap-source) yüklenir. Chromium
// "Monitor of …" girişlerini bilerek listelemez; sanal kaynak ise sıradan
// mikrofon gibi görünür → web uygulaması adındaki "postacim" ile tanır ve
// ScreenShareAudio olarak yayınlar. Yüklenen koda köprü/IPC açılmaz.
//
// Gereksinim: pactl (pulseaudio-utils; PipeWire'ın pulse sunucusu da kabul
// eder). Bulunamazsa her çağrı "yok" döner, yayın sessiz devam eder.

/** pactl'teki kaynak adı — bayat kopya temizliğinde de bu ad aranır */
export const SOURCE_NAME = 'postacim_system_audio';
/** Cihaz listesinde görünen ad. Etiketteki boşluklar iki kat tırnakla
 *  korunmalı: pactl argümanı boşlukta bölünüyor, tek kat tırnakta "System"
 *  kalıyor (PipeWire 1.6 üzerinde denendi) */
export const SOURCE_LABEL = 'System audio monitor (postacim)';

const POLL_MS = 1500;
/** okuyucu bitti → bu kadar boş tur sonra kaldır */
const IDLE_TICKS_AFTER_USE = 2;
/** okuyucu hiç görülmedi → yakalama paylaşımdan birkaç saniye içinde başlar,
 *  ~4 katı pay. (1.5 sn'den kısa yayınlarda tur RUNNING'i görmeyebilir; o
 *  zaman da bu süre uygulanır) */
const IDLE_TICKS_NEVER_USED = 14;

/**
 * @param {(args: string[]) => Promise<string | null>} run    pactl; hata → null
 * @param {(args: string[]) => string | null} runSync        aynı, senkron (çıkışta)
 */
export function createSystemAudio(run, runSync) {
  let module = null; // yüklediğimiz modülün index'i; null = yüklü değil
  let timer = null;
  let used = false; // yayın kaynağı en az bir kez okundu mu
  let idle = 0; // okunmayan ardışık tur

  function clearTimer() {
    if (timer !== null) clearInterval(timer);
    timer = null;
  }

  async function stop() {
    clearTimer();
    const idx = module;
    module = null;
    if (idx !== null) await run(['unload-module', String(idx)]);
  }

  /** çıkışta await edilemez — senkron yükleme kaldırma */
  function stopSync() {
    clearTimer();
    const idx = module;
    module = null;
    if (idx !== null) runSync(['unload-module', String(idx)]);
  }

  /** `pactl list short <tablo>` satırları: sütunlar boşlukla ayrılır, örnek
   *  seçim (s34-32le 2ch 48000Hz) da boşluk içerdiği için ad 2., durum son sütun */
  async function sourceRow() {
    return (await run(['list', 'short', 'sources']))
      ?.split('\n')
      .find((line) => line.trim().split(/\s+/)[1] === SOURCE_NAME);
  }

  /** önceki süreçten kalan kopya (çökmüş/kill'lenmiş uygulama): PipeWire
   *  modülü yükleyen istemci kapansa da tutar */
  async function removeStale() {
    const stale =
      (await run(['list', 'short', 'modules']))
        ?.split('\n')
        .filter((line) => line.includes('module-remap-source') && line.includes(`source_name=${SOURCE_NAME}`)) ??
      [];
    for (const line of stale) await run(['unload-module', line.trim().split(/\s+/)[0]]);
  }

  /** yayın sesi istenince çağrılır: sanal mikrofonu kur, yayın bitince kaldır */
  async function start() {
    await stop();
    await removeStale();
    const sink = (await run(['get-default-sink']))?.trim();
    const idx = sink
      ? (
          await run([
            'load-module',
            'module-remap-source',
            `source_name=${SOURCE_NAME}`,
            `master=${sink}.monitor`,
            `source_properties="device.description='${SOURCE_LABEL}'"`,
          ])
        )?.trim()
      : null;
    if (!/^\d+$/.test(idx ?? '')) return;
    module = Number(idx);
    used = false;
    idle = 0;
    timer = setInterval(async () => {
      // kaynak okunurken RUNNING, okuyucu gidince IDLE/SUSPENDED
      const running = (await sourceRow())?.trim().split(/\s+/).at(-1) === 'RUNNING';
      if (running) {
        used = true;
        idle = 0;
        return;
      }
      if (++idle >= (used ? IDLE_TICKS_AFTER_USE : IDLE_TICKS_NEVER_USED)) await stop();
    }, POLL_MS);
  }

  return { start, stop, stopSync };
}
