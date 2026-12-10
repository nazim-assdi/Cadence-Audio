import type { AudioClip, DawProject, MidiClip } from '../types/daw';
import { computeFadeGain } from './timelineMath';

export interface RenderChunkRange {
  startFrame: number;
  endFrame: number;
}

export interface RenderGainPoint {
  timeSec: number;
  gain: number;
}

export function buildRenderChunkRanges(totalFrames: number, chunkFrames: number): RenderChunkRange[] {
  if (!Number.isSafeInteger(totalFrames) || totalFrames < 1) {
    throw new RangeError('Total render frames must be a positive safe integer.');
  }
  if (!Number.isSafeInteger(chunkFrames) || chunkFrames < 1) {
    throw new RangeError('Render chunk size must be a positive safe integer.');
  }
  const ranges: RenderChunkRange[] = [];
  for (let startFrame = 0; startFrame < totalFrames; startFrame += chunkFrames) {
    ranges.push({ startFrame, endFrame: Math.min(totalFrames, startFrame + chunkFrames) });
  }
  return ranges;
}

export function estimateRenderPreRollSec(project: DawProject): number {
  let preRollSec = 2.5;
  for (const track of project.tracks) {
    const spatial = track.fx.spatial;
    const reverbActive = track.sendReverb > 0 || (spatial.reverbEnabled && spatial.reverbMix > 0);
    if (reverbActive) {
      preRollSec = Math.max(preRollSec, Math.max(0, spatial.reverbDecaySec) * 2.5);
    }

    const delayAmount = track.sendDelay + (spatial.delayEnabled ? spatial.delayMix : 0);
    if (delayAmount > 0) {
      const division = ({ '1/4': 1, '1/8': 0.5, '1/8D': 0.75, '1/16': 0.25 } as const)[spatial.delaySyncDivision] ?? 0.5;
      const delaySec = Math.max(0.001, Math.min(1.95, (60 / Math.max(40, project.bpm)) * division));
      const feedback = Math.max(0, Math.min(0.85, spatial.delayFeedback));
      const repeatsToQuiet = feedback <= 0.001 ? 1 : Math.ceil(Math.log(0.001) / Math.log(feedback));
      preRollSec = Math.max(preRollSec, delaySec * Math.min(16, repeatsToQuiet));
    }
  }
  // Keeps each OfflineAudioContext bounded even for pathological delay feedback settings.
  return Math.max(2.5, Math.min(30, preRollSec));
}

function clipEnvelopeAt(clip: AudioClip, absoluteClipTimeSec: number): number {
  let gain = 1;
  if (clip.fadeInSec > 0.005 && absoluteClipTimeSec < clip.fadeInSec) {
    gain *= computeFadeGain(
      Math.max(0, absoluteClipTimeSec / clip.fadeInSec),
      clip.fadeInCurve,
      false,
    );
  }
  if (clip.fadeOutSec > 0.005 && absoluteClipTimeSec > clip.durationSec - clip.fadeOutSec) {
    const progress = (absoluteClipTimeSec - (clip.durationSec - clip.fadeOutSec)) / clip.fadeOutSec;
    gain *= computeFadeGain(Math.max(0, Math.min(1, progress)), clip.fadeOutCurve, true);
  }
  return gain;
}

function buildClipEnvelope(
  clip: AudioClip,
  intersectionStartSec: number,
  intersectionEndSec: number,
): RenderGainPoint[] {
  const points: RenderGainPoint[] = [{
    timeSec: 0,
    gain: clipEnvelopeAt(clip, intersectionStartSec - clip.startTimeSec),
  }];

  const addFadePoints = (fadeDurationSec: number, isFadeOut: boolean) => {
    if (fadeDurationSec <= 0.005) return;
    const fadeStart = isFadeOut ? clip.durationSec - fadeDurationSec : 0;
    const curve = isFadeOut ? clip.fadeOutCurve : clip.fadeInCurve;
    for (let step = 0; step <= 12; step += 1) {
      const progress = step / 12;
      const absoluteTime = clip.startTimeSec + fadeStart + fadeDurationSec * progress;
      if (absoluteTime <= intersectionStartSec + 1e-9 || absoluteTime > intersectionEndSec + 1e-9) continue;
      points.push({
        timeSec: absoluteTime - intersectionStartSec,
        gain: clipEnvelopeAt(clip, absoluteTime - clip.startTimeSec),
      });
    }
    // Include the end of the fade if the full fade lies inside this chunk.
    if (fadeStart + fadeDurationSec >= 0) {
      const fadeEnd = clip.startTimeSec + fadeStart + fadeDurationSec;
      if (fadeEnd > intersectionStartSec && fadeEnd <= intersectionEndSec) {
        points.push({
          timeSec: fadeEnd - intersectionStartSec,
          gain: clipEnvelopeAt(clip, fadeEnd - clip.startTimeSec),
        });
      }
    }
    void curve;
  };

  addFadePoints(clip.fadeInSec, false);
  addFadePoints(clip.fadeOutSec, true);
  points.sort((a, b) => a.timeSec - b.timeSec);
  const deduplicated: RenderGainPoint[] = [];
  for (const point of points) {
    const previous = deduplicated[deduplicated.length - 1];
    if (previous && Math.abs(previous.timeSec - point.timeSec) < 1e-8) {
      deduplicated[deduplicated.length - 1] = point;
    } else {
      deduplicated.push(point);
    }
  }
  return deduplicated;
}

