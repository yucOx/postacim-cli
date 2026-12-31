import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const files = process.argv.slice(2);
if (!files.length) throw new Error('Usage: node scripts/sign-update-manifest.mjs <manifest.yml> [...]');
const pem = process.env.POSTACIM_UPDATE_SIGNING_KEY;
if (!pem) throw new Error('Missing POSTACIM_UPDATE_SIGNING_KEY');
const key = createPrivateKey(pem);
if (key.asymmetricKeyType !== 'ed25519') throw new Error('Expected an Ed25519 private key');
for (const file of files) {
  const signature = sign(null, readFileSync(file), key);
  writeFileSync(file + '.sig', signature);
}
