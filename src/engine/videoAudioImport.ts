export interface VideoAudioStreamInfo {
  index: number;
  language: string;
  codec: string;
  channels: string;
  sampleRate: number;
  isDefault: boolean;
  label: string;
}

export interface VideoAudioInspection {
  streams: VideoAudioStreamInfo[];
  durationSec: number;
}

export interface ExtractedVideoAudioStream extends VideoAudioStreamInfo {
  mediaUrl: string;
  durationSec: number;
  waveformPeaks: number[];
  waveformBinsPerSec: number;
}

export interface ExtractedVideoAudio {
  streams: ExtractedVideoAudioStream[];
  durationSec: number;
}

export interface VideoAudioImportBridge {
  probeVideoAudio(file: File): Promise<VideoAudioInspection>;
  extractVideoAudio(file: File, streamIndexes: number[]): Promise<ExtractedVideoAudio>;
  readMediaAsset(mediaUrl: string): Promise<Uint8Array>;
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

export async function inspectVideoAudio(
  file: File,
  bridge: VideoAudioImportBridge | undefined,
): Promise<VideoAudioInspection> {
  if (!bridge || typeof bridge.probeVideoAudio !== 'function') {
    throw new Error('Video stream inspection requires the packaged Cadence Audio desktop app.');
  }
  const result = await bridge.probeVideoAudio(file);
  if (!result || !Array.isArray(result.streams)) {
    throw new Error('The media probe returned an invalid audio stream list.');
  }
  return result;
}

/**
 * FFmpeg writes each selected audio stream to a persistent FLAC file. The
 * renderer receives only metadata and a local file URL, never the full audio
 * byte stream, keeping long imports out of JavaScript heap and AudioBuffer RAM.
 */
export async function extractVideoAudio(
  file: File,
  streamIndexes: number[],
  bridge: VideoAudioImportBridge | undefined,
): Promise<ExtractedVideoAudio> {
  if (!bridge || typeof bridge.extractVideoAudio !== 'function') {
    throw new Error('Fast video audio extraction requires the packaged Cadence Audio desktop app.');
  }
  const selected = [...new Set(streamIndexes)];
  if (selected.length === 0 || selected.some((index) => !Number.isInteger(index) || index < 0)) {
    throw new Error('Select at least one valid audio stream.');
  }

  const result = await bridge.extractVideoAudio(file, selected);
  if (!result || !Array.isArray(result.streams) || result.streams.length !== selected.length) {
    throw new Error('FFmpeg did not return every selected audio stream.');
  }
  for (const stream of result.streams) {
    if (
      !selected.includes(stream.index) ||
      typeof stream.mediaUrl !== 'string' ||
      (!stream.mediaUrl.startsWith('file://') && !stream.mediaUrl.startsWith('blob:')) ||
      !Number.isFinite(stream.durationSec) ||
      stream.durationSec <= 0 ||
      !Array.isArray(stream.waveformPeaks)
    ) {
      throw new Error('FFmpeg returned invalid streamed audio metadata.');
    }
  }
  return result;
}

export async function readStreamMediaBytes(
  mediaUrl: string,
  bridge: Pick<VideoAudioImportBridge, 'readMediaAsset'> | undefined,
): Promise<Uint8Array> {
  if (mediaUrl.startsWith('blob:')) {
    const response = await fetch(mediaUrl);
    if (!response.ok) throw new Error('Could not read the embedded project audio asset.');
    return new Uint8Array(await response.arrayBuffer());
  }
  if (!bridge || typeof bridge.readMediaAsset !== 'function') {
    throw new Error('The local imported audio file is unavailable outside the desktop app.');
  }
  const bytes = await bridge.readMediaAsset(mediaUrl);
  if (!(bytes instanceof Uint8Array) || bytes.byteLength <= 4) {
    throw new Error('The local imported audio file is empty or missing.');
  }
  return bytes;
}
