// UYARI: Yerel koşumda POSTACIM_E2E_BASE yerel sunucuya ayarlanmalıdır.
// Varsayılan https://postacim.dev üretim ortamında gerçek hesaplar oluşturur
// ve anahtar defterine yazma işlemlerine yol açar.
// postacim masaüstü E2E — lead koşar: xvfb-run -a node test/desktop-e2e.mjs
// Akış: alice kayıt → bob kayıt+avatar → arkadaşlık → DM → decrypt assert → avatar zoom assert → bant yok assert
const PW = process.env.PLAYWRIGHT_PATH || 'playwright';
const PW_URL = PW.endsWith('.mjs') || PW.includes('index.mjs') ? PW : new URL('file:///tmp/node_modules/playwright/index.mjs').href;
const { _electron } = await import(PW_URL);
const CLI = process.env.CLI_REPO || '/home/t4kinra/Desktop/postacim-cli';
const BASE = new URL(process.env.POSTACIM_E2E_BASE || 'https://postacim.dev').origin;
const PASS = 'TestSifre123!';
const shot = (name) => `/tmp/desktop-e2e-${name}.png`;
const results = [];
const record = (step, ok, extra = '') => { results.push({ step, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} — ${step}${extra ? ' | ' + extra : ''}`); };
const localRun = Boolean(process.env.POSTACIM_E2E_BASE);
const checkpointBehindBand = /anahtar defteri[\s\S]{0,120}bant dışı denetim noktasından geride/i;
const bandCheck = async (page) => {
  if (!localRun) {
    const band = (await page.textContent('body')).match(/security warning/i);
    return band ? { ok: false, detail: 'BAND VAR: ' + band[0] } : { ok: true, detail: 'temiz' };
  }
  const alerts = await page.locator('[role="alert"]').allTextContents();
  const band = alerts.map((text) => text.trim()).find(Boolean);
  if (!band) return { ok: true, detail: 'temiz' };
  if (checkpointBehindBand.test(band)) return { ok: true, detail: 'yerel checkpoint-behind uyarısı beklenen şekilde tolere edildi' };
  return { ok: false, detail: 'BAND VAR: ' + band.slice(0, 160) };
};
const startWsProbe = async (page, label) => page.evaluate(({ label }) => {
  const started = Date.now();
  const log = (event) => {
    const entry = `${new Date().toISOString()} +${Date.now() - started}ms ${event}`;
    window.__wsProbe.push(entry);
    console.log('[wsprobe]', label, entry);
  };
  window.__wsProbe = [];
  const deadline = started + 45000;
  const connect = () => {
    if (Date.now() >= deadline) return;
    log('reconnect-attempt');
    const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${scheme}//${location.host}/ws`);
    const openedAt = Date.now();
    socket.addEventListener('open', () => {
      log('onopen');
      socket.send(JSON.stringify({ type: 'auth' }));
    });
    socket.addEventListener('message', (event) => {
      try {
        const message = JSON.parse(event.data);
        if (message.type === 'ready') log('ready');
      } catch {
        log('message-non-json');
      }
    });
    socket.addEventListener('close', (event) => {
      log(`onclose code=${event.code} reason=${JSON.stringify(event.reason)} elapsed=${Date.now() - openedAt}ms`);
      if (Date.now() < deadline) setTimeout(connect, 100);
    });
    socket.addEventListener('error', () => log('onerror'));
  };
  connect();
}, { label });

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
await startWsProbe(winA, 'alice');
record('alice kayıt', await winA.getByRole('button', { name: /log out/i }).isVisible(), 'nick=' + nickA);
await winA.screenshot({ path: shot('alice-loggedin') });
// band yok assertion (alice)
const bandA = await bandCheck(winA);
record('alice: security band YOK', bandA.ok, bandA.detail);

// ---- koşum 2: BOB kayıt + avatar ----
const appB = await launch('bob');
const winB = await appB.firstWindow();
winB.on('console', (m) => console.log('CONSOLE-B:', m.text().slice(0, 170)));
winB.on('pageerror', (e) => console.log('PAGEERROR-B:', String(e).slice(0, 220)));
const nickB = await register(winB, 'bob');
await startWsProbe(winB, 'bob');
record('bob kayıt', await winB.getByRole('button', { name: /log out/i }).isVisible(), 'nick=' + nickB);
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
const avatarUpload = winB.waitForResponse((response) =>
  response.request().method() === 'PATCH' && new URL(response.url()).pathname === '/api/users/me/avatar',
  { timeout: 30000 });
