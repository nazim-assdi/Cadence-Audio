import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

const workletSource = readFileSync(
  fileURLToPath(new URL('../../public/cadence-advanced-fx-worklet.js', import.meta.url)),
  'utf8'
);

type ProcessorInstance = {
  port: { onmessage: ((event: { data: Record<string, unknown> }) => void) | null };
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
};
type ProcessorConstructor = new () => ProcessorInstance;

function createProcessor(): ProcessorInstance {
  let Processor: ProcessorConstructor | undefined;

  class MockAudioWorkletProcessor {
    port = {
      onmessage: null as null | ((event: { data: Record<string, unknown> }) => void),
      postMessage: (_message: unknown) => undefined,
    };
  }

  runInNewContext(workletSource, {
    AudioWorkletProcessor: MockAudioWorkletProcessor,
    sampleRate: 48000,
    registerProcessor: (name: string, constructor: ProcessorConstructor) => {
      assert.equal(name, 'cadence-advanced-fx');
      Processor = constructor;
    },
  });

  assert.ok(Processor, 'AudioWorklet processor should register');
  return new Processor();
}

function configure(
  processor: ProcessorInstance,
  fx: Record<string, unknown>,
  automation: Record<string, unknown> = {},
  clipWindows: Array<{ startTimeSec: number; durationSec: number }> = []
) {
  processor.port.onmessage?.({
    data: { type: 'config', fx, automation, clipWindows, bpm: 120 },
  });
  processor.port.onmessage?.({
    data: { type: 'transport', playing: true, startTimeSec: 0 },
  });
}

function renderBlock(
  processor: ProcessorInstance,
  left: Float32Array,
  right = left
) {
  const outputLeft = new Float32Array(left.length);
  const outputRight = new Float32Array(right.length);
  processor.process([[left, right]], [[outputLeft, outputRight]]);
  return { left: outputLeft, right: outputRight };
}

describe('realtime Advanced FX AudioWorklet', () => {
  it('registers and passes stereo audio when every processor is bypassed', () => {
    const processor = createProcessor();
    configure(processor, {});
    const left = Float32Array.from([0.1, -0.2, 0.3, -0.4]);
    const right = Float32Array.from([-0.15, 0.25, -0.35, 0.45]);
    const result = renderBlock(processor, left, right);
    assert.deepEqual(Array.from(result.left), Array.from(left));
    assert.deepEqual(Array.from(result.right), Array.from(right));
  });

  it('interpolates a parameter automation lane on the audio render clock', () => {
    const processor = createProcessor();
    const left = new Float32Array(128);
    left.fill(0.95);
    const base = createProcessor();
    configure(base, {
      softClipSaturationEnabled: true,
      softClipThresholdDb: -2,
      softClipDrive: 4,
      softClipMix: 0,
    });
    const automated = createProcessor();
    configure(automated, {
      softClipSaturationEnabled: true,
      softClipThresholdDb: -2,
      softClipDrive: 4,
      softClipMix: 0,
    }, {
      softClipMix: [
        { id: 'k1', timeSec: 0, value: 1 },
        { id: 'k2', timeSec: 0.02, value: 1 },
      ],
    });
    const dry = renderBlock(base, left);
    const wet = renderBlock(automated, left);
    assert.ok(Math.abs(wet.left[0]) < Math.abs(dry.left[0]) - 0.05);
    assert.ok(wet.left.every(Number.isFinite));
  });

  it('runs a combined stereo FX chain without NaN or changing block length', () => {
    const processor = createProcessor();
    configure(processor, {
      subHarmonicAlignEnabled: true,
      subHarmonicAlignFrequencyHz: 110,
      subHarmonicAlignMix: 0.8,
      transientMatrixEnabled: true,
      transientMatrixLowCrossoverHz: 180,
      transientMatrixHighCrossoverHz: 4200,
      transientMatrixLowAttack: 0.3,
      transientMatrixLowSustain: 0,
      transientMatrixMidAttack: 0.2,
      transientMatrixMidSustain: -0.1,
      transientMatrixHighAttack: 0.25,
      transientMatrixHighSustain: -0.05,
      binauralPannerEnabled: true,
      binauralAzimuthDeg: 45,
      binauralElevationDeg: 10,
      binauralDistanceM: 1.5,
      binauralMix: 0.8,
      crossfeedEnabled: true,
      crossfeedAmount: 0.2,
      crossfeedCutoffHz: 700,
      crossfeedDelayMs: 0.2,
      dynamicTransientShaperEnabled: true,
      dynamicTransientShaperSensitivity: 0.6,
      dynamicTransientShaperAttack: 0.3,
      dynamicTransientShaperSustain: -0.1,
      dynamicTransientShaperMix: 0.8,
    });
    const left = new Float32Array(128);
    const right = new Float32Array(128);
    for (let i = 0; i < left.length; i++) {
      left[i] = Math.sin(2 * Math.PI * 80 * i / 48000) * 0.35;
      right[i] = Math.sin(2 * Math.PI * 80 * (i - 3) / 48000) * 0.35;
    }
    const result = renderBlock(processor, left, right);
    assert.equal(result.left.length, left.length);
    assert.equal(result.right.length, right.length);
    assert.ok(result.left.every(Number.isFinite));
    assert.ok(result.right.every(Number.isFinite));
  });
});
