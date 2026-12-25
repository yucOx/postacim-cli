import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const main = fs.readFileSync(path.join(root, 'src/main.js'), 'utf8');
const preload = fs.readFileSync(path.join(root, 'src/preload.cjs'), 'utf8');
const picker = fs.readFileSync(path.join(root, 'src/picker.html'), 'utf8');

test('missing or invalid pinned manifest is fail-closed unless explicit dev remote is enabled', () => {
  assert.match(main, /process\.argv\.includes\('--dev-remote'\)/);
  assert.match(main, /process\.env\.POSTACIM_DEV_REMOTE === '1'/);
  assert.match(main, /if \(!MANIFEST && !DEV_REMOTE\)/);
  assert.match(main, /message: 'pinned bundle yok'/);
  assert.doesNotMatch(main, /if \(!MANIFEST\)\s*\{\s*console\.warn\([^]*?loadURL/s);
});

test('pinned serving resolves and checks containment before reading', () => {
  assert.match(main, /path\.resolve\(WEBAPP, `\.\$\{entry\.path\}`\)/);
  assert.match(main, /!file\.startsWith\(webappPrefix\)/);
  assert.match(main, /return new Response\('pinned yolu geçersiz', \{ status: 403 \}\)/);
});

test('window navigation and popup guards deny in-window external loads', () => {
  assert.match(main, /setWindowOpenHandler/);
  assert.match(main, /return \{ action: 'deny' \};/);
  assert.match(main, /wc\.on\('will-navigate'/);
  assert.match(main, /e\.preventDefault\(\);/);
  assert.match(main, /shell\.openExternal\(parsed\.toString\(\)\)/);
});

test('picker IPC is sender-bound and source listener can be unsubscribed', () => {
  assert.match(main, /event\.sender !== pickerWin\.webContents/);
  assert.match(preload, /return \(\) => ipcRenderer\.removeListener/);
  assert.match(picker, /script-src 'self'/);
  assert.doesNotMatch(picker, /<script>\s*const list/);
});

