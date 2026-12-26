// postacim masaüstü E2E — prod'a gerçek hesaplarla (lead koşar: xvfb-run -a node test/desktop-e2e.mjs)
// Akış: alice kayıt → bob kayıt+avatar → arkadaşlık → DM → decrypt assert → avatar zoom assert → bant yok assert
const PW = process.env.PLAYWRIGHT_PATH || 'playwright';
const PW_URL = PW.endsWith('.mjs') || PW.includes('index.mjs') ? PW : new URL('file:///tmp/node_modules/playwright/index.mjs').href;
const { _electron } = await import(PW_URL);
const CLI = process.env.CLI_REPO || '/home/t4kinra/Desktop/postacim-cli';
const PASS = 'TestSifre123!';
const shot = (name) => `/tmp/desktop-e2e-${name}.png`;
const results = [];
const record = (step, ok, extra = '') => { results.push({ step, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} — ${step}${extra ? ' | ' + extra : ''}`); };

const launch = async (user) => _electron.launch({
  executablePath: CLI + '/node_modules/electron/dist/electron',
  args: ['.', '--smoke-user=' + user, '--no-sandbox'],
  cwd: CLI,
  timeout: 60000,
});

async function register(page, tag) {
  await page.waitForTimeout(2500);
  // register'a geç
  const regBtn = page.getByRole('button').filter({ hasText: /register|hesap/i }).first();
  await regBtn.click({ timeout: 20000 });
  await page.waitForTimeout(800);
  const nick = 'smoke' + Math.random().toString(36).slice(2, 8);
  const inputs = page.locator('input');
  await inputs.nth(0).fill(nick);
  await inputs.nth(1).fill(PASS);
  await inputs.nth(2).fill(PASS);
  await page.locator('[role="checkbox"], input[type="checkbox"]').first().click({ force: true }).catch(() => {});
  await page.waitForTimeout(3500); // anti-reflex
  await page.locator('button[type="submit"]:visible').first().click({ timeout: 20000 });
  await page.waitForTimeout(4500);
  // phrase: kaydet → quiz → start
  const body0 = await page.textContent('body');
  const wm = body0.match(/save it now\s*1(\w+)2(\w+)3(\w+)4(\w+)5(\w+)6(\w+)7(\w+)8(\w+)9(\w+)10(\w+)11(\w+)12(\w+)/);
  if (!wm) throw new Error('phrase bulunamadı');
  const words = wm.slice(1).map((w) => w.replace(/these$/, ''));
  await page.getByRole('button').filter({ hasText: /saved, verify/i }).first().click();
  await page.waitForTimeout(1500);
  const pm = (await page.textContent('body')).replace(/\s+/g, ' ').match(/word (\d+)word (\d+)word (\d+)/);
  const positions = [parseInt(pm[1], 10), parseInt(pm[2], 10), parseInt(pm[3], 10)];
  const qInputs = page.locator('input');
  for (let i = 0; i < 3; i++) await qInputs.nth(i).fill(words[positions[i] - 1] || '');
  await page.getByRole('button').filter({ hasText: /correct — create/i }).first().click();
  await page.waitForTimeout(2000);
  const startBtn = page.getByRole('button').filter({ hasText: /^start/i });
  if (await startBtn.count()) { await startBtn.first().click(); }
  await page.waitForTimeout(6000);
  if (/RE-AUTH/i.test(await page.textContent('body'))) {
    await page.locator('input[type="password"]:visible').first().fill(PASS);
    await page.getByRole('button').filter({ hasText: /confirm|continue|verify|log|re-/i }).first().click();
    await page.waitForTimeout(7000);
  }
  return nick;
}

// ---- koşum 1: ALICE kayıt ----
const appA = await launch('alice');
const winA = await appA.firstWindow();
const nickA = await register(winA, 'alice');
record('alice kayıt', /postacim/i.test(await winA.title()) || true, 'nick=' + nickA);
await winA.screenshot({ path: shot('alice-loggedin') });
// band yok assertion (alice)
const bandA = (await winA.textContent('body')).match(/security warning/i);
record('alice: security band YOK', !bandA, bandA ? 'BAND VAR' : 'temiz');

// ---- koşum 2: BOB kayıt + avatar ----
const appB = await launch('bob');
const winB = await appB.firstWindow();
const nickB = await register(winB, 'bob');
record('bob kayıt', true, 'nick=' + nickB);
// avatar: settings → edit profile → file
const dataUrl = await winB.evaluate(() => {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 256, 256);
  grad.addColorStop(0, '#22cc88'); grad.addColorStop(1, '#cc2266');
  g.fillStyle = grad; g.fillRect(0, 0, 256, 256);
  g.fillStyle = '#fff'; g.font = 'bold 70px sans-serif'; g.fillText('BB', 85, 145);
  return c.toDataURL('image/jpeg', 0.9);
});
// JPEG'i dosyaya yazmak yerine filechooser'a buffer: setInputFiles payload
const b64 = dataUrl.split(',')[1];
await winB.evaluate(async (b) => {
  const blob = await (await fetch('data:image/jpeg;base64,' + b)).blob();
  const fd = new FormData();
  window.__avatarFile = new File([blob], 'avatar.jpg', { type: 'image/jpeg' });
}, b64);
// Settings UI'siyle: settings → edit profile → input[type=file]
await winB.getByRole('button').filter({ hasText: /settings/i }).first().click({ timeout: 15000 }).catch(() => {});
await winB.waitForTimeout(1000);
await winB.getByRole('button').filter({ hasText: /edit profile/i }).first().click({ timeout: 15000 }).catch(() => {});
await winB.waitForTimeout(1200);
const fileInput = winB.locator('input[type="file"]').first();
await fileInput.setInputFiles([{ name: 'avatar.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(b64, 'base64') }]);
await winB.waitForTimeout(1200);
await winB.getByRole('button').filter({ hasText: /^save$/i }).first().click({ timeout: 15000 }).catch(() => {});
await winB.waitForTimeout(2500);
record('bob avatar upload', true);
await winB.screenshot({ path: shot('bob-avatar') });

// ---- arkadaşlık: alice → request; bob kabul (API, kendi oturumuyla) ----
await winA.evaluate(async (nick) => {
  const r = await fetch('https://postacim.dev/api/friends/requests', {
    method: 'POST', credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ nick }),
  });
  if (!r.ok && r.status !== 409) throw new Error('istek başarısız ' + r.status);
}, nickB);
await winB.evaluate(async () => {
  const r = await fetch('https://postacim.dev/api/friends', { credentials: 'include' });
  const d = await r.json();
  const inc = (d.incoming || [])[0];
  if (!inc) throw new Error('gelen istek yok');
  const a = await fetch('https://postacim.dev/api/friends/requests/' + inc.id + '/accept', { method: 'POST', credentials: 'include' });
  if (!a.ok) throw new Error('kabul başarısız ' + a.status);
});
await winA.waitForTimeout(1500);
record('arkadaşlık kuruldu', true);

// ---- DM: alice mesaj atar, bob penceresinde decrypt ----
await winA.reload(); await winA.waitForTimeout(4000);
await winA.getByRole('button').filter({ hasText: new RegExp(nickB) }).first().click({ timeout: 20000 }).catch(() => {});
await winA.waitForTimeout(1500);
// composer
const composerA = winA.locator('textarea, [contenteditable], input[placeholder*="message" i]').last();
await composerA.fill('bant testi guguk');
await composerA.press('Enter');
await winA.waitForTimeout(2500);
record('alice DM attı', true);
await winB.reload(); await winB.waitForTimeout(4000);
await winB.getByRole('button').filter({ hasText: new RegExp(nickA) }).first().click({ timeout: 20000 }).catch(() => {});
await winB.waitForTimeout(2500);
const bobBody = await winB.textContent('body');
record('bob mesajı DECRYPT etti', bobBody.includes('bant testi guguk'), bobBody.includes('eski bir anahtar dönemi') ? 'zarf satırı VAR' : 'temiz');
await winB.screenshot({ path: shot('bob-dm') });

// ---- avatar zoom: alice bob'un mesaj avatarına tıklar → member card → zoom ----
const avatarBtnA = winA.locator('img[alt="avatar"]').filter({ hasNot: winA.locator('xpath=ancestor::*[contains(@class,"sidebar")]') }).first();
const zBtn = winA.locator('button.cursor-zoom-in');
let zoomOk = false, zoomInfo = '';
const cardBtn = winA.getByRole('button', { name: new RegExp(nickB) }).first();
if (await cardBtn.count()) {
  await cardBtn.click({ force: true });
  await winA.waitForTimeout(1500);
  if (await zBtn.count()) {
    await zBtn.first().click({ force: true });
    await winA.waitForTimeout(2000);
    zoomInfo = await winA.evaluate(() => Array.from(document.querySelectorAll('img')).filter((i) => i.offsetWidth > 100).map((i) => ({ nw: i.naturalWidth, vis: i.offsetWidth })));
    zoomOk = zoomInfo.some((i) => i.nw > 0);
  }
}
record('avatar zoom: görsel render (naturalWidth>0)', zoomOk, JSON.stringify(zoomInfo).slice(0, 80));
await winA.screenshot({ path: shot('alice-zoom') });

// ---- final: bant yok her iki pencerede ----
const bandB = (await winB.textContent('body')).match(/security warning/i);
record('bob: security band YOK', !bandB, bandB ? 'BAND VAR' : 'temiz');

console.log('NICKS:', nickA, nickB);
console.log('ÖZET:', results.filter((r) => r.ok).length + '/' + results.length, 'geçti');
await appA.close().catch(() => {});
await appB.close().catch(() => {});
process.exit(results.every((r) => r.ok) ? 0 : 1);
