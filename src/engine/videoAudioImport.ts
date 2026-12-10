export interface ExtractedVideoAudio {
  audioData: Uint8Array;
  mimeType: 'audio/flac';
}

export interface VideoAudioImportBridge {
  extractVideoAudio(file: File): Promise<ExtractedVideoAudio>;
}

const VIDEO_EXTENSIONS = [
  '.mp4', '.m4v', '.mov', '.webm', '.mkv', '.avi', '.mpeg', '.mpg',
  '.3gp', '.ogv', '.ts', '.mts', '.m2ts', '.wmv', '.flv',
];

export function isVideoMediaFile(file: Pick<File, 'name' | 'type'>): boolean {
  if (file.type.toLowerCase().startsWith('video/')) return true;
  const lowerName = file.name.toLowerCase();
  return VIDEO_EXTENSIONS.some((extension) => lowerName.endsWith(extension));
}

/**
 * Extract the first audio stream in Electron's main process using the bundled
 * FFmpeg executable. The intermediate is lossless FLAC, so extraction does not
 * wait for real-time playback or add another lossy audio encoding stage.
 */
export async function extractVideoAudio(
  file: File,
  bridge: VideoAudioImportBridge | undefined,
): Promise<Blob> {
  if (!bridge || typeof bridge.extractVideoAudio !== 'function') {
    throw new Error('Fast video audio extraction requires the packaged Cadence Audio desktop app.');
  }

  const result = await bridge.extractVideoAudio(file);
  const bytes = result?.audioData;
  if (!(bytes instanceof Uint8Array) || bytes.byteLength <= 4) {
    throw new Error('FFmpeg returned an empty or invalid audio file.');
  }
  if (
    bytes[0] !== 0x66 || bytes[1] !== 0x4c || bytes[2] !== 0x61 || bytes[3] !== 0x43 ||
    result.mimeType !== 'audio/flac'
  ) {
    throw new Error('FFmpeg returned audio in an unexpected format. Expected a lossless FLAC stream.');
  }

  const ownedBytes = new Uint8Array(bytes.byteLength);
  ownedBytes.set(bytes);
  return new Blob([ownedBytes.buffer], { type: 'audio/flac' });
}