await fileInput.setInputFiles([{ name: 'avatar.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(b64, 'base64') }]);
await winB.waitForTimeout(1200);
await winB.getByRole('button').filter({ hasText: /^save$/i }).first().click({ timeout: 15000 }).catch(() => {});
await winB.waitForTimeout(2500);
const avatarResponse = await avatarUpload;
record('bob avatar upload', avatarResponse.ok(), 'HTTP ' + avatarResponse.status());
await winB.screenshot({ path: shot('bob-avatar') });

// ---- arkadaşlık: alice → request; bob kabul (API, kendi oturumuyla) ----
// arkadaşlık: API ile deterministik — gönder → poll → kabul → poll
await winA.evaluate(async ({ base, nick }) => {
  const r = await fetch(base + '/api/friends/requests', {
    method: 'POST', credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ nick }),
  });
  if (!r.ok && r.status !== 409) throw new Error('istek başarısız ' + r.status);
}, { base: BASE, nick: nickB });
let accepted = false;
for (let i = 0; i < 10 && !accepted; i++) {
  accepted = await winB.evaluate(async ({ base, aN }) => {
    try {
      const r = await fetch(base + '/api/friends', { credentials: 'include' });
      const d = await r.json();
      const inc = (d.incoming || []).find((x) => x.nick === aN);
      if (!inc) return false;
      const a = await fetch(base + '/api/friends/requests/' + inc.id + '/accept', { method: 'POST', credentials: 'include' });
      return a.ok;
    } catch { return false; }
  }, { base: BASE, aN: nickA });
  if (!accepted) await winB.waitForTimeout(2000);
}
await winA.waitForTimeout(1500);
const friendsOk = await winA.evaluate(async ({ base, bN }) => {
  const r = await fetch(base + '/api/friends', { credentials: 'include' });
  const d = await r.json();
  return (d.friends || []).some((f) => f.nick === bN);
}, { base: BASE, bN: nickB });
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
record('alice DM attı', await winA.getByText('bant testi guguk', { exact: true }).first().isVisible());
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

// ---- community/channel: owner creates a text channel, invites bob, and both decrypt ----
const step = async (name, fn) => {
  try {
    return await fn();
  } catch (error) {
    if (error?.name === 'TimeoutError' || /timeout/i.test(String(error?.message))) {
      const safe = name.replace(/[^a-z0-9_-]+/gi, '-');
      for (const [label, page] of [['alice', winA], ['bob', winB]]) {
        await page.screenshot({ path: shot(`channel-${safe}-${label}-fail`) }).catch(() => {});
        const controls = await page.evaluate(() => ({
          buttons: Array.from(document.querySelectorAll('button')).filter((b) => b.getClientRects().length > 0).map((b) => b.getAttribute('aria-label') || b.textContent?.trim()).filter(Boolean),
          inputs: Array.from(document.querySelectorAll('input')).filter((i) => i.getClientRects().length > 0).map((i) => ({ placeholder: i.getAttribute('placeholder'), aria: i.getAttribute('aria-label') })),
        })).catch((diagnosticError) => ({ diagnosticError: String(diagnosticError) }));
        console.log(`CHANNEL-DIAG ${name} ${label}:`, JSON.stringify(controls));
      }
    }
    throw error;
  }
};

const communityName = 'E2E Community ' + RUN;
await step('alice-create-community', async () => {
  await winA.getByRole('button', { name: 'create community', exact: true }).click({ timeout: 15000 });
  const dialog = winA.getByRole('dialog', { name: 'New community', exact: true });
  await dialog.waitFor({ timeout: 10000 });
  const input = dialog.getByPlaceholder(/community name/i);
  const submit = dialog.getByRole('button', { name: /^create$/ });
  await input.fill(communityName);
  if (!(await submit.isEnabled())) {
    const controls = await dialog.locator('input').evaluateAll((els) => els.map((el) => ({ placeholder: el.getAttribute('placeholder'), aria: el.getAttribute('aria-label'), value: el.value })));
    console.log('CHANNEL-DIAG create dialog submit disabled:', JSON.stringify(controls));
    throw new Error('create community submit remained disabled');
  }
  await submit.click({ timeout: 15000 });
  await winA.getByText(communityName, { exact: false }).first().waitFor({ timeout: 20000 });
});
await step('alice-open-genel', async () => {
  await winA.getByRole('button', { name: communityName, exact: false }).first().click({ timeout: 15000 });
  await winA.waitForTimeout(1000);
  const expandedButtons = await winA.evaluate(() => Array.from(document.querySelectorAll('button'))
    .filter((button) => button.getClientRects().length > 0)
    .map((button) => button.getAttribute('aria-label') || button.textContent?.trim())
    .filter(Boolean));
  console.log('CHANNEL-DIAG alice expanded community buttons:', JSON.stringify(expandedButtons));
  // The auto-created room name comes from the server default, independently of the UI locale.
  await winA.getByRole('button', { name: 'genel', exact: true }).click({ timeout: 15000 });
  record('alice community + text channel oluşturdu', (await winA.textContent('body')).includes(communityName), communityName);
});
await step('alice-invite-bob', async () => {
  let popupSeen = false;
  for (let attempt = 1; attempt <= 3 && !popupSeen; attempt++) {
    await winA.getByRole('button', { name: 'add member', exact: true }).click({ timeout: 15000 });
    const dialog = winA.getByRole('dialog', { name: 'Add member', exact: true });
    await dialog.waitFor({ timeout: 10000 });
    await dialog.getByPlaceholder(/nick/i).fill(nickB);
    await dialog.getByRole('button', { name: /^add$/ }).click({ timeout: 15000 });
    await winA.getByText(/invite sent/i).waitFor({ timeout: 15000 });
    const inviteButton = winB.getByRole('button', { name: /^accept$/i }).first();
    try {
      await inviteButton.waitFor({ timeout: 25000 });
      popupSeen = /invited you to the .* server/i.test(await winB.textContent('body'));
    } catch {
      console.log(`CHANNEL-DIAG invite attempt ${attempt}: bob popup not received`);
    }
  }
  record('alice bob için community daveti gönderdi', popupSeen, popupSeen ? 'popup alındı' : '3 denemede popup yok');
  if (!popupSeen) {
    const finalDiag = await winB.evaluate(() => ({
      buttons: Array.from(document.querySelectorAll('button')).filter((b) => b.getClientRects().length > 0).map((b) => b.getAttribute('aria-label') || b.textContent?.trim()).filter(Boolean),
      body: document.body.innerText.slice(0, 1000),
    }));
    console.log('CHANNEL-DIAG bob invite retries exhausted:', JSON.stringify(finalDiag));
    throw new Error('bob community invite popup did not arrive after 3 attempts');
  }
});
// v1.7.4 bundle InvitePrompt uses body text "invited you to the … server" and button "accept".
console.log('CHANNEL-DIAG wsprobe alice:', JSON.stringify(await winA.evaluate(() => window.__wsProbe || [])));
console.log('CHANNEL-DIAG wsprobe bob:', JSON.stringify(await winB.evaluate(() => window.__wsProbe || [])));
await step('bob-accept-invite', async () => {
  await winB.getByRole('button', { name: /^accept$/i }).first().click({ timeout: 15000 });
  await winB.getByText(communityName, { exact: false }).first().waitFor({ timeout: 20000 });
  record('bob community davetini kabul etti', (await winB.textContent('body')).includes(communityName));
});
await step('both-open-genel', async () => {
  await winA.reload(); await winA.waitForTimeout(5000); await reauthIfNeeded(winA);
  await winB.reload(); await winB.waitForTimeout(5000); await reauthIfNeeded(winB);
  await winA.getByRole('button', { name: communityName, exact: false }).first().click({ timeout: 15000 });
  await winA.waitForTimeout(1500);
  const expandedA = await winA.evaluate(() => Array.from(document.querySelectorAll('button')).filter((b) => b.getClientRects().length > 0).map((b) => b.getAttribute('aria-label') || b.textContent?.trim()).filter(Boolean));
  console.log('CHANNEL-DIAG both-open-genel alice expanded:', JSON.stringify(expandedA));
  await winA.getByRole('button', { name: 'genel', exact: true }).click({ timeout: 15000 });
  await winB.getByRole('button', { name: communityName, exact: false }).first().click({ timeout: 15000 });
  await winB.waitForTimeout(1500);
  const expandedB = await winB.evaluate(() => Array.from(document.querySelectorAll('button')).filter((b) => b.getClientRects().length > 0).map((b) => b.getAttribute('aria-label') || b.textContent?.trim()).filter(Boolean));
  console.log('CHANNEL-DIAG both-open-genel bob expanded:', JSON.stringify(expandedB));
  await winB.getByRole('button', { name: 'genel', exact: true }).click({ timeout: 15000 });
});
await step('alice-send-channel-message', async () => {
  const composer = winA.locator('textarea, [contenteditable], input[placeholder*="message" i]').last();
  await composer.fill('community alice mesajı');
  await composer.press('Enter');
  await winA.waitForTimeout(2500);
  record('alice channel mesajı gönderdi', (await winA.textContent('body')).includes('community alice mesajı'));
});
await step('bob-read-and-send-channel-message', async () => {
  const composer = winB.locator('textarea, [contenteditable], input[placeholder*="message" i]').last();
  await composer.waitFor({ timeout: 12000 });
  const sawAlice = (await winB.textContent('body')).includes('community alice mesajı');
  await composer.fill('community bob cevabı');
  await composer.press('Enter');
  await winB.waitForTimeout(2500);
  record('bob alice channel mesajını decrypt etti', sawAlice && (await winB.textContent('body')).includes('community bob cevabı'));
});
await step('alice-read-channel-reply', async () => {
  await winA.waitForTimeout(2500);
  record('alice bob channel mesajını decrypt etti', (await winA.textContent('body')).includes('community bob cevabı'));
});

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
const bandB = await bandCheck(winB);
record('bob: security band YOK', bandB.ok, bandB.detail);

console.log('NICKS:', nickA, nickB);
console.log('ÖZET:', results.filter((r) => r.ok).length + '/' + results.length, 'geçti');
await appA.close().catch(() => {});
await appB.close().catch(() => {});
process.exit(results.every((r) => r.ok) ? 0 : 1);
