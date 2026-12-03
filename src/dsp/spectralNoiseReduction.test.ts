import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { reduceSpectralNoise } from './spectralNoiseReduction';

function rms(values: Float32Array, start: number, end: number): number {
  let sum = 0;
  let count = 0;
  for (let i = start; i < end; i++) {
    sum += values[i] * values[i];
    count++;
  }
  return Math.sqrt(sum / Math.max(1, count));
}

describe('spectral noise reduction', () => {
  it('reduces a learned noise floor while retaining a steady tone', () => {
    const sampleRate = 16000;
    const input = new Float32Array(sampleRate);
    let seed = 7;
    for (let i = 0; i < input.length; i++) {
      seed = (seed * 16807) % 2147483647;
      const noise = ((seed / 2147483647) * 2 - 1) * 0.12;
      const tone = i < sampleRate * 0.25 ? 0 : Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.35;
      input[i] = noise + tone;
    }

    const output = reduceSpectralNoise(input, sampleRate, {
      noiseStartSec: 0,
      noiseDurationSec: 0.22,
      amount: 0.75,
      fftSize: 1024,
    });

    const noiseStart = Math.floor(sampleRate * 0.4);
    const noiseEnd = Math.floor(sampleRate * 0.7);
    const residual = new Float32Array(noiseEnd - noiseStart);
    for (let i = noiseStart; i < noiseEnd; i++) {
      residual[i - noiseStart] = output[i] - Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.35;
    }

    assert.ok(rms(residual, 0, residual.length) < 0.12, 'residual noise should be reduced');
    assert.ok(rms(output, sampleRate * 0.4, sampleRate * 0.7) > 0.12, 'the 440Hz tone should remain audible');
  });

  it('returns a copy unchanged when reduction amount is zero', () => {
    const input = new Float32Array([0.1, -0.2, 0.3]);
    const output = reduceSpectralNoise(input, 48000, {
      noiseStartSec: 0,
      noiseDurationSec: 0.2,
      amount: 0,
    });
    assert.deepEqual(Array.from(output), Array.from(input));
    assert.notEqual(output, input);
  });
});
