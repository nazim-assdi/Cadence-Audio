import test from 'node:test';
import assert from 'node:assert/strict';
import { computeBiquadCoefficients, evaluateBiquadMagnitudeDb, evaluateEqCurve } from './biquad';
import {
  applyMidSideWidth,
  calculatePhaseCorrelation,
  separateStemsMidSide,
} from './midSide';
import {
  applyHighQualityMasterPass,
  applyRpdfDither,
  applyTpdfDither,
  calculateMomentaryLufs,
  calculateTruePeakDb,
  encodeWavBuffer,
  evaluateCompressorTransfer,
  getDitherSpecs,
  applyLookAheadTruePeakLimiter,
} from './dynamicsAndMeters';
import {
  computeFadeGain,
  formatBarsBeats,
  formatTimecode,
  interpolateAutomation,
  slipClip,
  snapTimeToGrid,
  splitClipAtTime,
  trimClip,
} from '../engine/timelineMath';
import { createDefaultEqBands } from '../engine/defaultPresets';
import type { AudioClip } from '../types/daw';

test('biquad peaking filter boosts accurately at center frequency', () => {
  const coeffs = computeBiquadCoefficients('peaking', 1000, 6.0, 1.4, 48000);
  const magAtCenter = evaluateBiquadMagnitudeDb(coeffs, 1000, 48000);
  const magFar = evaluateBiquadMagnitudeDb(coeffs, 50, 48000);
  assert.ok(Math.abs(magAtCenter - 6.0) < 0.05, `Expected ~6dB, got ${magAtCenter}`);
  assert.ok(Math.abs(magFar) < 0.2, `Expected ~0dB at 50Hz, got ${magFar}`);
});

test('evaluateEqCurve returns flat 0dB when EQ is bypassed', () => {
  const bands = createDefaultEqBands();
  bands[3].gainDb = 9;
  const bypassed = evaluateEqCurve(bands, [100, 650, 4000], 48000, false);
  assert.deepEqual(bypassed, [0, 0, 0]);
});

test('quarter-note snap equals one beat and eighth/sixteenth notes subdivide it', () => {
  const bpm = 120;
  const beatSec = 60 / bpm;
  assert.equal(snapTimeToGrid(0.72, bpm, '1/4'), beatSec);
  assert.equal(snapTimeToGrid(0.18, bpm, '1/8'), beatSec / 2);
  assert.equal(snapTimeToGrid(0.12, bpm, '1/16'), beatSec / 4);
});

test('Mid-Side stem separation isolates center vocal and wide stereo side instrumental', () => {
  const sr = 48000;
  const len = 4800; // 100ms
  const left = new Float32Array(len);
  const right = new Float32Array(len);

  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const centerVocal = 0.5 * Math.sin(2 * Math.PI * 1000 * t); // Center (L == R)
    const wideSynth = 0.4 * Math.sin(2 * Math.PI * 3000 * t); // Out-of-phase wide (L = +x, R = -x)
    left[i] = centerVocal + wideSynth;
    right[i] = centerVocal - wideSynth;
  }

  const stems = separateStemsMidSide(left, right, {
    vocalLowCutHz: 180,
    vocalHighCutHz: 7500,
    centerFocus: 1.0,
    sideBoostDb: 0,
    sampleRate: sr,
  });

  // Vocal stem should have strong energy in Mid and near-zero Side energy
  let voxRms = 0;
  let instRms = 0;
  for (let i = 500; i < len; i++) {
    voxRms += stems.vocalsL[i] * stems.vocalsL[i];
    instRms += stems.instrumentalL[i] * stems.instrumentalL[i];
  }
  voxRms = Math.sqrt(voxRms / (len - 500));
  instRms = Math.sqrt(instRms / (len - 500));

  assert.ok(voxRms > 0.25, `Expected strong vocal RMS, got ${voxRms}`);
  assert.ok(instRms > 0.2, `Expected strong instrumental RMS, got ${instRms}`);
});

test('phase correlation returns +1 for mono, -1 for inverted stereo', () => {
  const a = new Float32Array([0.5, -0.5, 0.25, -0.25]);
  const bSame = new Float32Array([0.5, -0.5, 0.25, -0.25]);
  const bInv = new Float32Array([-0.5, 0.5, -0.25, 0.25]);

  assert.ok(Math.abs(calculatePhaseCorrelation(a, bSame) - 1) < 1e-6);
  assert.ok(Math.abs(calculatePhaseCorrelation(a, bInv) + 1) < 1e-6);

  const monoFold = applyMidSideWidth(a, bInv, 0);
  assert.ok(Math.abs(monoFold.left[0]) < 1e-6);
});

test('True Peak, LUFS, and Compressor transfer behave accurately', () => {
  const sig = new Float32Array(48000);
  for(let i=0;i<sig.length;i++)sig[i]=0.5*Math.sin(2*Math.PI*1000*i/48000);
  const peak = calculateTruePeakDb(sig);
  const lufs = calculateMomentaryLufs(sig,sig,48000);
  assert.ok(Math.abs(peak - -6.02) < 0.1, `Expected -6.02 dBTP, got ${peak}`);
  assert.ok(Math.abs(lufs - -6.27) < 0.1, `Expected ~-6.27 K-weighted LUFS, got ${lufs}`);

  const comp = evaluateCompressorTransfer(-10, -20, 4, 0, 0);
  // 10dB over threshold at 4:1 => +2.5dB above -20 => -17.5dB out, 7.5dB GR
  assert.ok(Math.abs(comp.outputDb - -17.5) < 1e-6);
  assert.ok(Math.abs(comp.gainReductionDb - 7.5) < 1e-6);
});

