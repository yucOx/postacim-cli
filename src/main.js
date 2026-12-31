// postacim masaüstü — Electron sarmalayıcı.
//
// Model: ince istemci + pinned web bundle. Web uygulaması pakete gömülü
// olarak gelir ve sha256 manifest'le doğrulanarak yüklenir (aynı E2EE
// kodu, aynı oturum); bu kabuğun işi tarayıcının yapamadıkları:
//  - sunucu adresi yapılandırması (ilk açılışta sor, userData'ya kaydet)
//  - http (LAN) dağıtımlarında secure-context muafiyeti → mikrofon/kamera/
//    bildirim/pencere-içi-pencere tarayıcı kısıtı olmadan çalışır
//  - ekran paylaşımı: getDisplayMedia için yerel kaynak seçimi; Linux'ta
//    sistem sesi varsayılan çıkışı izleyen sanal mikrofonla
//  - tepsi: kapatınca tepsiye gizlenir; okunmamış sayacı rozet + ipucu
//  - her sunucu kendi kalıcı partition'ında → oturum/E2EE anahtarları karışmaz
//
// Discord ile aynı tercih: Electron + sabit Chromium. Tauri/WebKitGTK
// yolunda WebRTC (LiveKit) güvenilir değil.
import { app, BrowserWindow, Menu, Notification, Tray, desktopCapturer, dialog, ipcMain, nativeImage, screen, session, shell } from 'electron';
import { configureCameraBackend } from './camera-backend.js';
import { fitWindow } from './window-bounds.js';
import updaterPkg from 'electron-updater';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { execFile, execFileSync } from 'node:child_process';
import { createSystemAudio } from './system-audio.js';
import { blockServerLoad, compareVersions, configureUpdates, isServerPath, rejectUpdate } from './updateGuard.mjs';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const ICON = path.join(__dirname, '..', 'build', 'icon.png');
const SMOKE = process.argv.includes('--smoke');

/** Sabit dağıtım adresi — E2E koşuları POSTACIM_E2E_BASE ile yerel sunucuya
 *  yönlendirilebilir; normal kurulumlarda doğrudan bu adrese bağlanır. */
const PROD_SERVER = 'https://postacim.dev';

// smoke test gerçek kullanıcı yapılandırmasını kirletmesin — config okumadan ÖNCE
// --smoke-user=<ad> ile E2E iki instance'ı (alice/bob gibi) ayrı profile çalıştırır
const smokeUser = (process.argv.find((a) => a.startsWith('--smoke-user=')) || '').split('=')[1];
// --smoke-user tek başına da izole profil sağlar (--smoke'un quit davranışı olmadan):
// E2E iki instance'ı (alice/bob) aynı gerçek userData'ya yazmasın diye.
if (SMOKE || smokeUser) {
  app.setPath('userData', path.join(app.getPath('temp'), smokeUser ? `postacim-smoke-${smokeUser}` : 'postacim-smoke'));
}

// ---------- yapılandırma ----------

function configFile() {
  return path.join(app.getPath('userData'), 'config.json');
}

function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(configFile(), 'utf8'));
  } catch {
    return {};
  }
}

function saveConfig(patch) {
  const file = configFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const merged = { ...loadConfig(), ...patch };
  fs.writeFileSync(file, JSON.stringify(merged, null, 2));
}

/** "sunucu" → "https://sunucu"; şema yoksa https varsay. Geçersizse ''. */
function normalizeServer(raw) {
  let s = (raw ?? '').trim().replace(/\/+$/, '');
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    if (!u.hostname) return '';
    return u.origin;
  } catch {
    return '';
  }
}

function originOf(serverUrl) {
  return new URL(serverUrl).origin;
}

// Sunucu adresi tek kaynaktan gelir; E2E override hem pencereyi hem API'yi yönlendirir.
// Secure-context muafiyeti switch'i app ready'den ÖNCE yazılmalı → senkron.
const initialConfig = loadConfig();
configureCameraBackend(app.commandLine, process.platform, initialConfig.pipeWireCamera);
const serverUrl = normalizeServer(process.env.POSTACIM_E2E_BASE || PROD_SERVER);
const onionEndpoint = Boolean(serverUrl && new URL(serverUrl).hostname.toLowerCase().endsWith('.onion'));

