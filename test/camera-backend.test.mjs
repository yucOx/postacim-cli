import { test } from 'node:test';
import assert from 'node:assert/strict';
import { configureCameraBackend } from '../src/camera-backend.js';

function configure(platform, preference, switches = {}) {
  const values = new Map(Object.entries(switches));
  configureCameraBackend({
    hasSwitch: (key) => values.has(key),
    getSwitchValue: (key) => values.get(key) ?? '',
    removeSwitch: (key) => values.delete(key),
    appendSwitch(key, value) {
      assert.equal(values.has(key), false);
      values.set(key, value);
    },
  }, platform, preference);
  return Object.fromEntries(values);
}

test('camera backend remains unchanged by default and outside Linux', () => {
  for (const pref of [undefined, false, 'true']) assert.deepEqual(configure('linux', pref), {});
  for (const platform of ['darwin', 'win32']) assert.deepEqual(configure(platform, true), {});
});

test('Linux preference and one-session CLI opt-in enable Chromium camera portal', () => {
  assert.equal(configure('linux', true)['enable-features'], 'WebRtcPipeWireCamera');
  assert.equal(configure('linux', false, { 'postacim-pipewire-camera': '' })['enable-features'], 'WebRtcPipeWireCamera');
});

test('preserves Chromium features and respects explicit overrides', () => {
  const trial = { 'enable-features': 'Other:arg/value,Another<Trial' };
  const enabled = configure('linux', true, trial);
  assert.equal(enabled['enable-features'], trial['enable-features'] + ',WebRtcPipeWireCamera');
  assert.deepEqual(configure('linux', true, enabled), enabled);
  const blocked = { ...trial, 'disable-features': 'OtherFeature,WebRtcPipeWireCamera' };
  assert.deepEqual(configure('linux', true, blocked), blocked);
});
