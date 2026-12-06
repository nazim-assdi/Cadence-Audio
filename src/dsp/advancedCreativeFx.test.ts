import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  combFilterSamples,
  frequencyShiftSamples,
  gateExpanderSamples,
  hardTuneSamples,
  midSideProcessSamples,
  transientGateSamples,
} from './advancedCreativeFx';

function estimateFrequency(samples: Float32Array, sampleRate: number, startSec: number, endSec: number): number {
  const start = Math.floor(startSec * sampleRate);
  const end = Math.min(samples.length, Math.floor(endSec * sampleRate));
  let previous = samples[start] ?? 0;
  let lastCross = -1;
  const periods: number[] = [];
  for (let i = start + 1; i < end; i++) {
    const current = samples[i];
    if (previous <= 0 && current > 0) {
      if (lastCross >= 0) periods.push(i - lastCross);
      lastCross = i;
    }
    previous = current;
  }
  return periods.length ? sampleRate / (periods.reduce((a, b) => a + b, 0) / periods.length) : 0;
}

describe('advanced creative effects DSP', () => {
  it('comb filter creates an echo at the selected delay offset', () => {
    const input = new Float32Array(24);
    input[0] = 1;
    const output = combFilterSamples(input, 1000, 5, 0.5, 1);
    assert.equal(output[0], 1);
    assert.equal(output[5], 0.5);
    assert.equal(output[4], 0);
  });

  it('single-sideband frequency shifter moves a 440Hz tone up by 100Hz', () => {
    const sampleRate = 8000;
    const input = new Float32Array(sampleRate);
    for (let i = 0; i < input.length; i++) input[i] = Math.sin(2 * Math.PI * 440 * i / sampleRate);
    const output = frequencyShiftSamples(input, sampleRate, 100, 1);
    const measured = estimateFrequency(output, sampleRate, 0.15, 0.85);
    assert.ok(Math.abs(measured - 540) < 4, `expected about 540Hz, got ${measured}`);
  });

  it('mid-side processing can remove side energy while preserving the center', () => {
    const left = new Float32Array([1, 0.5, -0.25]);
    const right = new Float32Array([1, 0.5, -0.25]);
    const result = midSideProcessSamples(left, right, 0, -24, 1);
    for (let i = 0; i < left.length; i++) {
      assert.ok(Math.abs(result.left[i] - left[i]) < 1e-5);
      assert.ok(Math.abs(result.right[i] - right[i]) < 1e-5);
    }
  });

  it('transient gate reduces a low-level tail without mutating the source', () => {
    const input = new Float32Array(2000);
    input.fill(0.002);
    for (let i = 100; i < 180; i++) input[i] = 0.8;
    const output = transientGateSamples(input, 1000, -18, 20, 20);
    assert.ok(output[500] < input[500] * 0.25);
    assert.ok(Math.abs(input[500] - 0.002) < 1e-7);
  });

  it('downward expander attenuates material below its threshold', () => {
    const input = new Float32Array(1000);
    input.fill(0.01);
    const output = gateExpanderSamples(input, 1000, -30, 5, 24, 5, 30);
    assert.ok(Math.abs(output[900]) < Math.abs(input[900]));
  });

  it('hard tune returns a finite clip with the original duration', () => {
    const sampleRate = 8000;
    const input = new Float32Array(sampleRate);
    for (let i = 0; i < input.length; i++) input[i] = Math.sin(2 * Math.PI * 431 * i / sampleRate) * 0.4;
    const output = hardTuneSamples(input, sampleRate, 'C', 'Major', 3, 0.8);
    assert.equal(output.length, input.length);
    assert.ok(output.every(Number.isFinite));
  });
});