// Sunucu ayarı bu sürümde kullanıcı arayüzünden değiştirilmiyor. Geliştirici
// sabiti bir onion adresine çevirdiyse, Tor gereksinimi başlangıç günlüğünde
// görünür olsun. normalizeServer zaten http(s) .onion origin'lerini kabul eder.
if (onionEndpoint) {
  console.info(`[server] Tor onion endpoint etkin: ${serverUrl} (Tor çalışıyor olmalı)`);
}

// LAN http dağıtımı: Chromium bu kaynağı güvenli sayar → getUserMedia,
// Notification, Document PiP açılır. Muafiyet yalnız kendi sunucu kaynağına.
if (serverUrl.startsWith('http://')) {
  app.commandLine.appendSwitch('unsafely-treat-insecure-origin-as-secure', originOf(serverUrl));
}

// her sunucu kendi kalıcı partition'ında → oturum/E2EE anahtarları karışmaz;
// pinned https kesmesi de bu partition'ın oturumuna kurulur (aşağıda)
const PARTITION = `persist:${originOf(serverUrl).replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`;

// ---------- pinned web bundle ----------
//
// postacim.dev'in SAYFA varlıkları (index.html, JS, CSS, font…) paket
// içinden: webapp/ + manifest.json (npm run web:embed üretir). Sunucudan
// yalnız /api, /ws, /livekit gider — ele geçen sunucu masaüstü istemcisine
// değiştirilmiş JS basamaz. Manifest'te olmayan varlık 403; disk üstünde
// değişmiş dosya sha256 uyuşmazlığından 500. webapp/ yoksa (build
// edilmemiş dev klonu) kesme kurulmaz, yükleme eskisi gibi sunucudan.
const WEBAPP = path.resolve(path.join(__dirname, '..', 'webapp'));
const DEV_REMOTE = process.argv.includes('--dev-remote') || process.env.POSTACIM_DEV_REMOTE === '1';

function loadPinnedManifest() {
  const file = path.join(WEBAPP, 'manifest.json');
  try {
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!manifest || !Array.isArray(manifest.files) || manifest.files.length === 0) {
      throw new Error('manifest.files eksik veya boş');
    }
    if (typeof manifest.commit !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(manifest.commit)) {
      throw new Error('manifest.commit eksik veya geçersiz');
    }
    for (const entry of manifest.files) {
      if (!entry || typeof entry.path !== 'string' || !/^\/[A-Za-z0-9._/-]+$/.test(entry.path) ||
          typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(entry.sha256)) {
        throw new Error('manifest girdisi geçersiz');
      }
    }
    return { manifest, error: null };
  } catch (error) {
    return { manifest: null, error };
  }
}

const { manifest: MANIFEST, error: MANIFEST_ERROR } = loadPinnedManifest();
/** index.html'e eklenen CSP — web'in nginx conf'undaki politikanın masaüstü
 *  uyarlaması (wss + sabit sunucu adresi). wasm-unsafe-eval şart: hash-wasm
 *  (Argon2id) ve libsodium tarayıcıda WASM derliyor (bkz. web/src/csp.test.ts);
 *  Turnstile origin'leri de nginx'teki gibi önceden açık. */
const PINNED_CSP =
  "default-src 'self'; " +
  "script-src 'self' 'wasm-unsafe-eval' https://challenges.cloudflare.com; " +
  "style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; " +
  "media-src 'self' blob:; " +
  "worker-src 'self' blob:; " +
  `connect-src 'self' ${serverUrl} ${serverUrl.replace(/^http/, 'ws')} https://challenges.cloudflare.com https://raw.githubusercontent.com; ` +
  "frame-src https://challenges.cloudflare.com; " +
  "object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'; " +
  "require-trusted-types-for 'script'; trusted-types e2ee-worker";
