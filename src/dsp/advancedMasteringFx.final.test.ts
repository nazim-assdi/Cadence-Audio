import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  crossfeedStereoSamples,
  spectralRepairSamples,
  transientClipperSamples,
} from './advancedMasteringFx';

describe('final mastering DSP safety checks', () => {
  it('enforces the configured ceiling even when it is below the start threshold', () => {
    const input = new Float32Array([0.25, 0.5, 0.8, 1, 1.5, -1.5]);
    const output = transientClipperSamples(input, 0, -12, 1);
    const ceiling = Math.pow(10, -12 / 20) + 1e-6;
    assert.ok(output.every((sample) => Math.abs(sample) <= ceiling));
  });

  it('crossfeed preserves a stronger direct channel while introducing the opposite ear blend', () => {
    const left = new Float32Array(4000);
    const right = new Float32Array(4000);
    for (let i = 0; i < left.length; i++) left[i] = Math.sin(2 * Math.PI * 440 * i / 8000) * 0.4;
    const result = crossfeedStereoSamples(left, right, 8000, 0.35, 700, 0.2);
    const rms = (samples: Float32Array) => Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
    assert.ok(rms(result.left) > rms(result.right));
    assert.ok(rms(result.right) > 0.001);
  });

  it('click repair remains finite and preserves buffer length for continuous audio', () => {
    const input = new Float32Array(4096);
    for (let i = 0; i < input.length; i++) input[i] = Math.sin(2 * Math.PI * 330 * i / 16000) * 0.25;
    const output = spectralRepairSamples(input, 16000, 6, 1, 0.8);
    assert.equal(output.length, input.length);
    assert.ok(output.every(Number.isFinite));
  });
});
