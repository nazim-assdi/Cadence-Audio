export interface ExtractedVideoAudio {
  wavData: Uint8Array;
}

export interface VideoAudioImportBridge {
  extractVideoAudio(file: File): Promise<ExtractedVideoAudio>;
}

export function isVideoMediaFile(file: Pick<File, 'name' | 'type'>): boolean {
  if (file.type.toLowerCase().startsWith('video/')) return true;
  return /\\.(mp4|m4v|mov|webm|mkv|avi|mpeg|mpg|3gp|ogv|ts|mts|m2ts|wmv|flv)$/i.test(file.name);
}

/**
 * Extract the first audio stream in Electron's main process using the bundled
 * FFmpeg executable. The result is PCM WAV, so no real-time video playback or
 * lossy audio re-encoding is required.
 */
export async function extractVideoAudio(
  file: File,
  bridge: VideoAudioImportBridge | undefined,
): Promise<Blob> {
  if (!bridge || typeof bridge.extractVideoAudio !== 'function') {
    throw new Error('Fast video audio extraction requires the packaged Cadence Audio desktop app.');
  }

  const result = await bridge.extractVideoAudio(file);
  const bytes = result?.wavData;
  if (!(bytes instanceof Uint8Array) || bytes.byteLength <= 44) {
    throw new Error('FFmpeg returned an empty or invalid audio file.');
  }
  if (
    bytes[0] !== 0x52 || bytes[1] !== 0x49 || bytes[2] !== 0x46 || bytes[3] !== 0x46 ||
    bytes[8] !== 0x57 || bytes[9] !== 0x41 || bytes[10] !== 0x56 || bytes[11] !== 0x45
  ) {
    throw new Error('FFmpeg returned audio in an unexpected format. Expected a PCM WAV stream.');
  }

  const ownedBytes = new Uint8Array(bytes.byteLength);
  ownedBytes.set(bytes);
  return new Blob([ownedBytes.buffer], { type: 'audio/wav' });
}
