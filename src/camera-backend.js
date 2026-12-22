// Chromium selects the camera backend before app.ready. This only enables
// discovery via the camera portal. It never requests a stream on its own.
const FEATURE = 'WebRtcPipeWireCamera';
const containsFeature = (list) => list.split(',').some(
  (entry) => entry.trim().split(/[<:]/, 1)[0] === FEATURE,
);

export function configureCameraBackend(commandLine, platform, preference) {
  if (platform !== 'linux') return;
  if (preference !== true && !commandLine.hasSwitch('postacim-pipewire-camera')) return;
  const enabled = commandLine.getSwitchValue('enable-features');
  if (containsFeature(enabled) || containsFeature(commandLine.getSwitchValue('disable-features'))) return;
  // Preserve unrelated Chromium switches, including trial parameters.
  if (enabled) commandLine.removeSwitch('enable-features');
  commandLine.appendSwitch('enable-features', [enabled, FEATURE].filter(Boolean).join(','));
}
