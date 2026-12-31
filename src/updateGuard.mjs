import { verify } from 'node:crypto';
import { Provider, parseUpdateInfo, resolveFiles } from 'electron-updater/out/providers/Provider.js';
import { newBaseUrl, newUrlFromBase } from 'electron-updater/out/util.js';

// API calls share the pinned UI's origin. Never proxy a lookalike path.
export function isServerPath(pathname) {
  return ['/api', '/ws', '/livekit'].some(base => pathname === base || pathname.startsWith(base + '/'));
}

export function blockServerLoad({ url, resourceType }, origin) {
  if (!['mainFrame', 'subFrame', 'script', 'object'].includes(resourceType)) return false;
  const target = new URL(url);
  return target.origin === origin && isServerPath(target.pathname);
}

function parseVersion(value) {
  const match = String(value ?? '').trim().replace(/^v/i, '').match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?/);
  if (!match) return null;
  return {
    numbers: [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)],
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

function comparePrerelease(a, b) {
  if (!a.length && !b.length) return 0;
  if (!a.length) return 1;
  if (!b.length) return -1;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i += 1) {
    if (i >= a.length) return -1;
    if (i >= b.length) return 1;
    const left = a[i];
    const right = b[i];
    if (left === right) continue;
    const leftNumber = /^\d+$/.test(left);
    const rightNumber = /^\d+$/.test(right);
    if (leftNumber && rightNumber) return Number(left) < Number(right) ? -1 : 1;
    if (leftNumber !== rightNumber) return leftNumber ? -1 : 1;
    return left < right ? -1 : 1;
  }
  return 0;
}

/** Compare semver-like Electron versions. Returns -1, 0, or 1. */
export function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) throw new TypeError(`Geçersiz sürüm: ${!a ? left : right}`);
  for (let i = 0; i < 3; i += 1) {
    if (a.numbers[i] !== b.numbers[i]) return a.numbers[i] < b.numbers[i] ? -1 : 1;
  }
  return comparePrerelease(a.prerelease, b.prerelease);
}

/** Return a reason when a candidate must not be downloaded or installed. */
export function rejectUpdate({ currentVersion, candidateVersion, minimumAccepted }) {
  if (compareVersions(candidateVersion, currentVersion) < 0) return 'downgrade';
  if (minimumAccepted && compareVersions(candidateVersion, minimumAccepted) < 0) {
    return 'below-minimum';
  }
  return null;
}

// Replace with the release team's SPKI key before distribution (docs/update-rollback.md).
export const UPDATE_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAxOhFV736GOuqQIFeBGoyM0hmMvtpI4daWyKc0otJW6E=
-----END PUBLIC KEY-----`;

async function fetchBytes(url) {
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

// Preserve electron-updater's platform channel and artifact resolution. Never
// let GenericProvider refetch the YAML after verification.
class SignedProvider extends Provider {
  constructor(options, updater, runtimeOptions) {
    super(runtimeOptions);
    this.baseUrl = newBaseUrl(options.url);
    this.publicKey = options.publicKey;
    this.channel = updater.channel ? this.getCustomChannelName(updater.channel) : this.getDefaultChannelName();
  }

  resolveFiles(info) {
    return resolveFiles(info, this.baseUrl);
  }

  async getLatestVersion() {
    const file = `${this.channel}.yml`;
    const url = newUrlFromBase(file, this.baseUrl);
    try {
      const [bytes, signature] = await Promise.all([
        fetchBytes(url), fetchBytes(newUrlFromBase(file + '.sig', this.baseUrl)),
      ]);
      if (!verify(null, bytes, this.publicKey, signature)) {
        throw new Error('Invalid Ed25519 signature');
      }
      return parseUpdateInfo(bytes.toString('utf8'), file, url);
    } catch (error) {
      // The YAML parser can include the raw document in its error message.
      const reason = error.code === 'ERR_UPDATER_INVALID_UPDATE_INFO' ? 'Invalid YAML' : error.message;
      console.warn(`[updater] Rejected ${file}: ${reason}`);
      throw new Error(`Rejected ${file}: ${reason}`);
    }
  }
}

export function configureUpdates(updater, url, currentVersion, minimumAccepted, onDecision) {
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = true;
  updater.allowDowngrade = false;
  updater.setFeedURL({ provider: 'custom', updateProvider: SignedProvider, url, publicKey: UPDATE_PUBLIC_KEY });
  updater.on('update-available', info => {
    const rejection = rejectUpdate({ currentVersion, candidateVersion: info.version, minimumAccepted });
    if (rejection) console.warn(`[updater] Rejected ${info.version} (${rejection})`);
    onDecision(info, rejection);
    if (!rejection && compareVersions(info.version, currentVersion) > 0) {
      return updater.downloadUpdate().catch(error => console.warn('[updater] Download failed', error));
    }
  });
}
