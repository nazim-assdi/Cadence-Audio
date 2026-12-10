export interface VideoAudioCapture {
  audioBlob: Blob;
  durationSec: number;
  mimeType: string;
}

export function isVideoMediaFile(file: Pick<File,'name'|'type'>): boolean {
  if (file.type.toLowerCase().startsWith('video/')) return true;
  return /\.(mp4|m4v|mov|webm|mkv|avi|mpeg|mpg|3gp|ogv)$/i.test(file.name);
}

export function chooseAudioRecorderMimeType(supported: readonly string[]): string | undefined {
  const preferred = [
    'audio/webm;codecs=opus',
    'audio/ogg;codecs=opus',
    'audio/mp4',
    'audio/webm',
    'audio/ogg',
  ];
  return preferred.find((candidate) => supported.includes(candidate));
}

/**
 * Capture only the decoded audio from a video through Web Audio.
 * The media element is routed to a MediaStreamDestination (not speakers),
 * then MediaRecorder encodes an audio-only stream which decodeAudioData can read.
 */
export async function captureVideoAudio(
  file: File,
  context: AudioContext,
): Promise<VideoAudioCapture> {
  if (typeof document === 'undefined' || typeof MediaRecorder === 'undefined') {
    throw new Error('Video audio extraction requires the packaged Chromium desktop runtime.');
  }

  const mimeType = chooseAudioRecorderMimeType([
    'audio/webm;codecs=opus',
    'audio/ogg;codecs=opus',
    'audio/mp4',
    'audio/webm',
    'audio/ogg',
  ].filter((value) => MediaRecorder.isTypeSupported(value)));
  if (!mimeType) {
    throw new Error('This runtime has no supported audio recorder format for video extraction.');
  }

  const objectUrl = URL.createObjectURL(file);
  const media = document.createElement('video');
  media.preload = 'auto';
  media.playsInline = true;
  media.controls = false;

  let mediaSource: MediaElementAudioSourceNode | null = null;
  let destination: MediaStreamAudioDestinationNode | null = null;
  let recorder: MediaRecorder | null = null;
  let recorderStopped: Promise<void> | null = null;
  let durationSec = 0;

  try {
    mediaSource = context.createMediaElementSource(media);
    destination = context.createMediaStreamDestination();
    mediaSource.connect(destination);

    if (destination.stream.getAudioTracks().length === 0) {
      throw new Error('The browser could not create an audio capture track for this video.');
    }

    recorder = new MediaRecorder(destination.stream, { mimeType });
    const chunks: Blob[] = [];
    recorderStopped = new Promise<void>((resolve, reject) => {
      recorder!.addEventListener('dataavailable', (event: BlobEvent) => {
        if (event.data.size > 0) chunks.push(event.data);
      });
      recorder!.addEventListener('error', (event: Event) => {
        const mediaError = (event as Event & { error?: DOMException }).error;
        reject(mediaError ?? new Error('The video audio recorder failed.'));
      }, { once: true });
      recorder!.addEventListener('stop', () => resolve(), { once: true });
    });

    const metadataReady = new Promise<void>((resolve, reject) => {
      media.addEventListener('loadedmetadata', () => {
        durationSec = media.duration;
        resolve();
      }, { once: true });
      media.addEventListener('error', () => reject(
        new Error('The video codec or container could not be decoded by this runtime.'),
      ), { once: true });
    });

    const playbackEnded = new Promise<void>((resolve, reject) => {
      media.addEventListener('ended', () => resolve(), { once: true });
      media.addEventListener('error', () => reject(
        new Error('Video playback stopped before audio extraction completed.'),
      ), { once: true });
    });

    media.src = objectUrl;
    media.load();

    const resumePromise = context.state === 'suspended' ? context.resume() : Promise.resolve();
    recorder.start(500);
    // Start play in the same user gesture task; do not wait for metadata first.
    const playPromise = media.play();
    await Promise.all([metadataReady, resumePromise, playPromise]);

    if (!Number.isFinite(durationSec) || durationSec <= 0) {
      throw new Error('The video has no readable duration.');
    }
    await playbackEnded;

    if (recorder.state !== 'inactive') recorder.stop();
    await recorderStopped;

    const outputType = recorder.mimeType || mimeType;
    const audioBlob = new Blob(chunks, { type: outputType });
    if (audioBlob.size === 0) {
      throw new Error('No audio data was captured from this video.');
    }
    return { audioBlob, durationSec, mimeType: outputType };
  } catch (error) {
    if (recorder && recorder.state !== 'inactive') {
      try { recorder.stop(); } catch { /* recorder may already be stopping */ }
    }
    if (recorderStopped) {
      try { await recorderStopped; } catch { /* preserve the original failure */ }
    }
    throw error instanceof Error ? error : new Error('Could not extract audio from this video.');
  } finally {
    media.pause();
    media.removeAttribute('src');
    media.load();
    try { mediaSource?.disconnect(); } catch { /* already disconnected */ }
    try { destination?.stream.getTracks().forEach((track) => track.stop()); } catch { /* released */ }
    URL.revokeObjectURL(objectUrl);
  }
}
