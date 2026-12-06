import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeClipPeakDb,
  computeNormalizeGainDb,
  detectPitchAutocorrelation,
  reverseStereoData,
  synthesizeDrumStepBuffer,
  synthesizePolySynthBuffer,
} from './audioUtilities.ts';

test('computeClipPeakDb and computeNormalizeGainDb compute exact -0.5 dBFS normalization offset', () => {
  const sr = 48000;
  const n = 4800;
  const amp = Math.pow(10, -12 / 20); // -12 dBFS
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = Math.sin((2 * Math.PI * 440 * i) / sr) * amp;
    left[i] = s;
    right[i] = s;
  }

  const peakDb = computeClipPeakDb(left, right, 0, n);
  assert.ok(Math.abs(peakDb - -12) < 0.05);
  const gainDb = computeNormalizeGainDb(peakDb, -0.5);
  assert.ok(Math.abs(gainDb - 11.5) < 0.15);
});

test('reverseStereoData reverses stereo sample arrays without mutating originals', () => {
  const l = new Float32Array([0.1, 0.2, 0.3, 0.4]);
  const r = new Float32Array([-0.1, -0.2, -0.3, -0.4]);
  const rev = reverseStereoData(l, r);

  assert.deepEqual(Array.from(rev.left).map((v) => Number(v.toFixed(2))), [0.4, 0.3, 0.2, 0.1]);
  assert.deepEqual(Array.from(rev.right).map((v) => Number(v.toFixed(2))), [-0.4, -0.3, -0.2, -0.1]);
  assert.equal(Number(l[0].toFixed(2)), 0.1);
});

test('detectPitchAutocorrelation accurately locks onto 440Hz A4 and 261.63Hz C4', () => {
  const sr = 48000;
  const bufA4 = new Float32Array(4096);
  const bufC4 = new Float32Array(4096);
  for (let i = 0; i < 4096; i++) {
    bufA4[i] = Math.sin((2 * Math.PI * 440 * i) / sr) * 0.5;
    bufC4[i] = Math.sin((2 * Math.PI * 261.6256 * i) / sr) * 0.5;
  }

  const resA4 = detectPitchAutocorrelation(bufA4, sr);
  assert.ok(resA4);
  assert.equal(resA4.noteName, 'A');
  assert.equal(resA4.octave, 4);
  assert.ok(Math.abs(resA4.cents) <= 5);
  assert.ok(resA4.confidence > 0.9);

  const resC4 = detectPitchAutocorrelation(bufC4, sr);
  assert.ok(resC4);
  assert.equal(resC4.noteName, 'C');
  assert.equal(resC4.octave, 4);
  assert.ok(Math.abs(resC4.cents) <= 5);
});

test('synthesizeDrumStepBuffer and synthesizePolySynthBuffer produce finite BPM-locked stereo audio', () => {
  const sr = 48000;
  const bpm = 120;
  const drums = synthesizeDrumStepBuffer(
    {
      kick: [true, false, false, false, true, false, false, false, true, false, false, false, true, false, false, false],
      snare: [false, false, false, false, true, false, false, false, false, false, false, false, true, false, false, false],
      hat: Array(16).fill(true),
      clap: Array(16).fill(false),
    },
    bpm,
    sr,
    15
  );

  // 1 bar @ 120 BPM = 2.0s = 96000 samples
  assert.equal(drums.left.length, 96000);
  const drumPeak = computeClipPeakDb(drums.left, drums.right);
  assert.ok(drumPeak > -12 && drumPeak <= 0.1);

  const synth = synthesizePolySynthBuffer(
    [
      { step: 0, midi: 57, durationSteps: 4 },
      { step: 4, midi: 60, durationSteps: 4 },
      { step: 8, midi: 64, durationSteps: 4 },
    ],
    'sawtooth',
    bpm,
    sr,
    2400,
    0.3
  );
  assert.equal(synth.left.length, 96000);
  const synthPeak = computeClipPeakDb(synth.left, synth.right);
  assert.ok(synthPeak > -25 && synthPeak <= 0.1);
});