/** dist içinde çıkan uzantılar → content-type (net.fetch yerine kendimiz
 *  sarmaladığımız için manuel; bilinmeyen uzantı octet-stream düşer) */
const PINNED_MIME = {
  '.wasm': 'application/wasm',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.webm': 'video/webm',
};

/** paket dosyasını sha256 ile doğrulayıp döndür — dosyalar küçük, her
 *  istekte hash'lemek kabul. Disk değişmişse 500 + log. */
function servePinnedFile(entry) {
  const file = path.resolve(WEBAPP, `.${entry.path}`);
  const webappPrefix = `${WEBAPP}${path.sep}`;
  if (file !== WEBAPP && !file.startsWith(webappPrefix)) {
    console.error(`[pinned] yol webapp dışına çıkıyor: ${entry.path}`);
    return new Response('pinned yolu geçersiz', { status: 403 });
  }
  let buf;
  try {
    buf = fs.readFileSync(file);
  } catch {
    console.error(`[pinned] okunamadı: ${entry.path}`);
    return new Response('pinned varlığı okunamadı', { status: 500 });
  }
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  if (sha !== entry.sha256) {
    console.error(`[pinned] sha256 uyuşmazlığı (disk değişmiş?): ${entry.path}`);
    return new Response('pinned varlık doğrulanamadı', { status: 500 });
  }
  const headers = {
    'Content-Type': PINNED_MIME[path.extname(entry.path).toLowerCase()] ?? 'application/octet-stream',
  };
  if (entry.path === '/index.html') headers['Content-Security-Policy'] = PINNED_CSP;
  return new Response(buf, { headers });
}

/** https kesmesi — pencerenin oturumuna kurulur (global protocol.handle
 *  custom partition'ları kapsamaz; pencere PARTITION ile açılır). Varlık
 *  istekleri webapp/'ten; /api, /ws, /livekit ve öteki https trafiği gerçek
 *  ağa. net/ses.fetch protocol handler'lardan geçmez + bypass bayrağı →
 *  özyineleme yok. */
function wirePinnedWeb(ses) {
  const pinnedHost = new URL(serverUrl).hostname;
  const deniedLogged = new Set();
  const pinnedHandler = (req) => {
    let u;
    try {
      u = new URL(req.url);
    } catch {
      return ses.fetch(req, { bypassCustomProtocolHandlers: true, duplex: 'half' });
    }
    if (u.hostname === pinnedHost && isServerPath(u.pathname)) {
      if (req.mode === 'navigate' || req.headers.get('sec-fetch-mode') === 'navigate') {
        return new Response('engellendi', { status: 403 });
      }
    } else if (u.hostname === pinnedHost) {
      const rel = u.pathname === '/' ? '/index.html' : u.pathname;
      const entry = MANIFEST.files.find((f) => f.path === rel);
      if (!entry) {
        if (!deniedLogged.has(rel)) {
          deniedLogged.add(rel);
          console.warn(`[pinned] 403 (manifest dışı varlık): ${rel}`);
        }
        return new Response('engellendi: pinned manifest dışı varlık', { status: 403 });
      }
      return servePinnedFile(entry);
    }
    return ses.fetch(req, { bypassCustomProtocolHandlers: true, duplex: 'half' });
  };
  ses.protocol.handle('https', pinnedHandler);
  if (serverUrl.startsWith('http://')) ses.protocol.handle('http', pinnedHandler);
  console.log(`[pinned] web bundle aktif: ${MANIFEST.files.length} dosya, host ${pinnedHost}`);
}

// ---------- tek örnek ----------

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  void bootstrap();
}

let win = null;
let tray = null;
let quitting = false;
// son okunmamış sayacı — tepsideyken artınca Discord gibi ses + OS bildirimi
let prevUnread = 0;

// Renderer owns audio so category, channel and volume settings apply in the tray.
function syncTraySound() {
  win?.webContents.send('postacim:tray-sound', loadConfig().notifySound !== false);
}

