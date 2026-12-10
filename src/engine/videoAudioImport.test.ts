import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractVideoAudio,
  inspectVideoAudio,
  isVideoMediaFile,
  readStreamMediaBytes,
  type ExtractedVideoAudio,
  type VideoAudioImportBridge,
  type VideoAudioStreamInfo,
} from './videoAudioImport';

const stream: VideoAudioStreamInfo = {
  index: 1,
  language: 'eng',
  codec: 'aac',
  channels: 'stereo',
  sampleRate: 48000,
  isDefault: true,
  label: 'Audio 1 · ENG · aac · stereo',
};

test('video media detection recognizes common containers and extension-only filenames', () => {
  assert.equal(isVideoMediaFile({ name: 'film.mp4', type: '' }), true);
  assert.equal(isVideoMediaFile({ name: 'film.MOV', type: 'application/octet-stream' }), true);
  assert.equal(isVideoMediaFile({ name: 'film.webm', type: 'video/webm' }), true);
  assert.equal(isVideoMediaFile({ name: 'film.m2ts', type: '' }), true);
  assert.equal(isVideoMediaFile({ name: 'song.wav', type: 'audio/wav' }), false);
});

test('video inspection requires the native desktop probe bridge', async () => {
  const file = new File(['video'], 'clip.mp4', { type: 'video/mp4' });
  await assert.rejects(() => inspectVideoAudio(file, undefined), /packaged Cadence Audio desktop app/);
});

test('video inspection exposes every stream and the default stream metadata', async () => {
  const file = new File(['video'], 'clip.mp4', { type: 'video/mp4' });
  const streams = [stream, { ...stream, index: 2, language: 'fra', codec: 'ac3', isDefault: false }];
  const bridge = {
    probeVideoAudio: async (selectedFile: File) => {
      assert.equal(selectedFile, file);
      return { streams, durationSec: 126.5 };
    },
  } as VideoAudioImportBridge;
  const result = await inspectVideoAudio(file, bridge);
  assert.equal(result.streams.length, 2);
  assert.equal(result.streams[1].language, 'fra');
  assert.equal(result.durationSec, 126.5);
});

test('video extraction passes all selected stream indexes to the native FFmpeg bridge', async () => {
  const file = new File(['video'], 'clip.mp4', { type: 'video/mp4' });
  let receivedIndexes: number[] = [];
  const result: ExtractedVideoAudio = {
    durationSec: 4,
    streams: [
      { ...stream, mediaUrl: 'file:///cadence/media/english.flac', durationSec: 4, waveformPeaks: [0.1, 0.4], waveformBinsPerSec: 20 },
      { ...stream, index: 2, language: 'fra', mediaUrl: 'file:///cadence/media/french.flac', durationSec: 4, waveformPeaks: [0.2, 0.5], waveformBinsPerSec: 20 },
    ],
  };
  const bridge = {
    extractVideoAudio: async (_selectedFile: File, indexes: number[]) => {
      receivedIndexes = indexes;
      return result;
    },
  } as VideoAudioImportBridge;
  const extracted = await extractVideoAudio(file, [1, 2, 2], bridge);
  assert.deepEqual(receivedIndexes, [1, 2]);
  assert.equal(extracted.streams.length, 2);
  assert.equal(extracted.streams[1].language, 'fra');
});

test('video extraction rejects empty selections and invalid native output', async () => {
  const file = new File(['video'], 'clip.mp4', { type: 'video/mp4' });
  const bridge = {
    extractVideoAudio: async () => ({
      durationSec: 4,
      streams: [{ ...stream, mediaUrl: 'https://example.invalid/audio.flac', durationSec: 4, waveformPeaks: [], waveformBinsPerSec: 20 }],
    }),
  } as unknown as VideoAudioImportBridge;
  await assert.rejects(() => extractVideoAudio(file, [], bridge), /Select at least one valid audio stream/);
  await assert.rejects(() => extractVideoAudio(file, [1], bridge), /invalid streamed audio metadata/);
});

test('streamed media can be loaded from either a project blob URL or the managed desktop media bridge', async () => {
  const payload = new Uint8Array([0x66, 0x4c, 0x61, 0x43, 1, 2, 3]);
  const blobUrl = URL.createObjectURL(new Blob([payload], { type: 'audio/flac' }));
  try {
    const fromBlob = await readStreamMediaBytes(blobUrl, undefined);
    assert.deepEqual([...fromBlob], [...payload]);
  } finally {
    URL.revokeObjectURL(blobUrl);
  }

  let requestedUrl = '';
  const fromDesktop = await readStreamMediaBytes('file:///cadence/media/audio.flac', {
    readMediaAsset: async (url: string) => {
      requestedUrl = url;
      return payload;
    },
  });
  assert.equal(requestedUrl, 'file:///cadence/media/audio.flac');
  assert.deepEqual([...fromDesktop], [...payload]);
});
