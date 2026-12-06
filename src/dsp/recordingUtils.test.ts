import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyInputChannelAndPreamp,
  applyLatencyCompensationTrim,
  computeInputMeterTelemetry,
  formatCountInBeatLabel,
} from './recordingUtils';

test('computeInputMeterTelemetry reports accurate peak dBFS, RMS, and clip state', () => {
  const halfScale = new Float32Array(1024).fill(0.5);
  const res = computeInputMeterTelemetry(halfScale);
  assert.ok(Math.abs(res.peakDbfs - -6.0) < 0.15, `Expected -6.0 dBFS, got ${res.peakDbfs}`);
  assert.equal(res.clipped, false);

  const hot = new Float32Array([0.1, 0.995, -0.2]);
  assert.equal(computeInputMeterTelemetry(hot).clipped, true);
});

test('applyInputChannelAndPreamp applies mono routing, gain, and 120Hz rumble HPF', () => {
  const sr = 48000;
  const len = 4800;
  const left = new Float32Array(len);
  const right = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    left[i] = 0.25 * Math.sin((2 * Math.PI * 30 * i) / sr); // 30Hz rumble
    right[i] = 0.25 * Math.sin((2 * Math.PI * 1000 * i) / sr); // 1kHz signal
  }

  const monoRight = applyInputChannelAndPreamp(left, right, {
    channelMode: 'mono-right',
    inputGainDb: 6,
    hpfHz: 0,
    sampleRate: sr,
  });
  assert.ok(Math.abs(monoRight.left[12] - monoRight.right[12]) < 1e-6);
  assert.ok(Math.max(...monoRight.left.subarray(0, 100)) > 0.35);

  const filtered = applyInputChannelAndPreamp(left, left, {
    channelMode: 'stereo',
    inputGainDb: 0,
    hpfHz: 120,
    sampleRate: sr,
  });
  let rmsTail = 0;
  for (let i = 2400; i < len; i++) rmsTail += filtered.left[i] * filtered.left[i];
  rmsTail = Math.sqrt(rmsTail / (len - 2400));
  assert.ok(rmsTail < 0.08, `Expected 30Hz rumble attenuated by 120Hz HPF, got ${rmsTail}`);
});

test('applyLatencyCompensationTrim trims exact round-trip latency offset samples', () => {
  const left = new Float32Array(1000).map((_, idx) => idx);
  const right = new Float32Array(1000).map((_, idx) => idx * 2);
  const trimmed = applyLatencyCompensationTrim(left, right, 10, 48000); // 480 samples
  assert.equal(trimmed.left.length, 520);
  assert.equal(trimmed.left[0], 480);
  assert.equal(trimmed.right[0], 960);
  assert.equal(formatCountInBeatLabel(5, 4), 'Count-In: Bar 2 · Beat 1');
});
