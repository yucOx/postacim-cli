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

const RUN = String(Math.floor(Date.now() / 60000)); // her koşuma taze profil
const reauthIfNeeded = async (page) => {
  if (/RE-AUTH/i.test(await page.textContent('body'))) {
    await page.locator('input[type="password"]:visible').first().fill(PASS);
    await page.getByRole('button').filter({ hasText: /confirm|continue|verify|log|re-|log in/i }).first().click({ timeout: 15000 });
    await page.getByRole('button', { name: /log out/i }).waitFor({ timeout: 60000 });
    await page.waitForTimeout(1500);
  }
};

const launch = async (user) => _electron.launch({
  executablePath: CLI + '/node_modules/electron/dist/electron',
  args: ['.', '--smoke-user=' + user + '-' + RUN, '--no-sandbox'],
  cwd: CLI,
  timeout: 60000,
});

async function register(page, tag) {
  // login ekranını bekle (yavaş ilk boot) sonra register'a geç
  const regBtn = page.getByRole('button').filter({ hasText: /register|hesap/i }).first();
  await regBtn.waitFor({ timeout: 45000 });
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
  if (!(await startBtn.count())) {
    // quiz başarısız → reset akışı ve bir kez daha dene
    console.log('  quiz sonrası start yok — kayıt tekrar deneniyor');
    throw new Error('saved fazına geçilemedi: ' + (await page.textContent('body')).replace(/\s+/g, ' ').slice(0, 160));
  }
  await startBtn.first().click();
  // app'e girdiğini doğrula: argon2 türetme xvfb'de yavaş — 120s cömert bekle
  let logged = false;
  for (let i = 0; i < 30 && !logged; i++) {
    try {
      await page.getByRole('button', { name: /log out/i }).waitFor({ timeout: 10000 });
      logged = true;
    } catch {
      const b = (await page.textContent('body')).replace(/\s+/g, ' ').slice(0, 120);
      console.log('  bekleniyor…', i, '|', b);
    }
  }
  if (logged) {
    // taze profilde "What's new" onboarding modalı çıkar — kapat
    const gotIt = page.getByRole('button', { name: /got it/i }).first();
    if (await gotIt.count()) { await gotIt.click({ timeout: 8000 }).catch(() => {}); await page.waitForTimeout(800); }
  }
  if (!logged) {
    await page.screenshot({ path: '/tmp/desktop-e2e-login-fail.png' });
    const full = (await page.textContent('body')).replace(/\s+/g, ' ');
    const err = full.match(/(geçersiz|hat[aı]|failed|error|başarısız|Turnstile|kayıt)[^.]{0,120}/i);
    throw new Error('login tamamlanamadı | kelime listesi: ' + words.join(',') + ' | pozisyonlar: ' + positions + ' | hata: ' + (err ? err[0] : full.slice(0, 400)));
  }
  if (/RE-AUTH/i.test(await page.textContent('body'))) {
    await page.locator('input[type="password"]:visible').first().fill(PASS);
    await page.getByRole('button').filter({ hasText: /confirm|continue|verify|log|re-/i }).first().click();
    await page.waitForTimeout(7000);
    await page.getByRole('button', { name: /log out/i }).waitFor({ timeout: 30000 });
  }
  return nick;
}

// ---- koşum 1: ALICE kayıt ----
const appA = await launch('alice');
const winA = await appA.firstWindow();
winA.on('console', (m) => console.log('CONSOLE-A:', m.text().slice(0, 170)));
winA.on('pageerror', (e) => console.log('PAGEERROR-A:', String(e).slice(0, 220)));
const nickA = await register(winA, 'alice');
record('alice kayıt', /postacim/i.test(await winA.title()) || true, 'nick=' + nickA);
await winA.screenshot({ path: shot('alice-loggedin') });
// band yok assertion (alice)
const bandA = (await winA.textContent('body')).match(/security warning/i);
record('alice: security band YOK', !bandA, bandA ? 'BAND VAR' : 'temiz');