function notifyUnreadIncrease(n) {
  try {
    const note = new Notification('postacim', {
      body: `${n} okunmamış mesaj`,
      icon: ICON,
      // tek bayrak: aynı anda birikmişse öncekinin üstüne yaz
      toastId: 'postacim-unread',
      silent: true,
    });
    note.on('click', () => {
      if (win) {
        win.show();
        win.focus();
      }
    });
    note.show();
  } catch {
    // libnotify olmayan ortam — zil yeterli
  }
}

// ---------- Linux yayın sesi ----------
// Electron'da sistem sesi (loopback) yalnız Windows/macOS'ta. Linux'ta ana
// süreç varsayılan çıkışı izleyen bir sanal mikrofon yükler; web uygulaması
// onu sıradan mikrofon gibi görüp ScreenShareAudio olarak yayınlar (bkz.
// system-audio.js). pactl yoksa her çağrı null döner → yayın sessiz devam eder.
const systemAudio =
  process.platform === 'linux'
    ? createSystemAudio(
        (args) =>
          new Promise((resolve) => {
            execFile('pactl', args, { timeout: 3000 }, (err, out) => resolve(err ? null : out));
          }),
        (args) => {
          try {
            return execFileSync('pactl', args, { timeout: 3000, encoding: 'utf8' });
          } catch {
            return null;
          }
        },
      )
    : null;

// ---------- ekran paylaşımı kaynak seçici ----------

let pickerWin = null;
/** bekleyen getDisplayMedia isteği: { callback, byId, audio } — cevaplanınca biter */
let pendingShare = null;

function openSourcePicker(sources, callback, audio) {
  // yeni istek eskiyi iptal eder
  if (pickerWin) {
    try {
      pickerWin.destroy();
    } catch {
      /* zaten kapalı */
    }
    pickerWin = null;
  }
  const byId = new Map(sources.map((s) => [s.id, s]));
  pendingShare = { callback, byId, audio };

  pickerWin = new BrowserWindow({
    width: 800,
    height: 600,
    minWidth: 420,
    minHeight: 420,
    show: false,
    backgroundColor: '#0b0e13',
    autoHideMenuBar: true,
    icon: ICON,
    parent: win ?? undefined,
    modal: !!win,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });
  pickerWin.removeMenu();
  pickerWin.on('closed', () => {
    pickerWin = null;
    finishShare(null); // iptal / pencere kapandı
  });
  pickerWin.once('ready-to-show', () => {
    if (!pickerWin) return;
    pickerWin.show();
    pickerWin.webContents.send(
      'postacim:sources',
      sources.map((s) => ({
        id: s.id,
        name: s.name,
        kind: s.id.startsWith('screen:') ? 'screen' : 'window',
        thumb: s.thumbnail.toDataURL(),
      })),
      !!audio,
    );
  });
  void pickerWin.loadFile(path.join(__dirname, 'picker.html'));
}

/** seçimi cevapla. Linux'ta ses istendiyse önce sistem sesi sanal mikrofonu
 *  kurulur — yayın sesi o kaynaktan yakalanıyor, kurulum yayın başlamadan
 *  bitmeli. Windows'ta ses Electron'un loopback'iyle track olarak gelir. */
async function answerShare(source, callback, audio) {
  try {
    if (source && audio && systemAudio) await systemAudio.start();
    callback(source ? { video: source, ...(process.platform === 'win32' && audio ? { audio: 'loopback' } : {}) } : null);
  } catch {
    /* renderer gitti — yapacak bir şey yok */
  }
}

function finishShare(source) {
  if (!pendingShare) return;
  const { callback, audio } = pendingShare;
  pendingShare = null;
  void answerShare(source, callback, audio);
}

ipcMain.on('postacim:version', (event) => {
  event.returnValue = app.getVersion();
});

ipcMain.handle('postacim:pick-source', (event, id) => {
  if (!pickerWin || event.sender !== pickerWin.webContents) return false;
  const src = pendingShare?.byId.get(id) ?? null;
  finishShare(src);
  if (pickerWin) pickerWin.close();
  return !!src;
});

