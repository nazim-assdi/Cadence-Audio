import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialProject } from './defaultPresets';
import { computeFadeGain } from './timelineMath';
import {
  buildRenderChunkRanges,
  estimateRenderPreRollSec,
  sliceProjectToRenderRange,
} from './chunkedOfflineRender';

test('render chunk ranges partition the full frame range without gaps or duplicates', () => {
  const ranges = buildRenderChunkRanges(25, 10);
  assert.deepEqual(ranges, [
    { startFrame: 0, endFrame: 10 },
    { startFrame: 10, endFrame: 20 },
    { startFrame: 20, endFrame: 25 },
  ]);
  assert.equal(ranges.reduce((sum, range) => sum + range.endFrame - range.startFrame, 0), 25);
  assert.throws(() => buildRenderChunkRanges(0, 10), /positive safe integer/);
  assert.throws(() => buildRenderChunkRanges(10, 0), /positive safe integer/);
});

test('render pre-roll covers enabled reverb and tempo delay tails but remains bounded', () => {
  const project = createInitialProject();
  const track = project.tracks[0];
  track.sendReverb = 0.8;
  track.fx.spatial.reverbEnabled = true;
  track.fx.spatial.reverbMix = 0.4;
  track.fx.spatial.reverbDecaySec = 4;
  track.sendDelay = 0.7;
  track.fx.spatial.delayEnabled = true;
  track.fx.spatial.delayMix = 0.3;
  track.fx.spatial.delayFeedback = 0.8;
  assert.ok(estimateRenderPreRollSec(project) >= 10);
  track.fx.spatial.reverbDecaySec = 100;
  track.fx.spatial.delayFeedback = 0.85;
  assert.equal(estimateRenderPreRollSec(project), 30);
});

test('project range slicing trims timeline clips and advances source offsets for the rendered section', () => {
  const project = createInitialProject();
  const original = project.tracks[0].clips[0];
  original.startTimeSec = 4;
  original.durationSec = 20;
  original.sourceOffsetSec = 3;
  original.timeStretchRate = 1.5;
  original.fadeInSec = 2;
  original.fadeOutSec = 4;
  original.streamUrl = 'file:///cadence/media/audio.flac';
  original.waveformPeaks = [0.1, 0.2, 0.3];

  const sliced = sliceProjectToRenderRange(project, 5, 12);
  const clip = sliced.tracks[0].clips[0];
  assert.equal(clip.startTimeSec, 0);
  assert.equal(clip.durationSec, 7);
  assert.equal(clip.sourceOffsetSec, 4.5);
  assert.equal(clip.streamUrl, original.streamUrl);
  assert.deepEqual(clip.waveformPeaks, original.waveformPeaks);
  assert.equal(clip.fadeInSec, 0);
  assert.equal(clip.fadeOutSec, 0);
  assert.ok(clip.renderGainEnvelope && clip.renderGainEnvelope.length > 1);
  assert.ok(Math.abs(clip.renderGainEnvelope[0].gain - computeFadeGain(0.5, original.fadeInCurve, false)) < 1e-8);
});

test('project range slicing excludes clips outside the chunk and trims MIDI notes at both edges', () => {
  const project = createInitialProject();
  project.bpm = 120;
  const track = project.tracks[0];
  track.clips[0].startTimeSec = 40;
  track.clips[0].durationSec = 5;
  track.midiClips = [{
    id: 'midi-range',
    name: 'Range notes',
    startBeat: 0,
    lengthBeats: 16,
    notes: [
      { id: 'before', pitch: 60, startBeat: 1, durationBeats: 2, velocity: 0.7 },
      { id: 'inside', pitch: 64, startBeat: 5, durationBeats: 4, velocity: 0.8 },
      { id: 'after', pitch: 67, startBeat: 12, durationBeats: 1, velocity: 0.9 },
    ],
  }];

  const sliced = sliceProjectToRenderRange(project, 3, 5);
  assert.equal(sliced.tracks[0].clips.length, 0);
  assert.equal(sliced.tracks[0].midiClips?.length, 1);
  const midi = sliced.tracks[0].midiClips![0];
  assert.equal(midi.startBeat, 6);
  assert.deepEqual(midi.notes.map((note) => note.id), ['before', 'inside']);
  assert.equal(midi.notes[0].startBeat, 0);
  assert.equal(midi.notes[0].durationBeats, 0);
});
