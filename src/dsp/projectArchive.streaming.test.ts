import test from 'node:test';
import assert from 'node:assert/strict';
import type { AudioClip } from '../types/daw';
import { createInitialProject } from '../engine/defaultPresets';
import { createProjectArchive, loadProjectArchive } from './projectArchive';

test('Cadence archive embeds file-backed FLAC clips and restores their media URL without decoding PCM', async () => {
  const base = createInitialProject();
  const tracks = base.tracks.map((track) => ({
    ...track,
    clips: [] as AudioClip[],
    midiClips: undefined,
    instrument: undefined,
  }));
  const payload = new Uint8Array([0x66, 0x4c, 0x61, 0x43, 7, 8, 9, 10]);
  tracks[0].clips.push({
    id: 'clip-streamed-test',
    sourceId: 'src-streamed-test',
    name: 'Long Video Audio · ENG',
    startTimeSec: 0,
    durationSec: 1800,
    sourceOffsetSec: 0,
    fadeInSec: 0,
    fadeOutSec: 0,
    fadeInCurve: 'linear',
    fadeOutCurve: 'linear',
    gainDb: 0,
    timeStretchRate: 1,
    pitchShiftSemitones: 0,
    color: '#38BDF8',
    origin: 'import',
    streamUrl: 'file:///cadence-managed-media/test.flac',
    waveformPeaks: [0.1, 0.3, 0.8],
    waveformBinsPerSec: 20,
  });

  const project = { ...base, tracks };
  const archive = await createProjectArchive(
    project,
    {},
    [],
    async (mediaUrl) => {
      assert.equal(mediaUrl, 'file:///cadence-managed-media/test.flac');
      return payload;
    },
  );
  const loaded = await loadProjectArchive(archive, async () => {
    throw new Error('A streamed FLAC clip must not be decoded into an AudioBuffer during project load.');
  });

  const restored = loaded.project.tracks[0].clips[0];
  assert.match(restored.streamUrl ?? '', /^blob:/);
  assert.equal(restored.waveformBinsPerSec, 20);
  assert.deepEqual(restored.waveformPeaks, [0.1, 0.3, 0.8]);
  assert.equal(Object.keys(loaded.sources).length, 0);

  const response = await fetch(restored.streamUrl!);
  assert.equal(response.ok, true);
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [...payload]);
  URL.revokeObjectURL(restored.streamUrl!);
});
