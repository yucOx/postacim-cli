import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareVersions, rejectUpdate } from '../src/updateGuard.mjs';

test('semver comparison orders patch 10 after patch 3', () => {
  assert.equal(compareVersions('1.2.3', '1.2.10'), -1);
});

test('downgrade candidates are rejected', () => {
  assert.equal(rejectUpdate({ currentVersion: '2.0.0', candidateVersion: '1.9.9' }), 'downgrade');
});

test('equal versions are accepted', () => {
  assert.equal(rejectUpdate({ currentVersion: '1.2.3', candidateVersion: '1.2.3' }), null);
});