ipcMain.handle('postacim:cancel-share', (event) => {
  if (!pickerWin || event.sender !== pickerWin.webContents) return false;
  finishShare(null);
  if (pickerWin) pickerWin.close();
  return true;
});

// ---------- otomatik güncelleme ----------
// Akış: açılışta + 4 saatte bir sessiz denetim → yeni sürüm varsa arka
// planda indirilir → inince çıkışta kurulmak üzere bildirilir. Tepsideki
// "Güncellemeleri denetle" aynı akışı anında tetikler ve sonucu söyler.

let autoUpdater = null;
/** elle denetim mi → sonucu (güncel/yeni/hata) diyalogla söyle */
let manualCheck = false;
// Bilinen güvenli taban. Acil bir güvenlik geri çekmesinde paketlenmiş değeri
// değiştirmeden çalışma zamanı override'ı da kullanılabilir.
const DEFAULT_MINIMUM_ACCEPTED_VERSION = '0.12.1';

function wireUpdater() {
  if (!app.isPackaged) return;
  autoUpdater = updaterPkg.autoUpdater;
  const configuredUpdateUrl = process.env.POSTACIM_UPDATE_URL?.trim() ||
    'https://github.com/yucOx/postacim-cli/releases/latest/download';
  let updateUrl = configuredUpdateUrl;
  try {
    const parsedUpdateUrl = new URL(configuredUpdateUrl);
    const allowHttp = process.env.POSTACIM_ALLOW_INSECURE_UPDATE === '1';
    if (parsedUpdateUrl.protocol !== 'https:' && !(allowHttp && parsedUpdateUrl.protocol === 'http:')) {
      throw new Error('HTTPS gerekli');
    }
  } catch (error) {
    console.warn(`[updater] geçersiz POSTACIM_UPDATE_URL, varsayılan kullanılacak: ${error.message}`);
    updateUrl = 'https://github.com/yucOx/postacim-cli/releases/latest/download';
  }
  const minimumAccepted = process.env.POSTACIM_MINIMUM_ACCEPTED_VERSION?.trim() || DEFAULT_MINIMUM_ACCEPTED_VERSION;

  const say = (type, message, detail) => {
    void dialog.showMessageBox(win ?? null, { type, message, detail, buttons: ['Tamam'] });
  };
  if (compareVersions(app.getVersion(), minimumAccepted) < 0) {
    console.warn(`[updater] mevcut sürüm minimum kabul edilen sürümün altında: ${app.getVersion()} < ${minimumAccepted}`);
    say('warning', 'Sürüm güncellemesi gerekli', `Bu sürüm (${app.getVersion()}) artık kabul edilmiyor. Minimum sürüm ${minimumAccepted}.`);
  }

  autoUpdater.on('error', (err) => {
    console.warn('[updater] güncelleme hatası:', err);
    if (manualCheck) {
      manualCheck = false;
      say('error', 'Güncelleme denetlenemedi', String(err?.message ?? err));
    }
  });
  configureUpdates(autoUpdater, updateUrl, app.getVersion(), minimumAccepted, (info, rejection) => {
    if (rejection) {
      if (manualCheck) {
        manualCheck = false;
        say('warning', 'Güncelleme reddedildi', `Sürüm ${info.version} güvenlik politikasıyla kabul edilmedi (${rejection}).`);
      }
      return;
    }
    if (manualCheck) {
      say('info', `Yeni sürüm: ${info.version}`, 'Arka planda indiriliyor — hazır olduğunda çıkışta kurulacak.');
      manualCheck = false;
    }
  });
  autoUpdater.on('update-not-available', () => {
    if (manualCheck) {
      manualCheck = false;
      say('info', 'postacim güncel', `Sürüm ${app.getVersion()}`);
    }
  });
  autoUpdater.on('download-progress', (p) => {
    // ilerleme tepsi ipucunda — pencere açmaya değmez
    if (tray) tray.setToolTip(`postacim — güncelleme indiriliyor ${Math.floor(p.percent)}%`);
  });
  autoUpdater.on('update-downloaded', (info) => {
    const rejection = rejectUpdate({
      currentVersion: app.getVersion(),
      candidateVersion: info.version,
      minimumAccepted,
    });
    if (rejection) {
      autoUpdater.autoInstallOnAppQuit = false;
      console.warn(`[updater] indirilen sürüm kurulmadan reddedildi (${rejection}): ${info.version}`);
      return;
    }
    if (tray) tray.setToolTip('postacim');
    manualCheck = false;
    try {
      const note = new Notification('postacim', {
        body: 'Güncelleme hazır — çıkışta kurulacak',
        icon: ICON,
        toastId: 'postacim-update-ready',
        silent: true,
      });
      note.show();
    } catch (err) {
      console.warn('[updater] hazır güncelleme bildirimi gösterilemedi:', err);
    }
  });

  void autoUpdater.checkForUpdates().catch((err) => {
    console.warn('[updater] açılış güncelleme denetimi başarısız:', err);
  });
  setInterval(() => void checkForUpdates(false), 4 * 60 * 60 * 1000);
}

