import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  binauralPannerSamples,
  crossfeedStereoSamples,
  dynamicResonanceSuppressSamples,
  dynamicTransientShaperSamples,
  harmonicAirSamples,
  multiModeFilterSweepSamples,
  phaseRotateSamples,
  softClipSaturationSamples,
  spectralGateSamples,
  spectralRepairSamples,
  subHarmonicAlignSamples,
  transientClipperSamples,
  transientMatrixSamples,
  vocalFormantShiftSamples,
} from './advancedMasteringFx';

function tone(frequency: number, sampleRate: number, seconds = 1, amplitude = 0.5): Float32Array {
  const output = new Float32Array(Math.floor(sampleRate * seconds));
  for (let i = 0; i < output.length; i++) output[i] = Math.sin(2 * Math.PI * frequency * i / sampleRate) * amplitude;
  return output;
}

describe('advanced mastering and restoration DSP', () => {
  it('aligns a delayed low-frequency stereo channel within the search range', () => {
    const sampleRate = 8000;
    const left = tone(60, sampleRate);
    const right = new Float32Array(left.length);
    const delay = 5;
    right.set(left.subarray(0, left.length - delay), delay);
    const result = subHarmonicAlignSamples(left, right, sampleRate, 100, 8, 1);
    assert.ok(Math.abs(result.offsetSamples - delay) <= 1, 'expected delay near ' + delay + ', got ' + result.offsetSamples);
    assert.equal(result.left.length, left.length);
    assert.equal(result.right.length, right.length);
  });

  it('repairs a one-sample click without changing the source array', () => {
    const input = tone(440, 8000, 0.25, 0.1);
    const clickIndex = 700;
    input[clickIndex] = 1;
    const originalNeighbourAverage = (input[clickIndex - 1] + input[clickIndex + 1]) * 0.5;
    const repaired = spectralRepairSamples(input, 8000, 3, 0.8, 1);
    assert.ok(Math.abs(repaired[clickIndex] - originalNeighbourAverage) < Math.abs(input[clickIndex] - originalNeighbourAverage));
    assert.equal(input[clickIndex], 1);
  });

  it('limits transient peaks to the configured ceiling', () => {
    const input = new Float32Array([0.1, 0.5, 1, 1.5, -1.5]);
    const output = transientClipperSamples(input, -3, -1, 1);
    const ceiling = Math.pow(10, -1 / 20) + 1e-6;
    assert.ok(output.every((sample) => Math.abs(sample) <= ceiling));

    const stricterCeiling = transientClipperSamples(input, 0, -12, 1);
    const lowCeiling = Math.pow(10, -12 / 20) + 1e-6;
    assert.ok(stricterCeiling.every((sample) => Math.abs(sample) <= lowCeiling));
  });

  it('produces finite multiband transient and dynamic-shaper outputs', () => {
    const input = tone(110, 16000);
    const matrix = transientMatrixSamples(input, 16000, 0.3, 0.1, 0.2, -0.1, 0.4, 0.05, 180, 4200);
    const dynamic = dynamicTransientShaperSamples(matrix, 16000, 0.7, 0.3, -0.1, 0.8);
    assert.equal(dynamic.length, input.length);
    assert.ok(dynamic.every(Number.isFinite));
  });

  it('changes formant coloration without changing clip length', () => {
    const input = tone(180, 16000);
    const output = vocalFormantShiftSamples(input, 16000, 0.7, 0.8);
    assert.equal(output.length, input.length);
    assert.ok(output.every(Number.isFinite));
    assert.notDeepEqual(output, input);
  });

  it('creates a finite binaural stereo field', () => {
    const mono = tone(500, 16000);
    const output = binauralPannerSamples(mono, mono, 16000, 65, 20, 2.5, 1, 1);
    assert.equal(output.left.length, mono.length);
    assert.ok(output.left.every(Number.isFinite));
    assert.ok(output.right.every(Number.isFinite));
    assert.notDeepEqual(output.left, output.right);
  });

  it('spectral gate, dynamic resonance and phase rotator remain stable', () => {
    const input = tone(2400, 16000);
    const gated = spectralGateSamples(input, 16000, -48, 30, 5, 100);
    const suppressed = dynamicResonanceSuppressSamples(gated, 16000, 0.4, 5, 120);
    const rotated = phaseRotateSamples(suppressed, 16000, 250, 4, 1);
    assert.ok(rotated.every(Number.isFinite));
    assert.equal(rotated.length, input.length);
  });

  it('filter sweep and harmonic air enhancement produce finite output', () => {
    const input = tone(320, 16000);
    const filtered = multiModeFilterSweepSamples(input, 16000, 'lowpass', 500, 6000, 0.4, 1.2, 0.8);
    const enhanced = harmonicAirSamples(filtered, 16000, 0.5, 3, 4500, 0.6);
    assert.ok(enhanced.every(Number.isFinite));
    assert.equal(enhanced.length, input.length);
  });

  it('crossfeed blends a small amount of the opposite filtered channel', () => {
    const left = tone(1000, 8000);
    const right = new Float32Array(left.length);
    const out = crossfeedStereoSamples(left, right, 8000, 0.4, 700, 0.2);
    assert.ok(out.right.some((sample) => Math.abs(sample) > 1e-5));
    assert.equal(out.left.length, left.length);
  });

  it('soft saturation remains bounded and finite', () => {
    const input = new Float32Array([0, 0.2, 0.7, 1, -1, 2, -2]);
    const output = softClipSaturationSamples(input, -2, 2, 1);
    assert.ok(output.every((sample) => Number.isFinite(sample) && Math.abs(sample) <= 1));
  });
});