function sliceMidiClip(midiClip: MidiClip, startBeat: number, endBeat: number): MidiClip | null {
  const midiClipEnd = midiClip.startBeat + midiClip.lengthBeats;
  const clipStart = Math.max(midiClip.startBeat, startBeat);
  const clipEnd = Math.min(midiClipEnd, endBeat);
  if (clipEnd <= clipStart) return null;

  const notes = midiClip.notes.flatMap((note) => {
    const noteStart = midiClip.startBeat + note.startBeat;
    const noteEnd = noteStart + note.durationBeats;
    const overlapStart = Math.max(noteStart, startBeat);
    const overlapEnd = Math.min(noteEnd, endBeat);
    if (overlapEnd <= overlapStart) return [];
    return [{
      ...note,
      startBeat: overlapStart - clipStart,
      durationBeats: overlapEnd - overlapStart,
    }];
  });

  return {
    ...midiClip,
    startBeat: clipStart - startBeat,
    lengthBeats: clipEnd - clipStart,
    notes,
    controllerEvents: midiClip.controllerEvents
      ?.filter((event) => {
        const absoluteBeat = midiClip.startBeat + event.startBeat;
        return absoluteBeat >= startBeat && absoluteBeat <= endBeat;
      })
      .map((event) => ({
        ...event,
        startBeat: midiClip.startBeat + event.startBeat - clipStart,
      })),
  };
}

export function sliceProjectToRenderRange(
  project: DawProject,
  rangeStartSec: number,
  rangeEndSec: number,
): DawProject {
  if (
    !Number.isFinite(rangeStartSec) ||
    !Number.isFinite(rangeEndSec) ||
    rangeStartSec < 0 ||
    rangeEndSec <= rangeStartSec
  ) {
    throw new RangeError('Render range must be finite, positive, and increasing.');
  }

  const beatAtStart = rangeStartSec * project.bpm / 60;
  const beatAtEnd = rangeEndSec * project.bpm / 60;
  return {
    ...project,
    loopEnabled: false,
    videoTrack: { ...project.videoTrack, videoUrl: null },
    tracks: project.tracks.map((track) => {
      const clips = track.clips.flatMap((clip) => {
        const clipEndSec = clip.startTimeSec + clip.durationSec;
        const intersectionStartSec = Math.max(clip.startTimeSec, rangeStartSec);
        const intersectionEndSec = Math.min(clipEndSec, rangeEndSec);
        if (intersectionEndSec <= intersectionStartSec) return [];

        const elapsedSec = intersectionStartSec - clip.startTimeSec;
        const sliced: AudioClip = {
          ...clip,
          startTimeSec: intersectionStartSec - rangeStartSec,
          durationSec: intersectionEndSec - intersectionStartSec,
          sourceOffsetSec: clip.sourceOffsetSec + elapsedSec * clip.timeStretchRate,
          fadeInSec: 0,
          fadeOutSec: 0,
          renderGainEnvelope: buildClipEnvelope(clip, intersectionStartSec, intersectionEndSec),
        };
        return [sliced];
      });

      const midiClips = (track.midiClips ?? [])
        .map((clip) => sliceMidiClip(clip, beatAtStart, beatAtEnd))
        .filter((clip): clip is MidiClip => Boolean(clip));

      return { ...track, clips, midiClips };
    }),
  };
}
