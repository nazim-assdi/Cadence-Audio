import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBinauralCues,
  computeSurroundSpeakerGains,
  computeWoodworthItdSeconds,
  sphericalToCartesian,
} from './spatialHrtf';
import {
  computeAudioVideoDriftMs,
  detectVideoHitpoints,
  formatSmpteTimecode,
  frameIndexToTime,
  timeToFrameIndex,
} from '../engine/videoSyncMath';
import { computeAcousticFingerprint } from './fingerprintScanner';

test('3D spherical-to-Cartesian and Woodworth HRTF ITD behave accurately', () => {
  const front = sphericalToCartesian(0, 0, 2);
  assert.ok(Math.abs(front.x) < 1e-6);
  assert.ok(Math.abs(front.z + 2) < 1e-6); // Web Audio forward is -Z

  const right = sphericalToCartesian(90, 0, 3);
  assert.ok(Math.abs(right.x - 3) < 1e-6);

  const itdRight = computeWoodworthItdSeconds(90);
  const itdCenter = computeWoodworthItdSeconds(0);
  assert.equal(itdCenter, 0);
  // At 90 degrees, ITD ~ 0.0875/343 * (pi/2 + 1) ~ 0.655 ms
  assert.ok(itdRight > 0.00055 && itdRight < 0.00075, `Got ITD ${itdRight}`);

  const cues = computeBinauralCues(90, 0, 2);
  assert.ok(cues.gainRight > cues.gainLeft);
  assert.ok(cues.headShadowCutoffLeftHz < cues.headShadowCutoffRightHz);
});

test('surround VBAP speaker gains include height channels in 7.1.4 Atmos mode', () => {
  const gains = computeSurroundSpeakerGains(30, 60, 'atmos-7.1.4');
  assert.ok('Ltf' in gains && 'Rtf' in gains);
  assert.ok(gains.Rtf > 0);
});

test('SMPTE timecode, audio-video drift, and CV hitpoint detection work accurately', () => {
  assert.equal(formatSmpteTimecode(0, 24), '00:00:00:00');
  assert.equal(formatSmpteTimecode(1.5, 24), '00:00:01:12');
  assert.equal(formatSmpteTimecode(62.5, 30), '00:01:02:15');

  const f = timeToFrameIndex(2.0, 25);
  assert.equal(f, 50);
  assert.equal(frameIndexToTime(f, 25), 2.0);

  const drift = computeAudioVideoDriftMs(48480, 48000, 1.0);
  assert.ok(Math.abs(drift - 10) < 1e-6);

  const deltas = [0, 0.05, 0.1, 0.52, 0.48, 0.02, 0.01, 0.35, 0.04];
  const hits = detectVideoHitpoints(deltas, 24, 0.28, 0.15);
  assert.equal(hits.length, 2);
  assert.equal(hits[0].type, 'scene-cut');
  assert.equal(hits[0].frameNumber, 3);
  assert.equal(hits[1].type, 'impact');
});

test('acoustic fingerprint returns deterministic hex signature', () => {
  const a = new Float32Array(2048);
  for (let i = 0; i < a.length; i++) a[i] = Math.sin(i * 0.1) * 0.5;
  const h1 = computeAcousticFingerprint(a);
  const h2 = computeAcousticFingerprint(a);
  assert.equal(h1, h2);
  assert.ok(h1.startsWith('FP-'));
});
