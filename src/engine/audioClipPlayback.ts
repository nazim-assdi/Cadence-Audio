import type { AudioClip } from '../types/daw';

export interface AudioClipPlaybackRange {
  whenOffsetSec: number;
  sourceOffsetSec: number;
  sourceDurationSec: number;
  timelineDurationSec: number;
}

/**
 * Resolve a timeline clip to a valid AudioBufferSourceNode.start() range.
 * sourceDurationSec is measured in source-buffer seconds; playbackRate converts
 * it to timelineDurationSec. The range is clipped to the decoded buffer bounds.
 */
export function resolveAudioClipPlaybackRange(
  clip: Pick<AudioClip,'startTimeSec'|'durationSec'|'sourceOffsetSec'|'timeStretchRate'>,
  bufferDurationSec: number,
  startTimeSec: number,
): AudioClipPlaybackRange | null {
  if (!Number.isFinite(bufferDurationSec) || bufferDurationSec <= 0) return null;
  const rate = Number.isFinite(clip.timeStretchRate)
    ? Math.max(0.125, Math.min(8, clip.timeStretchRate))
    : 1;
  const clipDuration = Math.max(0, Number.isFinite(clip.durationSec) ? clip.durationSec : 0);
  const offsetIntoClip = Math.max(0, startTimeSec - clip.startTimeSec);
  const timelineDuration = Math.max(0, clipDuration - offsetIntoClip);
  const sourceOffset = Math.max(0, clip.sourceOffsetSec + offsetIntoClip * rate);
  const availableSourceDuration = Math.max(0, bufferDurationSec - sourceOffset);
  const sourceDuration = Math.min(timelineDuration * rate, availableSourceDuration);
  if (sourceDuration <= 0.0005) return null;

  return {
    whenOffsetSec: Math.max(0, clip.startTimeSec - startTimeSec),
    sourceOffsetSec: sourceOffset,
    sourceDurationSec: sourceDuration,
    timelineDurationSec: sourceDuration / rate,
  };
}
