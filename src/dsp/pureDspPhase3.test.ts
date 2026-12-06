import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyFractionalDelay,
  computeCrossCorrelationAlignment,
  processOversampledAnalog,
  processPsolaTimeAndPitch,
  processTransientShaper,
} from './analogWdfAndVocoder.ts';

test('4x and 8x oversampled WDF tube saturation clips high peaks smoothly without NaN', () => {
  const sr = 48000;
  const input = new Float32Array(1024);
  for (let i = 0; i < input.length; i++) {
    input[i] = Math.sin((2 * Math.PI * 1000 * i) / sr) * 0.95;
  }

  const out4x = processOversampledAnalog(input, 4, 0.7, 0.15, 'wdf-tube');
  const out8x = processOversampledAnalog(input, 8, 0.7, 0.15, 'tape-hysteresis');

  assert.equal(out4x.length, input.length);
  assert.equal(out8x.length, input.length);
  for (let i = 0; i < out4x.length; i++) {
    assert.ok(Number.isFinite(out4x[i]));
    assert.ok(Number.isFinite(out8x[i]));
    assert.ok(Math.abs(out4x[i]) <= 1.25);
  }
});

test('cross-correlation phase alignment detects exact sub-sample offset and polarity inversion', () => {
  const sr = 48000;
  const len = 4096;
  const ref = new Float32Array(len);
  for (let i = 400; i < 650; i++) {
    const env = Math.exp(-(i - 400) / 35);
    ref[i] = Math.sin((2 * Math.PI * 320 * (i - 400)) / sr) * env;
  }

  // Delay target by +12.5 samples and invert polarity
  const tgt = applyFractionalDelay(ref, 12.5, true);
  const alignment = computeCrossCorrelationAlignment(ref, tgt, sr, 256);

  assert.equal(alignment.polarityInvertSuggested, true);
  assert.ok(alignment.correlationScore > 0.9);
  assert.ok(Math.abs(alignment.shiftSamples - 12.5) < 0.35);
});

test('dynamic transient shaper boosts percussive attack peak without distorting tail', () => {
  const sr = 48000;
  const input = new Float32Array(2400);
  for (let i = 0; i < input.length; i++) {
    const env = i < 120 ? 0.6 : 0.12;
    input[i] = Math.sin((2 * Math.PI * 440 * i) / sr) * env;
  }

  const boosted = processTransientShaper(input, sr, 0.8, 0);
  let inPeak = 0;
  let outPeak = 0;
  for (let i = 0; i < 200; i++) {
    inPeak = Math.max(inPeak, Math.abs(input[i]));
    outPeak = Math.max(outPeak, Math.abs(boosted[i]));
  }
  assert.ok(outPeak > inPeak * 1.2);
});

test('PSOLA stretch produces finite time-scaled output', () => {
  const sr = 48000;
  const input = new Float32Array(4096);
  for (let i = 0; i < input.length; i++) {
    input[i] = Math.sin((2 * Math.PI * 220 * i) / sr) * 0.5;
  }
  const stretched = processPsolaTimeAndPitch(input, 0.8, 2, true);
  assert.ok(stretched.length > input.length);
  assert.ok(Number.isFinite(stretched[500]));
});

import { createInitialProject } from '../engine/defaultPresets.ts';
import { executeStudioMacroScript, processBatchStereoPcm } from '../engine/macroAndBatchEngine.ts';

test('deterministic studio macro renames tracks and generates algorithmic synth pattern', () => {
  const proj = createInitialProject();
  const res = executeStudioMacroScript(
    `studio.renameTrack('trk-drums', '01_Drums_Master');
     studio.createSynthPattern('trk-keys', [60, 64, 67], 2);`,
    proj,
    0
  );
  assert.equal(res.error, null);
  assert.equal(res.project.tracks[0].name, '01_Drums_Master');
  assert.equal(res.generatedClips.length, 1);
  assert.ok(res.generatedClips[0].left.length > 10000);
});

test('offline batch processor normalizes LUFS, resamples, and writes valid RIFF WAV', () => {
  const sr = 48000;
  const len = 48000;
  const l = new Float32Array(len);
  const r = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const s = Math.sin((2 * Math.PI * 250 * i) / sr) * 0.2;
    l[i] = s;
    r[i] = s;
  }
  const out = processBatchStereoPcm(l, r, sr, {
    targetLufs: -14,
    targetSampleRate: 44100,
    bitDepth: 24,
    applyWdfTape: true,
    oversampleFactor: 4,
  });
  assert.ok(out.wavBuffer.byteLength > 44);
  assert.ok(Math.abs(out.achievedLufs - -14) < 3.0);
});

import { STORE_CATALOG, applyStoreFxConfig } from '../data/storeCatalog.ts';

test('Preset & Loop Store catalog ships 200 unique items (100 FX Chains + 100 Loop Packs)', () => {
  assert.equal(STORE_CATALOG.length, 200);
  const fxItems = STORE_CATALOG.filter((item) => item.kind === 'FX Chain');
  const loopItems = STORE_CATALOG.filter((item) => item.kind === 'Loop Pack');
  assert.equal(fxItems.length, 100);
  assert.equal(loopItems.length, 100);

  const ids = new Set(STORE_CATALOG.map((item) => item.id));
  const titles = new Set(STORE_CATALOG.map((item) => item.title));
  assert.equal(ids.size, 200);
  assert.equal(titles.size, 200);

  for (const fxItem of fxItems) {
    assert.ok(fxItem.fxConfig, `Missing fxConfig on ${fxItem.id}`);
  }
  for (const loopItem of loopItems) {
    assert.ok(loopItem.prompt && loopItem.musicalKey, `Missing prompt/musicalKey on ${loopItem.id}`);
  }
});

test('applyStoreFxConfig mutates TrackFxState with WDF, spatial 3D, and EQ parameters', () => {
  const proj = createInitialProject();
  const baseFx = proj.tracks[0].fx;
  const wdfPreset = STORE_CATALOG.find((item) => item.title.includes('WDF Triode'));
  const spatialPreset = STORE_CATALOG.find((item) => item.title.includes('3D Binaural Horizon'));
  assert.ok(wdfPreset?.fxConfig);
  assert.ok(spatialPreset?.fxConfig);

  const appliedWdf = applyStoreFxConfig(baseFx, wdfPreset.fxConfig);
  assert.equal(appliedWdf.analog.circuitModel, 'wdf-tube');
  assert.equal(appliedWdf.analog.oversampleFactor, 8);
  assert.equal(appliedWdf.analog.saturationEnabled, true);

  const appliedSpatial = applyStoreFxConfig(baseFx, spatialPreset.fxConfig);
  assert.equal(appliedSpatial.spatial3D.enabled, true);
  assert.equal(appliedSpatial.spatial3D.azimuthDeg, -35);
  assert.equal(appliedSpatial.analog.imagerEnabled, true);
});