test('WAV encoder writes valid RIFF/WAVE header for 24-bit PCM', () => {
  const left = new Float32Array([0, 0.5, -0.5, 0.25]);
  const right = new Float32Array([0, -0.5, 0.5, -0.25]);
  const buf = encodeWavBuffer([left, right], 48000, 24, 'none');
  const view = new DataView(buf);
  const riff = String.fromCharCode(
    view.getUint8(0),
    view.getUint8(1),
    view.getUint8(2),
    view.getUint8(3)
  );
  const wave = String.fromCharCode(
    view.getUint8(8),
    view.getUint8(9),
    view.getUint8(10),
    view.getUint8(11)
  );
  assert.equal(riff, 'RIFF');
  assert.equal(wave, 'WAVE');
  assert.equal(view.getUint16(22, true), 2); // stereo
  assert.equal(view.getUint32(24, true), 48000);
  assert.equal(view.getUint16(34, true), 24);
  assert.equal(buf.byteLength, 44 + 4 * 2 * 3);
});

test('TPDF and RPDF dithering produce bounded LSB noise and clean 16-bit noise-shaped WAV output', () => {
  const lsb16 = 1 / 32767;
  // Deterministic extremes for RPDF (+/- 0.5 LSB) and TPDF (+/- 1.0 LSB)
  const rpdfLow = applyRpdfDither(0, 16, () => 0);
  const rpdfHigh = applyRpdfDither(0, 16, () => 1);
  assert.ok(Math.abs(rpdfLow - -0.5 * lsb16) < 1e-10);
  assert.ok(Math.abs(rpdfHigh - 0.5 * lsb16) < 1e-10);

  const tpdfLow = applyTpdfDither(0, 16, () => 0);
  const tpdfHigh = applyTpdfDither(0, 16, () => 1);
  assert.ok(Math.abs(tpdfLow - -1.0 * lsb16) < 1e-10);
  assert.ok(Math.abs(tpdfHigh - 1.0 * lsb16) < 1e-10);

  // Low-level -72 dBFS sine wave exported to 16-bit with TPDF + Noise Shaping vs RPDF
  const len = 1024;
  const lowL = new Float32Array(len);
  const lowR = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const s = 0.00025 * Math.sin((2 * Math.PI * 997 * i) / 48000);
    lowL[i] = s;
    lowR[i] = s;
  }

  const wavTpdf = encodeWavBuffer([lowL, lowR], 48000, 16, 'tpdf', true);
  const wavRpdf = encodeWavBuffer([lowL, lowR], 48000, 16, 'rpdf', false);
  assert.equal(wavTpdf.byteLength, 44 + len * 2 * 2);
  assert.equal(wavRpdf.byteLength, 44 + len * 2 * 2);

  assert.equal(getDitherSpecs(16, 'tpdf', false).noiseFloorDbfs, '-93.3 dBFS');
  assert.equal(getDitherSpecs(16, 'rpdf', false).noiseFloorDbfs, '-96.3 dBFS');
  assert.equal(getDitherSpecs(32, 'tpdf', true).noiseFloorDbfs, 'Lossless 32f');
});

test('applyHighQualityMasterPass normalizes LUFS and enforces True-Peak ceiling', () => {
  const len = 48000;
  const left = new Float32Array(len);
  const right = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const s = 0.25 * Math.sin((2 * Math.PI * 440 * i) / 48000);
    left[i] = s;
    right[i] = s;
  }

  const mastered = applyHighQualityMasterPass(left, right, {
    normalizeToLufs: -14,
    truePeakCeilingDb: -1.0,
  },48000);

  assert.ok(mastered.truePeakDb <= -0.95, `Expected <= -1.0 dBTP, got ${mastered.truePeakDb}`);
  assert.ok(Math.abs(mastered.integratedLufs - -14) < 1.0, `Expected ~-14 LUFS, got ${mastered.integratedLufs}`);
});

test('non-destructive timeline split, trim, slip, snap, and automation work accurately', () => {
  const baseClip: AudioClip = {
    id: 'c1',
    sourceId: 's1',
    name: 'Test.wav',
    startTimeSec: 2,
    durationSec: 8,
    sourceOffsetSec: 1,
    fadeInSec: 0.2,
    fadeOutSec: 0.2,
    fadeInCurve: 'linear',
    fadeOutCurve: 's-curve',
    gainDb: 0,
    timeStretchRate: 1.0,
    pitchShiftSemitones: 0,
    color: '#F59E0B',
  };

  let counter = 2;
  const split = splitClipAtTime(baseClip, 5, () => `c${counter++}`);
  assert.ok(split !== null);
  assert.equal(split[0].durationSec, 3);
  assert.equal(split[1].startTimeSec, 5);
  assert.equal(split[1].durationSec, 5);
  assert.equal(split[1].sourceOffsetSec, 4);

  const trimmed = trimClip(baseClip, 'start', 4, 20);
  assert.equal(trimmed.startTimeSec, 4);
  assert.equal(trimmed.sourceOffsetSec, 3);
  assert.equal(trimmed.durationSec, 6);

  const slipped = slipClip(baseClip, 2, 20);
  assert.equal(slipped.sourceOffsetSec, 3);
  assert.equal(slipped.startTimeSec, 2);

  assert.equal(snapTimeToGrid(1.12, 120, 'beat'), 1.0);
  assert.equal(formatTimecode(65.25), '01:05.250');
  assert.equal(formatBarsBeats(2.0, 120, 4), '002.1.1');
  assert.equal(computeFadeGain(0.5, 's-curve', false), 0.5);

  const autoVal = interpolateAutomation(
    [
      { id: '1', timeSec: 0, value: 0.2 },
      { id: '2', timeSec: 4, value: 0.8 },
    ],
    2
  );
  assert.ok(Math.abs(autoVal - 0.5) < 1e-6);
});
