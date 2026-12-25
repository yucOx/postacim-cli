/** Small, dependency-free guards used before an Electron update is accepted. */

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
  if (minimumAccepted && compareVersions(currentVersion, minimumAccepted) < 0) {
    return 'current-below-minimum';
  }
  if (compareVersions(candidateVersion, currentVersion) < 0) return 'downgrade';
  if (minimumAccepted && compareVersions(candidateVersion, minimumAccepted) < 0) {
    return 'below-minimum';
  }
  return null;
}
