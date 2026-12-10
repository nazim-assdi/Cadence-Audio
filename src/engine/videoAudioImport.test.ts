import test from 'node:test';
import assert from 'node:assert/strict';
import { extractVideoAudio, isVideoMediaFile } from './videoAudioImport';

test('video media detection recognizes MIME types and common container extensions', () => {
  assert.equal(isVideoMediaFile({ name: 'film.mp4', type: '' }), true);
  assert.equal(isVideoMediaFile({ name: 'film.MOV', type: 'application/octet-stream' }), true);
  assert.equal(isVideoMediaFile({ name: 'film.webm', type: 'video/webm' }), true);
  assert.equal(isVideoMediaFile({ name: 'film.m2ts', type: '' }), true);
  assert.equal(isVideoMediaFile({ name: 'song.wav', type: 'audio/wav' }), false);
});

test('video extraction reports when the desktop FFmpeg bridge is unavailable', async () => {
  const file = new File(['video'], 'clip.mp4', { type: 'video/mp4' });
  await assert.rejects(() => extractVideoAudio(file, undefined), /packaged Cadence Audio desktop app/);
});

test('video extraction returns a lossless FLAC Blob from native FFmpeg bytes', async () => {
  const file = new File(['video'], 'clip.mp4', { type: 'video/mp4' });
  const audioData = new Uint8Array(48);
  audioData.set([0x66, 0x4c, 0x61, 0x43], 0);
  let receivedFile: File | undefined;
  const blob = await extractVideoAudio(file, {
    extractVideoAudio: async (selectedFile) => {
      receivedFile = selectedFile;
      return { audioData, mimeType: 'audio/flac' };
    },
  });
  assert.equal(receivedFile, file);
  assert.equal(blob.type, 'audio/flac');
  assert.equal(blob.size, 48);
});

test('video extraction rejects empty and non-FLAC native output', async () => {
  const file = new File(['video'], 'clip.mp4', { type: 'video/mp4' });
  await assert.rejects(
    () => extractVideoAudio(file, { extractVideoAudio: async () => ({ audioData: new Uint8Array(0), mimeType: 'audio/flac' }) }),
    /empty or invalid audio file/,
  );
  await assert.rejects(
    () => extractVideoAudio(file, { extractVideoAudio: async () => ({ audioData: new Uint8Array(64), mimeType: 'audio/flac' }) }),
    /unexpected format/,
  );
});