async function checkForUpdates(manual) {
  if (!autoUpdater) {
    if (manual) {
      void dialog.showMessageBox(win ?? null, {
        type: 'info',
        message: 'Geliştirme modu',
        detail: 'Güncelleme denetimi yalnızca kurulu uygulamada çalışır (npm run dist çıktısı).',
        buttons: ['Tamam'],
      });
    }
    return;
  }
  manualCheck = manual;
  try {
    await autoUpdater.checkForUpdates();
  } catch (err) {
    console.warn('[updater] güncelleme denetimi başarısız:', err);
    manualCheck = false;
    if (manual) {
      void dialog.showMessageBox(win ?? null, {
        type: 'error',
        message: 'Güncelleme denetlenemedi',
        detail: String(err?.message ?? err),
        buttons: ['Tamam'],
      });
    }
  }
}

async function bootstrap() {
  app.on('second-instance', () => {
    if (win) {
      win.show();
      win.focus();
    }
  });

  // Discord görünümü: menü çubuğu yok (F12/Ctrl+R kısayolları aşağıda elle bağlı)
  Menu.setApplicationMenu(null);

  await app.whenReady();

  // pinned mod: https kesmesi pencere açılmadan ÖNCE oturuma kurulur.
  // Uzak geliştirme açıkça istenmedikçe paket eksikliği fail-closed'dur.
  if (!MANIFEST && !DEV_REMOTE) {
    await dialog.showMessageBox({
      type: 'error',
      message: 'pinned bundle yok',
      detail: `webapp/manifest.json yüklenemedi veya doğrulanamadı: ${MANIFEST_ERROR?.message ?? 'bilinmeyen hata'}`,
      buttons: ['Tamam'],
    });
    app.quit();
    return;
  }
  if (MANIFEST && !DEV_REMOTE) {
    console.info(`[pinned] web commit: ${MANIFEST.commit}`);
    wirePinnedWeb(session.fromPartition(PARTITION));
  } else {
    console.warn('[pinned] uzak geliştirme modu açık (--dev-remote veya POSTACIM_DEV_REMOTE=1)');
  }

  if (!serverUrl) {
    // PROD_SERVER boş/bozuk — yanlış yapılandırma: kullanıcıya söyle, çık
    await dialog.showMessageBox({
      type: 'error',
      message: 'postacim yapılandırma hatası',
      detail: 'Sabit sunucu adresi (PROD_SERVER) tanımsız — uygulama güncellenmeli.',
      buttons: ['Tamam'],
    });
    app.quit();
    return;
  }
  createMainWindow();

  app.on('before-quit', () => {
    quitting = true;
    // PipeWire modülü istemci kapansa da kalır — sanal mikrofun arkada iz bırakmasın
    systemAudio?.stopSync();
  });
  app.on('window-all-closed', () => {
    // tepsiye gizlenme close handler'da; pencereler kapandıysa (tepsi yoksa) çık
    if (!tray || quitting) app.quit();
  });
}

// ---------- ana pencere ----------