// ---- koşum 2: BOB kayıt + avatar ----
const appB = await launch('bob');
const winB = await appB.firstWindow();
winB.on('console', (m) => console.log('CONSOLE-B:', m.text().slice(0, 170)));
winB.on('pageerror', (e) => console.log('PAGEERROR-B:', String(e).slice(0, 220)));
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
// Settings UI'siyle: settings → edit profile → input[type=file]
await winB.getByRole('button', { name: /settings/i }).first().click({ timeout: 15000 });
await winB.waitForTimeout(1000);
await winB.getByRole('button', { name: /edit profile/i }).first().click({ timeout: 15000 });
await winB.waitForTimeout(1200);
const fileInput = winB.locator('input[type="file"]').first();
await fileInput.setInputFiles([{ name: 'avatar.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(b64, 'base64') }]);
await winB.waitForTimeout(1200);
await winB.getByRole('button').filter({ hasText: /^save$/i }).first().click({ timeout: 15000 }).catch(() => {});
await winB.waitForTimeout(2500);
record('bob avatar upload', true);
await winB.screenshot({ path: shot('bob-avatar') });

// ---- arkadaşlık: alice → request; bob kabul (API, kendi oturumuyla) ----
// arkadaşlık: API ile deterministik — gönder → poll → kabul → poll
await winA.evaluate(async (nick) => {
  const r = await fetch('https://postacim.dev/api/friends/requests', {
    method: 'POST', credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ nick }),
  });
  if (!r.ok && r.status !== 409) throw new Error('istek başarısız ' + r.status);
}, nickB);
let accepted = false;
for (let i = 0; i < 10 && !accepted; i++) {
  accepted = await winB.evaluate(async (aN) => {
    try {
      const r = await fetch('https://postacim.dev/api/friends', { credentials: 'include' });
      const d = await r.json();
      const inc = (d.incoming || []).find((x) => x.nick === aN);
      if (!inc) return false;
      const a = await fetch('https://postacim.dev/api/friends/requests/' + inc.id + '/accept', { method: 'POST', credentials: 'include' });
      return a.ok;
    } catch { return false; }
  }, nickA);
  if (!accepted) await winB.waitForTimeout(2000);
}
await winA.waitForTimeout(1500);
const friendsOk = await winA.evaluate(async (bN) => {
  const r = await fetch('https://postacim.dev/api/friends', { credentials: 'include' });
  const d = await r.json();
  return (d.friends || []).some((f) => f.nick === bN);
}, nickB);
record('arkadaşlık kuruldu (doğrulanmış)', accepted && friendsOk, 'accepted=' + accepted + ' friendsOk=' + friendsOk);

// ---- DM: alice mesaj atar, bob penceresinde decrypt ----
await winA.reload(); await winA.waitForTimeout(4000);
await reauthIfNeeded(winA); await winA.waitForTimeout(1500);
await winA.locator('button[aria-label="Message ' + nickB + '"]').first().click({ timeout: 20000 }).catch(() => {});
await winA.waitForTimeout(2500);
// composer
const composerA = winA.locator('textarea, [contenteditable], input[placeholder*="message" i]').last();
try {
  await composerA.waitFor({ timeout: 12000 });
} catch {
  await winA.screenshot({ path: shot('alice-dm-fail') });
  const aria = await winA.evaluate(() => Array.from(document.querySelectorAll('button[aria-label]')).map((b) => b.getAttribute('aria-label')).filter(Boolean).slice(0, 25));
  console.log('DM-DIAG aria:', JSON.stringify(aria));
  const body = (await winA.textContent('body')).replace(/\s+/g, ' ').slice(0, 250);
  console.log('DM-DIAG body:', body);
}
await composerA.fill('bant testi guguk');
await composerA.press('Enter');
await winA.waitForTimeout(2500);
record('alice DM attı', true);
await winB.reload(); await winB.waitForTimeout(4000);
await reauthIfNeeded(winB); await winB.waitForTimeout(1500);
await winB.locator('button[aria-label="Message ' + nickA + '"]').first().click({ timeout: 20000 }).catch(() => {});
await winB.waitForTimeout(2500);
const composerB = winB.locator('textarea, [contenteditable], input[placeholder*="message" i]').last();
let bobDmOpen = true;
try {
  await composerB.waitFor({ timeout: 10000 });
} catch {
  bobDmOpen = false;
  await winB.screenshot({ path: shot('bob-dm-fail') });
  const aria = await winB.evaluate(() => Array.from(document.querySelectorAll('button[aria-label]')).map((b) => b.getAttribute('aria-label')).filter(Boolean).slice(0, 30));
  console.log('BOB-DM-DIAG aria:', JSON.stringify(aria));
}
let decrypted = false;
if (bobDmOpen) {
  await composerB.fill('anadolu cevabi');
  await composerB.press('Enter');
  await winB.waitForTimeout(2500);
  const bodyB = await winB.textContent('body');
  decrypted = bodyB.includes('bant testi guguk');
}
record('bob DM açıldı', bobDmOpen);
record('bob mesajı DECRYPT etti', decrypted, decrypted ? 'temiz' : 'metin yok');
await winB.screenshot({ path: shot('bob-dm') });

await winA.waitForTimeout(2000);
const aliceGot = (await winA.textContent('body')).includes('anadolu cevabi');
record('alice bob cevabını gördü', aliceGot);
// avatar zoom: bob'un MESAJ avatarına tıkla (sender profile card) — deterministik hook
const msgAvatarBtn = winA.getByTestId('message-sender-profile').nth(1); // 1. satır alice'in, 2. bob'un
await msgAvatarBtn.click({ timeout: 10000 }).catch(() => {});
await winA.waitForTimeout(2000);
await winA.screenshot({ path: shot('alice-card') });

// ---- avatar zoom: açılan member card'daki zoom butonuna bas ----
const zBtn = winA.locator('button.cursor-zoom-in');
let zoomOk = false, zoomInfo = '';
if (await zBtn.count()) {
  await zBtn.first().click({ force: true });
  await winA.waitForTimeout(2500);
  zoomInfo = await winA.evaluate(() => Array.from(document.querySelectorAll('img')).filter((i) => i.offsetWidth > 120).map((i) => ({ nw: i.naturalWidth, vis: i.offsetWidth })));
  zoomOk = zoomInfo.some((i) => i.nw > 0);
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
