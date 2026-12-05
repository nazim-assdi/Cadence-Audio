import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeAudioDna,
  buildMixBlueprint,
  type AudioSignalBuffer,
} from './mixIntelligence';

function makeBuffer(
  sampleRate: number,
  channels: Float32Array[],
): AudioSignalBuffer {
  const length = channels[0]?.length ?? 0;
  return {
    sampleRate,
    length,
    numberOfChannels: channels.length,
    duration: length / sampleRate,
    getChannelData(channel: number) {
      const data = channels[channel];
      if (!data) throw new Error('Missing channel');
      return data;
    },
  };
}

function sine(sampleRate: number, durationSec: number, frequency: number, amplitude: number, phase = 0) {
  const samples = new Float32Array(Math.floor(sampleRate * durationSec));
  for (let i = 0; i < samples.length; i += 1) {
    samples[i] = amplitude * Math.sin((2 * Math.PI * frequency * i) / sampleRate + phase);
  }
  return samples;
}

test('Audio DNA measures sample peak, average RMS and crest factor for a mono sine', () => {
  const sampleRate = 48000;
  const report = analyzeAudioDna(makeBuffer(sampleRate, [sine(sampleRate, 1, 1000, 0.5)]));

  assert.ok(Math.abs(report.peakDbfs - -6.02) < 0.1, `peak was ${report.peakDbfs}`);
  assert.ok(Math.abs(report.rmsDbfs - -9.03) < 0.15, `RMS was ${report.rmsDbfs}`);
  assert.ok(Math.abs(report.crestFactorDb - 3.01) < 0.2);
  assert.equal(report.channels, 1);
  assert.ok(report.midSharePercent > report.lowSharePercent);
  assert.ok(report.midSharePercent > report.highSharePercent);
  assert.ok(Math.abs(report.phaseCorrelation - 1) < 0.001);
  assert.equal(report.stereoWidthPercent, 0);
});

test('Audio DNA retains stereo energy and flags an out-of-phase wide signal', () => {
  const sampleRate = 48000;
  const left = sine(sampleRate, 1, 440, 0.4);
  const right = sine(sampleRate, 1, 440, 0.4, Math.PI);
  const report = analyzeAudioDna(makeBuffer(sampleRate, [left, right]));

  assert.ok(report.rmsDbfs > -11.5);
  assert.ok(report.phaseCorrelation < -0.99);
  assert.equal(report.stereoWidthPercent, 1000);
  assert.ok(report.lowSharePercent + report.midSharePercent + report.highSharePercent > 99);
});

test('Audio DNA reports clipping and section-to-section dynamic range', () => {
  const sampleRate = 48000;
  const mono = new Float32Array(sampleRate * 2);
  for (let i = 0; i < mono.length; i += 1) {
    const amplitude = i < sampleRate ? 0.1 : 1;
    mono[i] = amplitude * Math.sin((2 * Math.PI * 220 * i) / sampleRate);
  }
  const report = analyzeAudioDna(makeBuffer(sampleRate, [mono]));

  assert.ok(report.clippingPercent > 0);
  assert.ok(report.dynamicRangeDb > 10, `dynamic range was ${report.dynamicRangeDb}`);
});

test('Mix blueprint recommends gentle dynamics and mono compatibility for risky sources', () => {
  const sampleRate = 48000;
  const left = new Float32Array(sampleRate * 2);
  const right = new Float32Array(sampleRate * 2);
  for (let i = 0; i < left.length; i += 1) {
    const amplitude = i < sampleRate ? 0.05 : 0.9;
    const sample = amplitude * Math.sin((2 * Math.PI * 220 * i) / sampleRate);
    left[i] = sample;
    right[i] = -sample;
  }
  const report = analyzeAudioDna(makeBuffer(sampleRate, [left, right]));
  const suggestions = buildMixBlueprint(report, 'vocal');

  assert.ok(suggestions.some((item) => item.id === 'mono-compatibility'));
  assert.ok(suggestions.some((item) => item.id === 'dynamic-control'));
});

test('Mix blueprint leaves an already balanced source alone', () => {
  const sampleRate = 48000;
  const report = analyzeAudioDna(makeBuffer(sampleRate, [sine(sampleRate, 1, 1000, 0.25)]));
  const suggestions = buildMixBlueprint(report, 'audio');

  assert.ok(suggestions.every((item) => item.change === null));
});

test('Audio DNA rejects empty or invalid sample data', () => {
  assert.throws(() => analyzeAudioDna(makeBuffer(48000, [new Float32Array(0)])), /empty/);
  assert.throws(() => analyzeAudioDna(makeBuffer(0, [new Float32Array(16)])), /sample rate/);
});