function createMainWindow() {
  const saved = initialConfig.bounds;
  const display = saved && [saved.x, saved.y, saved.width, saved.height].every(Number.isInteger)
    ? screen.getDisplayMatching(saved)
    : screen.getPrimaryDisplay();
  const origin = originOf(serverUrl); // izin/dış bağlantı denetimlerinde

  win = new BrowserWindow({
    ...fitWindow(saved, display.workArea),
    show: false,
    backgroundColor: '#0b0e13', // ilk boyama öncesi beyaz flaş olmasın
    autoHideMenuBar: true,
    icon: ICON,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      // her sunucu kendi kalıcı partition'ında — oturum çerezi + E2EE
      // localStorage farklı sunucular arasında asla karışmaz
      partition: PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  });
  win.removeMenu();
  win.webContents.on('dom-ready', syncTraySound);

  win.once('ready-to-show', () => {
    if (win) win.show();
  });
  if (SMOKE) {
    win.webContents.once('did-finish-load', smokeDone);
    win.webContents.on('did-fail-load', (_event, code, _message, _url, mainFrame) => {
      if (mainFrame) {
        console.error('[smoke] load failed', code);
        app.exit(1);
      }
    });
  }
  wireSession(win.webContents.session, origin);
  void win.loadURL(serverUrl);
  wireWindowEvents();
  createTray();
  wireUpdater();
}

/** izinler + ekran paylaşımı + dış bağlantı — yalnız kendi sunucu kaynağına */
function wireSession(ses, origin) {
  // Cover redirects, subframes and programmatic loads as well as clicked links.
  ses.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: blockServerLoad(details, origin) });
  });

  const ALLOWED = new Set(['media', 'fullscreen', 'notifications', 'pointerLock', 'clipboard-sanitized-write']);
  ses.setPermissionRequestHandler((wc, permission, callback) => {
    try {
      callback(new URL(wc.getURL()).origin === origin && ALLOWED.has(permission));
    } catch {
      callback(false);
    }
  });
  ses.setPermissionCheckHandler((wc, permission, requestingUrl) => {
    try {
      return new URL(requestingUrl || wc.getURL()).origin === origin && ALLOWED.has(permission);
    } catch {
      return false;
    }
  });

  // Tek bir ekran olsa bile paylaşmadan önce kaynağı önizlet ve onay iste.
  // Ekran sesi: Windows'ta loopback (tüm sistem sesi), Linux'ta web
  // uygulamasının ses istemesi üzerine sanal mikrofon (answerShare).
  ses.setDisplayMediaRequestHandler(async (req, callback) => {
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 320, height: 180 },
      });
      if (!sources.length) {
        callback(null);
        return;
      }
      openSourcePicker(sources, callback, req.audioRequested);
    } catch {
      callback(null);
    }
  });

  // dış bağlantılar sistem tarayıcısında; uygulama penceresi kendi sunucusunda kalır
  const wc = win?.webContents;
  if (wc) {
    wc.setWindowOpenHandler(({ url: target }) => {
      try {
        const parsed = new URL(target);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          if (parsed.origin !== origin) void shell.openExternal(parsed.toString());
        }
      } catch {
        /* hatalı hedef — yoksay */
      }
      return { action: 'deny' };
    });
    wc.on('will-navigate', (e, target) => {
      try {
        const parsed = new URL(target);
        if (parsed.origin === origin && isServerPath(parsed.pathname)) {
          e.preventDefault();
          return;
        }
        if (parsed.origin !== origin || !['http:', 'https:'].includes(parsed.protocol)) {
          e.preventDefault();
          if (parsed.protocol === 'http:' || parsed.protocol === 'https:') void shell.openExternal(parsed.toString());
        }
      } catch {
        e.preventDefault();
      }
    });
  }
}

