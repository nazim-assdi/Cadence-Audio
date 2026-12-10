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

test('video extraction returns a WAV Blob from native FFmpeg bytes', async () => {
  const file = new File(['video'], 'clip.mp4', { type: 'video/mp4' });
  const wavData = new Uint8Array(48);
  wavData.set([0x52, 0x49, 0x46, 0x46], 0);
  wavData.set([0x57, 0x41, 0x56, 0x45], 8);
  let receivedFile: File | undefined;
  const blob = await extractVideoAudio(file, {
    extractVideoAudio: async (selectedFile) => {
      receivedFile = selectedFile;
      return { wavData };
    },
  });
  assert.equal(receivedFile, file);
  assert.equal(blob.type, 'audio/wav');
  assert.equal(blob.size, 48);
});

test('video extraction rejects empty and non-WAV native output', async () => {
  const file = new File(['video'], 'clip.mp4', { type: 'video/mp4' });
  await assert.rejects(
    () => extractVideoAudio(file, { extractVideoAudio: async () => ({ wavData: new Uint8Array(0) }) }),
    /empty or invalid audio file/,
  );
  await assert.rejects(
    () => extractVideoAudio(file, { extractVideoAudio: async () => ({ wavData: new Uint8Array(64) }) }),
    /unexpected format/,
  );
});