function wireWindowEvents() {
  if (!win) return;

  // okunmamış sayacı: web "(N) postacim" başlığı yazar → rozet + tepsi ipucu
  win.on('page-title-updated', (_e, title) => {
    const m = /^\((\d+)\)/.exec(title);
    const n = m ? Number(m[1]) : 0;
    try {
      app.setBadgeCount(n);
    } catch {
      // Unity/dock dışı ortamlar — önemsiz
    }
    if (tray) tray.setToolTip(n > 0 ? `postacim — ${n} okunmadı` : 'postacim');
    // Discord davranışı: tepsideyken (pencere gizli) yeni mesaj → ses + OS bildirimi
    if (n > prevUnread && win && !win.isVisible() && !quitting) notifyUnreadIncrease(n);
    prevUnread = n;
  });

  // kapat → tepsiye gizle (Discord, tercihe bağlı; tepsi menüsünden kapatılır).
  // Tepsi yoksa (WM desteklemiyorsa) normal kapat.
  win.on('close', (e) => {
    if (!win) return;
    saveConfig({ bounds: win.getBounds() });
    if (!quitting && tray && loadConfig().hideOnClose !== false) {
      e.preventDefault();
      win.hide();
    }
  });

  // menü yok → kısayollar elle
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type !== 'keyDown') return;
    if (DEV_REMOTE && input.key === 'F12') win?.webContents.toggleDevTools();
    else if (input.key === 'r' && (input.control || input.meta)) win?.webContents.reload();
  });
}

function createTray() {
  try {
    const icon = nativeImage.createFromPath(ICON).resize({ width: 22, height: 22 });
    tray = new Tray(icon);
    tray.setToolTip('postacim');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Göster', click: () => { if (win) { win.show(); win.focus(); } } },
        { label: 'Güncellemeleri denetle', click: () => void checkForUpdates(true) },
        { type: 'separator' },
        {
          label: 'Kapatınca tepsiye gizlen',
          type: 'checkbox',
          checked: loadConfig().hideOnClose !== false,
          click: (mi) => saveConfig({ hideOnClose: mi.checked }),
        },
        {
          label: 'Bildirim sesi (tepside)',
          type: 'checkbox',
          checked: loadConfig().notifySound !== false,
          click: (mi) => {
            saveConfig({ notifySound: mi.checked });
            syncTraySound();
          },
        },
        ...(process.platform === 'linux' ? [{
          label: 'Kamerayı PipeWire ile kullan (deneysel)',
          type: 'checkbox',
          checked: loadConfig().pipeWireCamera === true,
          click: (mi) => {
            saveConfig({ pipeWireCamera: mi.checked });
            void dialog.showMessageBox({
              type: 'info',
              title: 'Kamera ayarı kaydedildi',
              message: 'Ayar bir sonraki açılışta uygulanacak.',
              detail: 'Araman bitince tepsiden Çıkış’ı seçip postacim’i yeniden aç.' +
                (mi.checked ? '\n\nOrtak kullanım için OBS veya Brave’de de aynı PipeWire kamera kaynağını seç. Doğrudan kullanılan bir kameranın kilidi açılamaz.' : ''),
              buttons: ['Tamam'],
            });
          },
        }] : []),
        {
          label: 'Sistemle başlat',
          type: 'checkbox',
          checked: app.getLoginItemSettings().openAtLogin,
          click: (mi) => app.setLoginItemSettings({ openAtLogin: mi.checked }),
        },
        { type: 'separator' },
        {
          label: 'Çıkış',
          click: () => {
            quitting = true;
            app.quit();
          },
        },
      ]),
    );
    // sol tık: göster/gizle (KDE/GNOME alışkanlığı)
    tray.on('click', () => {
      if (win?.isVisible()) win.hide();
      else win?.show();
    });
  } catch {
    // tepsi desteklemeyen ortam — pencere davranışı normal kalır
    tray = null;
  }
}

// ---------- smoke test (--smoke): boots, pencere açılır, çık ----------

let smokeReported = false;
function smokeDone() {
  if (!SMOKE || smokeReported) return;
  smokeReported = true;
  console.log('[smoke] ok');
  setTimeout(() => app.quit(), 200);
}
if (SMOKE) {
  // güvence: herhangi bir takılmada 8 sn içinde kesin çık
  setTimeout(() => {
    if (!smokeReported) {
      console.error('[smoke] timeout');
      app.exit(1);
    }
  }, 8000);
}
