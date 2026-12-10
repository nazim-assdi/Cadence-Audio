import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AudioClip,
  DawProject,
  EditTool,
  GridSnap,
  MasterBusState,
  MeterSnapshot,
  NativePluginSlot,
  RecordedTake,
  RecordingConfig,
  Track,
  TrackFxState,
  VideoHitpoint,
  WorkspaceView,
} from './types/daw';
import { formatCountInBeatLabel } from './dsp/recordingUtils';
import { createDefaultTrackFx, createInitialProject, normalizeProjectFx } from './engine/defaultPresets';
import { audioEngine } from './engine/audioEngine';
import { separateStemsMidSide } from './dsp/midSide';
import { splitClipAtTime } from './engine/timelineMath';
import { buildNativePluginAutomationEvents, buildNativeMidiRenderPlan, compensatePluginLatency } from './dsp/nativePluginRack';
import { scanProjectCopyright } from './dsp/fingerprintScanner';
import { createProjectArchive, isDawProject, loadProjectArchive } from './dsp/projectArchive';
import { generateMidiToVocalGuide, generatePromptAudioBuffer } from './engine/generativeAudio';
import {
  computeClipPeakDb,
  computeNormalizeGainDb,
  reverseStereoData,
  synthesizeDrumStepBuffer,
  synthesizePolySynthBuffer,
  type DrumStepPattern,
  type SynthSequenceNote,
  type SynthWaveform,
} from './dsp/audioUtilities';
import { StudioMenuBar } from './components/StudioMenuBar';
import { TopBar } from './components/TopBar';
import { TransportBar } from './components/TransportBar';
import { TrackHeaderList } from './components/TrackHeaderList';
import { TimelineCanvas } from './components/TimelineCanvas';
import { VideoSyncLane } from './components/VideoSyncLane';
import { DspEffectsRack } from './components/DspEffectsRack';
import { MixerConsole } from './components/MixerConsole';
import { GenerativeStudio } from './components/GenerativeStudio';
import { PianoRollStudio } from './components/PianoRollStudio';
import { NativePluginHostPanel } from './components/NativePluginHostPanel';
import { extractVideoAudio, inspectVideoAudio, isVideoMediaFile, readStreamMediaBytes, type VideoAudioImportBridge, type VideoAudioStreamInfo } from './engine/videoAudioImport';
import { createStarterMidiClip, DEFAULT_MIDI_INSTRUMENT } from './dsp/midiEngine';
import { RecordStudioPanel } from './components/RecordStudioPanel';
import { StoreAndBlueprintView } from './components/StoreAndBlueprintView';
import { ExportModal } from './components/ExportModal';

const TRACK_COLORS = ['#F59E0B', '#38BDF8', '#34D399', '#FB7185', '#A78BFA', '#2DD4BF'];

interface ChunkedRenderDesktopBridge extends VideoAudioImportBridge {
  decodeMediaRange(
    mediaRef: string | Uint8Array,
    sourceOffsetSec: number,
    sourceDurationSec: number,
    sampleRate: number,
  ): Promise<Uint8Array>;
  beginWavExport(options: { sampleRate: number; bitDepth: 16 | 24 | 32; defaultName: string }): Promise<{
    canceled: boolean;
    sessionId?: string;
    filePath?: string;
  }>;
  writeWavExportChunk(sessionId: string, chunk: Uint8Array): Promise<{ bytesWritten: number; totalBytes: number }>;
  finishWavExport(sessionId: string): Promise<{ filePath: string; byteLength: number }>;
  cancelWavExport(sessionId: string): Promise<boolean>;
}

interface PendingVideoAudioSelection {
  file: File;
  startTimeSec: number;
  requestedTrackId: string;
  streams: VideoAudioStreamInfo[];
  selectedStreamIndexes: number[];
}

const EMPTY_METERS: MeterSnapshot = {
  masterPeakL: 0,
  masterPeakR: 0,
  masterTruePeakDb: -96,
  lufsMomentary: -70,
  lufsShortTerm: -70,
  lufsIntegrated: -70,
  phaseCorrelation: 1,
  trackPeaks: {},
  trackGainReductionDb: {},
};

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export default function App() {
  const [project, setProject] = useState<DawProject>(() => createInitialProject());
  const [sources, setSources] = useState<Record<string, AudioBuffer>>(() =>
    audioEngine.initializeDemoBuffersOffline()
  );
  const [activeView, setActiveView] = useState<WorkspaceView>('arrange');
  const [isPlaying, setIsPlaying] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [gridSnap, setGridSnap] = useState<GridSnap>('beat');
  const [zoomPxPerSec, setZoomPxPerSec] = useState(64);
  const [activeTool, setActiveTool] = useState<EditTool>('select');
  const [selectedTrackId, setSelectedTrackId] = useState<string>('trk-vocal');
  const [selectedClipId, setSelectedClipId] = useState<string | null>('clip-vocal-1');
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [meters, setMeters] = useState<MeterSnapshot>(EMPTY_METERS);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [videoAudioSelection, setVideoAudioSelection] = useState<PendingVideoAudioSelection | null>(null);
  const [isVideoAudioImporting, setIsVideoAudioImporting] = useState(false);
  const [historyPast, setHistoryPast] = useState<DawProject[]>([]);
  const [historyFuture, setHistoryFuture] = useState<DawProject[]>([]);
  const [recordingConfig, setRecordingConfig] = useState<RecordingConfig>({
    inputMode: 'microphone',
    deviceId: '',
    channelMode: 'stereo',
    inputGainDb: 0,
    hpfHz: 80,
    monitorEnabled: false,
    countInBars: 0,
    punchEnabled: false,
    punchInSec: 0,
    punchOutSec: 8,
    latencyCompMs: 12,
  });
  const [recordedTakes, setRecordedTakes] = useState<RecordedTake[]>([]);
  const [countInLabel, setCountInLabel] = useState<string | null>(null);
  const [isInputMonitoring, setIsInputMonitoring] = useState(false);

  const projectRef = useRef(project);
  projectRef.current = project;
  const recordingConfigRef = useRef(recordingConfig);
  recordingConfigRef.current = recordingConfig;
  const isInputMonitoringRef = useRef(isInputMonitoring);
  isInputMonitoringRef.current = isInputMonitoring;
  const countInTimerRef = useRef<number | null>(null);
  const punchStoppingRef = useRef(false);
  const loopRestartingRef = useRef(false);
  const lastHistoryCommitRef = useRef<number>(0);

  const commitProject = useCallback(
    (updater: (prev: DawProject) => DawProject, coalesceMs = 0) => {
      const now = performance.now();
      const shouldPush = coalesceMs === 0 || now - lastHistoryCommitRef.current > coalesceMs;
      lastHistoryCommitRef.current = now;
      setProject((prev) => {
        const next = updater(prev);
        if (next === prev) return prev;
        if (shouldPush) {
          setHistoryPast((past) => [...past.slice(-39), prev]);
          setHistoryFuture([]);
        }
        return next;
      });
    },
    []
  );

  // Keep live audio graph synced whenever mixer/FX parameters change
  useEffect(() => {
    audioEngine.syncParameters(project);
  }, [project]);

  // 60fps Transport Playhead & Metering Loop
  useEffect(() => {
    if (!isPlaying && !isRecording) {
      setMeters(EMPTY_METERS);
      return;
    }

    let rafId = 0;
    const tick = () => {
      const current = audioEngine.getCurrentTimeSec();
      const proj = projectRef.current;

      if (isRecording && recordingConfigRef.current.punchEnabled && current >= recordingConfigRef.current.punchOutSec && !punchStoppingRef.current) {
        punchStoppingRef.current = true;
        void handleToggleRecord();
      } else if (isPlaying && proj.loopEnabled && current >= proj.loopEndSec && !isRecording) {
        if(!loopRestartingRef.current){
          loopRestartingRef.current=true;
          setPlayheadSec(proj.loopStartSec);
          void audioEngine.play(proj,proj.loopStartSec)
            .catch(()=>{
              audioEngine.stop();
              setIsPlaying(false);
            })
            .finally(()=>{loopRestartingRef.current=false;});
        }
      } else {
        setPlayheadSec(current);
      }

      setMeters(audioEngine.sampleMeters(proj));
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, isRecording]);

  const showNotice = useCallback((msg: string) => {
    setNoticeMessage(msg);
    setTimeout(() => {
      setNoticeMessage((prev) => (prev === msg ? null : prev));
    }, 4000);
  }, []);

  const handleUndo = useCallback(() => {
    setHistoryPast((past) => {
      if (past.length === 0) return past;
      const previous = past[past.length - 1];
      setHistoryFuture((future) => [projectRef.current, ...future.slice(0, 39)]);
      setProject(previous);
      audioEngine.syncParameters(previous);
      showNotice('Undid last studio edit.');
      return past.slice(0, -1);
    });
  }, [showNotice]);

  const handleRedo = useCallback(() => {
    setHistoryFuture((future) => {
      if (future.length === 0) return future;
      const next = future[0];
      setHistoryPast((past) => [...past.slice(-39), projectRef.current]);
      setProject(next);
      audioEngine.syncParameters(next);
      showNotice('Redid studio edit.');
      return future.slice(1);
    });
  }, [showNotice]);

  const handleTogglePlay = useCallback(async () => {
    if (isPlaying) {
      const pauseAt = audioEngine.getCurrentTimeSec();
      audioEngine.stop();
      setIsPlaying(false);
      setPlayheadSec(pauseAt);
    } else {
      const started=await audioEngine.play(projectRef.current,playheadSec);
      if(!started)return;
      setSources({...audioEngine.getAllSources()});
      setIsPlaying(true);
    }
  }, [isPlaying, playheadSec]);

  const handleStop = () => {
    audioEngine.stop();
    loopRestartingRef.current=false;
    setIsPlaying(false);
    if (isRecording) {
      void handleToggleRecord();
    }
    setPlayheadSec(0);
  };

  const handleRewind = () => {
    const wasPlaying = isPlaying;
    audioEngine.stop();
    loopRestartingRef.current=false;
    setPlayheadSec(0);
    if (wasPlaying) {
      void audioEngine.play(project, 0);
    }
  };

  const handleSeekPlayhead = (nextTimeSec: number) => {
    setPlayheadSec(nextTimeSec);
    if (isPlaying) {
      void audioEngine.play(project, nextTimeSec);
    }
  };

  const beginRecordingCapture = async (startAtSec: number) => {
    const cfg = recordingConfigRef.current;
    const proj = projectRef.current;
    punchStoppingRef.current = false;
    try {
      if (!isPlaying) {
        const started=await audioEngine.play(proj,startAtSec);
        if(!started)return;
        setIsPlaying(true);
      }
      await audioEngine.startMicrophoneRecording(proj, startAtSec, cfg);
      setIsRecording(true);
    } catch {
      showNotice(
        'Microphone access unavailable or denied. Switch Input Source to "Internal Studio Bus" in Record Studio to capture live DAW audio.'
      );
    }
  };

  const handleToggleRecord = async () => {
    if (countInTimerRef.current !== null) {
      window.clearInterval(countInTimerRef.current);
      countInTimerRef.current = null;
      setCountInLabel(null);
      return;
    }

    if (isRecording) {
      const cfg = recordingConfigRef.current;
      const keepMonitor = isInputMonitoringRef.current;
      const rec = audioEngine.stopMicrophoneRecording(cfg, keepMonitor);
      setIsRecording(false);
      punchStoppingRef.current = false;
      if (rec) {
        const srcId = `src-rec-${Date.now()}`;
        audioEngine.registerSourceBuffer(srcId, rec.buffer);
        setSources({ ...audioEngine.getAllSources() });

        const targetTrack =
          projectRef.current.tracks.find((t) => t.recordArm) ??
          projectRef.current.tracks.find((t) => t.id === selectedTrackId) ??
          projectRef.current.tracks[0];

        if (targetTrack) {
          const prefix = cfg.inputMode === 'internal-bus' ? 'Bus_Take' : 'Mic_Take';
          const clipName = `${prefix}_${new Date().toLocaleTimeString([], { hour12: false })}.wav`;
          const clipId = `clip-rec-${Date.now()}`;
          const newClip: AudioClip = {
            id: clipId,
            sourceId: srcId,
            name: clipName,
            startTimeSec: rec.startTimeSec,
            durationSec: Math.max(0.25, rec.durationSec),
            sourceOffsetSec: 0,
            fadeInSec: 0.015,
            fadeOutSec: 0.04,
            fadeInCurve: 'linear',
            fadeOutCurve: 'linear',
            gainDb: 0,
            timeStretchRate: 1.0,
            pitchShiftSemitones: 0,
            color: targetTrack.color,
            origin: 'recording',
          };
          commitProject((prev) => ({
            ...prev,
            tracks: prev.tracks.map((t) =>
              t.id === targetTrack.id ? { ...t, clips: [...t.clips, newClip] } : t
            ),
          }));
          setSelectedClipId(newClip.id);
          setRecordedTakes((prev) => [
            {
              id: `take-${Date.now()}`,
              sourceId: srcId,
              clipId,
              trackId: targetTrack.id,
              trackName: targetTrack.name,
              name: clipName,
              startTimeSec: rec.startTimeSec,
              durationSec: Math.max(0.25, rec.durationSec),
              peakDbfs: rec.peakDbfs,
              inputMode: cfg.inputMode,
              createdAt: new Date().toLocaleTimeString([], { hour12: false }),
            },
            ...prev,
          ]);
          showNotice(
            `Recorded ${rec.durationSec.toFixed(2)}s take onto "${targetTrack.name}" (Peak ${rec.peakDbfs <= -90 ? '-∞' : `${rec.peakDbfs.toFixed(1)} dBFS`}).`
          );
        }
      }
      return;
    }

    const cfg = recordingConfigRef.current;
    const startSec = cfg.punchEnabled ? cfg.punchInSec : playheadSec;
    if (cfg.punchEnabled) {
      setPlayheadSec(startSec);
    }

    if (cfg.countInBars > 0) {
      const beatsPerBar = projectRef.current.timeSignatureNum || 4;
      let remaining = cfg.countInBars * beatsPerBar;
      const beatMs = (60 / Math.max(40, projectRef.current.bpm)) * 1000;
      audioEngine.ensureInitialized(projectRef.current);
      setCountInLabel(formatCountInBeatLabel(remaining, beatsPerBar));
      void audioEngine.previewMetronomeClick(true, projectRef.current.metronomeVolume ?? 0.45);

      countInTimerRef.current = window.setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          if (countInTimerRef.current !== null) {
            window.clearInterval(countInTimerRef.current);
            countInTimerRef.current = null;
          }
          setCountInLabel(null);
          void beginRecordingCapture(startSec);
        } else {
          setCountInLabel(formatCountInBeatLabel(remaining, beatsPerBar));
          const isDownbeat = remaining % beatsPerBar === 0;
          void audioEngine.previewMetronomeClick(
            isDownbeat,
            projectRef.current.metronomeVolume ?? 0.45
          );
        }
      }, beatMs);
      return;
    }

    await beginRecordingCapture(startSec);
  };

  const updateTrack = useCallback(
    (trackId: string, patch: Partial<Track>) => {
      commitProject(
        (prev) => ({
          ...prev,
          tracks: prev.tracks.map((t) => (t.id === trackId ? { ...t, ...patch } : t)),
        }),
        400
      );
    },
    [commitProject]
  );

  const updateTrackFx = useCallback(
    (trackId: string, updater: (fx: TrackFxState) => TrackFxState) => {
      commitProject(
        (prev) => ({
          ...prev,
          tracks: prev.tracks.map((t) =>
            t.id === trackId ? { ...t, fx: updater(t.fx) } : t
          ),
        }),
        400
      );
    },
    [commitProject]
  );

  const handleUpdateClip = useCallback(
    (trackId: string, clipId: string, patch: Partial<AudioClip>) => {
      commitProject(
        (prev) => ({
          ...prev,
          tracks: prev.tracks.map((t) =>
            t.id === trackId
              ? {
                  ...t,
                  clips: t.clips.map((c) => (c.id === clipId ? { ...c, ...patch } : c)),
                }
              : t
          ),
        }),
        400
      );
    },
    [commitProject]
  );

  const handleMoveClipToTrack = useCallback(
    (sourceTrackId: string, targetTrackId: string, clipId: string, startTimeSec: number) => {
      if (sourceTrackId === targetTrackId) return;
      const current = projectRef.current;
      const sourceTrack = current.tracks.find((track) => track.id === sourceTrackId);
      const targetTrack = current.tracks.find((track) => track.id === targetTrackId);
      const clip = sourceTrack?.clips.find((item) => item.id === clipId);
      if (!sourceTrack || !targetTrack || !clip) return;

      commitProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((track) => {
          if (track.id === sourceTrackId) {
            return { ...track, clips: track.clips.filter((item) => item.id !== clipId) };
          }
          if (track.id === targetTrackId) {
            return { ...track, clips: [...track.clips, { ...clip, startTimeSec }] };
          }
          return track;
        }),
      }), 0);
      setSelectedTrackId(targetTrackId);
      showNotice(`Moved "${clip.name}" to "${targetTrack.name}".`);
    },
    [commitProject, showNotice]
  );

  const handleSplitClip = useCallback(
    (trackId: string, clipId: string, splitTimeSec: number) => {
      commitProject((prev) => {
        let nextSelectedId = selectedClipId;
        const nextTracks = prev.tracks.map((t) => {
          if (t.id !== trackId) return t;
          const target = t.clips.find((c) => c.id === clipId);
          if (!target) return t;
          const split = splitClipAtTime(
            target,
            splitTimeSec,
            () => `clip-${Date.now()}-${Math.floor(Math.random() * 1000)}`
          );
          if (!split) return t;
          nextSelectedId = split[1].id;
          return {
            ...t,
            clips: t.clips.flatMap((c) => (c.id === clipId ? split : [c])),
          };
        });
        setSelectedClipId(nextSelectedId);
        return { ...prev, tracks: nextTracks };
      });
    },
    [commitProject, selectedClipId]
  );

  const handleDeleteClip = useCallback(
    (trackId: string, clipId: string) => {
      commitProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) =>
          t.id === trackId
            ? { ...t, clips: t.clips.filter((c) => c.id !== clipId) }
            : t
        ),
      }));
      setSelectedClipId(null);
    },
    [commitProject]
  );

  const handleDuplicateClip = useCallback(
    (trackId: string, clipId: string) => {
      commitProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) => {
          if (t.id !== trackId) return t;
          const src = t.clips.find((c) => c.id === clipId);
          if (!src) return t;
          const copy: AudioClip = {
            ...src,
            id: `clip-${Date.now()}`,
            startTimeSec: src.startTimeSec + src.durationSec,
          };
          return { ...t, clips: [...t.clips, copy] };
        }),
      }));
    },
    [commitProject]
  );

  const handleNormalizeClip = useCallback(
    (trackId: string, clipId: string) => {
      const track = projectRef.current.tracks.find((t) => t.id === trackId);
      const clip = track?.clips.find((c) => c.id === clipId);
      if (!clip) return;
      const buf = audioEngine.getSourceBuffer(clip.sourceId);
      if (!buf) {
        showNotice('Clip audio buffer unavailable for peak normalization.');
        return;
      }
      const sr = buf.sampleRate;
      const startSample = Math.floor(clip.sourceOffsetSec * sr);
      const lenSamples = Math.floor(clip.durationSec * sr);
      const ch0 = buf.getChannelData(0);
      const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : ch0;
      const peakDb = computeClipPeakDb(ch0, ch1, startSample, lenSamples);
      const normDb = computeNormalizeGainDb(peakDb, -0.5);

      commitProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) =>
          t.id === trackId
            ? {
                ...t,
                clips: t.clips.map((c) =>
                  c.id === clipId ? { ...c, gainDb: normDb } : c
                ),
              }
            : t
        ),
      }));
      showNotice(
        `Normalized "${clip.name}" peak (${peakDb.toFixed(1)} dBFS -> -0.5 dBFS, clip gain ${normDb > 0 ? '+' : ''}${normDb.toFixed(1)} dB).`
      );
    },
    [commitProject, showNotice]
  );

  const handleReverseClip = useCallback(
    (trackId: string, clipId: string) => {
      const track = projectRef.current.tracks.find((t) => t.id === trackId);
      const clip = track?.clips.find((c) => c.id === clipId);
      if (!clip) return;
      const srcBuf = audioEngine.getSourceBuffer(clip.sourceId);
      if (!srcBuf) return;

      const ctx = audioEngine.ensureInitialized(projectRef.current);
      const ch0 = srcBuf.getChannelData(0);
      const ch1 = srcBuf.numberOfChannels > 1 ? srcBuf.getChannelData(1) : ch0;
      const rev = reverseStereoData(ch0, ch1);

      const newBuf = ctx.createBuffer(2, srcBuf.length, srcBuf.sampleRate);
      newBuf.getChannelData(0).set(rev.left);
      newBuf.getChannelData(1).set(rev.right);

      const newSourceId = `src-rev-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      audioEngine.registerSourceBuffer(newSourceId, newBuf);
      setSources({ ...audioEngine.getAllSources() });

      const nextReversed = !clip.reversed;
      commitProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) =>
          t.id === trackId
            ? {
                ...t,
                clips: t.clips.map((c) =>
                  c.id === clipId
                    ? { ...c, sourceId: newSourceId, reversed: nextReversed }
                    : c
                ),
              }
            : t
        ),
      }));
      showNotice(
        `${nextReversed ? 'Reversed' : 'Restored forward'} playback for "${clip.name}".`
      );
    },
    [commitProject, showNotice]
  );

  const handleAddAutomationPoint = useCallback(
    (trackId: string, timeSec: number, value01: number) => {
      commitProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) => {
          if (t.id !== trackId) return t;
          const param = t.activeAutomationParam;
          const existing = t.automation[param] ?? [];
          const next = [
            ...existing.filter((p) => Math.abs(p.timeSec - timeSec) > 0.15),
            { id: `ak-${Date.now()}`, timeSec, value: Number(value01.toFixed(2)) },
          ];
          return {
            ...t,
            automation: { ...t.automation, [param]: next },
          };
        }),
      }));
    },
    [commitProject]
  );

  const handleAddTrack = () => {
    const idx = project.tracks.length;
    const color = TRACK_COLORS[idx % TRACK_COLORS.length];
    const newTrack: Track = {
      id: `trk-${Date.now()}`,
      name: `Audio Track ${idx + 1}`,
      role: 'audio',
      color,
      volumeDb: 0,
      pan: 0,
      inputGainDb: 0,
      mute: false,
      solo: false,
      phaseInvert: false,
      recordArm: false,
      sendReverb: 0.1,
      sendDelay: 0,
      sendPreFader: false,
      fx: createDefaultTrackFx('audio'),
      showAutomation: false,
      activeAutomationParam: 'volume',
      automation: {
        volume: [{ id: `ak-${Date.now()}`, timeSec: 0, value: 0.8 }],
        pan: [{ id: `akp-${Date.now()}`, timeSec: 0, value: 0.5 }],
        reverbMix: [{ id: `akr-${Date.now()}`, timeSec: 0, value: 0.1 }],
        eqPresence: [{ id: `ake-${Date.now()}`, timeSec: 0, value: 0.5 }],
      },
      clips: [],
    };
    setProject((prev) => ({ ...prev, tracks: [...prev.tracks, newTrack] }));
    setSelectedTrackId(newTrack.id);
  };

  const handleAddMidiTrack = () => {
    const stamp=Date.now();
    const base=projectRef.current.tracks.find(t=>t.role==='keys')??projectRef.current.tracks[0];
    if(!base)return;
    const id='trk-midi-'+stamp;
    const midiTrack:Track={
      ...base,id,name:'MIDI Instrument '+(projectRef.current.tracks.filter(t=>t.instrument||t.midiClips).length+1),
      role:'keys',color:'#D09A64',volumeDb:-8,pan:0,mute:false,solo:false,recordArm:false,
      clips:[],midiClips:[createStarterMidiClip('midi-'+stamp,0)],instrument:{...DEFAULT_MIDI_INSTRUMENT},
      fx:createDefaultTrackFx('keys'),showAutomation:false,activeAutomationParam:'volume',
      automation:{
        volume:[{id:'mv-'+stamp,timeSec:0,value:.8}],
        pan:[{id:'mp-'+stamp,timeSec:0,value:.5}],
        reverbMix:[{id:'mr-'+stamp,timeSec:0,value:.18}],
        eqPresence:[{id:'me-'+stamp,timeSec:0,value:.5}],
      },
    };
    commitProject(prev=>({...prev,tracks:[...prev.tracks,midiTrack]}));
    setSelectedTrackId(id);setActiveView('midi');showNotice('Created a native MIDI instrument track with an editable four-bar pattern.');
  };
  const handleUpdateMidiClips=(trackId:string,midiClips:import('./types/daw').MidiClip[])=>{
    commitProject(prev=>({...prev,tracks:prev.tracks.map(t=>t.id===trackId?{...t,midiClips}:t)}),120);
  };
  const handleUpdateMidiInstrument=(trackId:string,instrument:import('./types/daw').MidiInstrumentState)=>{
    commitProject(prev=>({...prev,tracks:prev.tracks.map(t=>t.id===trackId?{...t,instrument}:t)}),250);
  };

  const handleImportMidiSample = async (trackId:string,file:File,rootNote:number,lowVelocity:number,highVelocity:number,roundRobinGroup?:string,roundRobinOrder=1):Promise<void> => {
    const buffer=await audioEngine.decodeAudioFile(file,projectRef.current);
    const sourceId='src-midi-sample-'+Date.now();
    audioEngine.registerSourceBuffer(sourceId,buffer);
    setSources({...audioEngine.getAllSources()});
    commitProject(prev=>({...prev,tracks:prev.tracks.map(track=>track.id===trackId?{
      ...track,
      instrument:{
        ...(track.instrument??DEFAULT_MIDI_INSTRUMENT),
        sampleZones:(()=>{
          const incoming={id:'zone-'+Date.now(),name:file.name,sourceId,rootNote,lowNote:0,highNote:127,lowVelocity,highVelocity,roundRobinGroup:roundRobinGroup?.trim()||undefined,roundRobinOrder:Math.max(1,roundRobinOrder),loop:false};
          const all=[...(track.instrument?.sampleZones??[]),incoming];
          const roots=[...new Set(all.map(zone=>zone.rootNote))].sort((a,b)=>a-b);
          return all.map(zone=>{
            const index=roots.indexOf(zone.rootNote);
            return {...zone,lowNote:index===0?0:Math.floor((roots[index-1]+zone.rootNote)/2)+1,
              highNote:index===roots.length-1?127:Math.floor((zone.rootNote+roots[index+1])/2)};
          });
        })(),
        sampleLoop:false,
        outputLevel:Math.min(.7,track.instrument?.outputLevel??.7),
      },
    }:track)}));
  };

  const handleRenderThroughNativePlugin = async (file:File,rack:NativePluginSlot[]):Promise<void> => {
    const bridge=window.cadenceDesktop;
    if(!bridge?.nativePluginRequest)throw new Error('Native plugin bridge is unavailable. Use the packaged desktop app.');
    const enabledRack=rack.filter(slot=>slot.enabled);
    if(!enabledRack.length)throw new Error('Enable at least one native plug-in in the selected track rack.');

    const currentProject=projectRef.current;
    const decoded=await audioEngine.decodeAudioFile(file,currentProject);
    const nativeRate=48000;
    const resampleFrames=Math.max(1,Math.ceil(decoded.duration*nativeRate));
    const resampler=new OfflineAudioContext(2,resampleFrames,nativeRate);
    const resampleSource=resampler.createBufferSource();
    resampleSource.buffer=decoded;
    resampleSource.connect(resampler.destination);
    resampleSource.start(0);
    let working=await resampler.startRendering();
    let updatedRack=[...rack];

    const runNativeSlot=async(slot:NativePluginSlot):Promise<AudioBuffer>=>{
      const command=slot.format==='VST3'?'process-vst3':'process-au';
      const openCommand=slot.format==='VST3'?'open-vst3':'open-au';
      const closeCommand=slot.format==='VST3'?'close-vst3':'close-au';
      const opened=await bridge.nativePluginRequest({
        command:openCommand,
        ...(slot.format==='VST3'
          ?{path:slot.path,classId:slot.classId,instanceId:slot.id}
          :{type:slot.componentType,subtype:slot.subtype,manufacturer:slot.manufacturer}),
      });
      try{
        if(slot.format==='VST3'&&(slot.componentState||slot.controllerState)){
          await bridge.nativePluginRequest({command:'set-state-vst3',instanceId:slot.id,
            componentState:slot.componentState??'',controllerState:slot.controllerState??''});
        }else if(slot.format==='AU'&&slot.componentState){
          await bridge.nativePluginRequest({command:'set-au-state',state:slot.componentState});
        }
        for(const [id,value] of Object.entries(slot.parameters??{})){
          await bridge.nativePluginRequest({
            command:slot.format==='VST3'?'set-vst3-parameter':'set-au-parameter',
            ...(slot.format==='VST3'?{instanceId:slot.id}:{}),id:Number(id),value,
          });
        }

        const inputL=working.getChannelData(0);
        const inputR=working.numberOfChannels>1?working.getChannelData(1):inputL;
        const outputL=new Float32Array(working.length);
        const outputR=new Float32Array(working.length);
        const automation=buildNativePluginAutomationEvents(
          slot.automation??{},playheadSec,working.duration,nativeRate
        );
        const blockSize=48000;
        for(let offset=0;offset<working.length;offset+=blockSize){
          const end=Math.min(working.length,offset+blockSize);
          const blockAutomation=automation
            .filter(point=>point.sampleOffset>=offset&&point.sampleOffset<end)
            .map(point=>({...point,sampleOffset:point.sampleOffset-offset}));
          const response=await bridge.nativePluginRequest({
            command,...(slot.format==='VST3'?{instanceId:slot.id}:{}),
            left:Array.from(inputL.subarray(offset,end)),
            right:Array.from(inputR.subarray(offset,end)),
            samplePosition:offset,
            automation:blockAutomation,
          });
          if(!response||!Array.isArray(response.left)||!Array.isArray(response.right)||
            response.left.length!==end-offset||response.right.length!==end-offset){
            throw new Error(slot.name+' returned an invalid native audio block.');
          }
          outputL.set(response.left,offset);
          outputR.set(response.right,offset);
        }

        const latency=Math.max(0,Math.min(nativeRate*2,Number(opened?.latencySamples??slot.latencySamples??0)));
        const rawTail=Number(opened?.tailSamples??slot.tailSamples??0);
        const tailFrames=Number.isFinite(rawTail)&&rawTail>0&&rawTail<nativeRate*20?Math.floor(rawTail):0;
        const drainFrames=latency+tailFrames;
        const combinedL=new Float32Array(working.length+drainFrames);
        const combinedR=new Float32Array(working.length+drainFrames);
        combinedL.set(outputL);combinedR.set(outputR);
        for(let offset=0;offset<drainFrames;offset+=blockSize){
          const count=Math.min(blockSize,drainFrames-offset);
          const zeros=new Array<number>(count).fill(0);
          const response=await bridge.nativePluginRequest({
            command,...(slot.format==='VST3'?{instanceId:slot.id}:{}),
            left:zeros,right:zeros,samplePosition:working.length+offset,
          });
          if(!response||!Array.isArray(response.left)||!Array.isArray(response.right)||
            response.left.length!==count||response.right.length!==count){
            throw new Error(slot.name+' returned an invalid latency/tail flush block.');
          }
          combinedL.set(response.left,working.length+offset);
          combinedR.set(response.right,working.length+offset);
        }

        const aligned=compensatePluginLatency(combinedL,combinedR,latency);
        const alignedLength=aligned.left.length;
        const context=audioEngine.ensureInitialized(currentProject);
        const rendered=context.createBuffer(2,alignedLength,nativeRate);
        rendered.getChannelData(0).set(aligned.left);
        rendered.getChannelData(1).set(aligned.right);

        let nextSlot=slot;
        if(slot.format==='VST3'){
          const state=await bridge.nativePluginRequest({command:'get-state-vst3',instanceId:slot.id});
          nextSlot={...slot,componentState:state.componentState,controllerState:state.controllerState,
            latencySamples:latency,tailSamples:tailFrames};
        }else{
          nextSlot={...slot,latencySamples:latency,tailSamples:tailFrames};
        }
        updatedRack=updatedRack.map(item=>item.id===slot.id?nextSlot:item);
        return rendered;
      }finally{
        try{await bridge.nativePluginRequest({command:closeCommand,...(slot.format==='VST3'?{instanceId:slot.id}:{})});}catch{}
      }
    };

    for(const slot of enabledRack){
      working=await runNativeSlot(slot);
    }

    const sourceId='src-native-rack-'+Date.now();
    audioEngine.registerSourceBuffer(sourceId,working);
    setSources({...audioEngine.getAllSources()});
    const target=currentProject.tracks.find(item=>item.id===selectedTrackId)||currentProject.tracks[0];
    if(!target)throw new Error('Create or select an audio track before processing.');
    const clip:AudioClip={
      id:'clip-native-rack-'+Date.now(),sourceId,
      name:file.name.replace(/\.[^.]+$/,'')+' - Native Rack',
      startTimeSec:playheadSec,durationSec:working.duration,sourceOffsetSec:0,
      fadeInSec:0.01,fadeOutSec:0.03,fadeInCurve:'linear',fadeOutCurve:'linear',
      gainDb:0,timeStretchRate:1,pitchShiftSemitones:0,color:target.color,origin:'stem-dsp',
    };
    commitProject(prev=>({...prev,tracks:prev.tracks.map(item=>item.id===target.id
      ?{...item,nativePluginRack:updatedRack,clips:[...item.clips,clip]}:item)}));
    setSelectedClipId(clip.id);
    showNotice('Rendered '+file.name+' through '+enabledRack.length+' native insert(s), latency-aligned and added to '+target.name+'.');
  };
 
  const handleRenderMidiInstrument = async (slot:NativePluginSlot):Promise<void> => {
    const bridge=window.cadenceDesktop;
    if(!bridge?.nativePluginRequest)throw new Error('Native plugin bridge is unavailable. Use the packaged desktop app.');
    if(slot.format!=='VST3')throw new Error('MIDI instrument rendering currently requires a VST3 instrument.');
    const currentProject=projectRef.current;
    const target=currentProject.tracks.find(track=>track.id===selectedTrackId);
    if(!target)throw new Error('Select the MIDI instrument track first.');
    const midiClips=target.midiClips??[];
    if(!midiClips.some(clip=>clip.notes.length))throw new Error('This MIDI track has no notes to render.');

    const nativeRate=48000;
    const renderPlan=buildNativeMidiRenderPlan(target.midiClips??[],currentProject.bpm,nativeRate,.25);
    const events=renderPlan.events;
    const frames=renderPlan.frames;
    if(!events.length||!frames)throw new Error('No valid MIDI note events were found.');
    if(frames>nativeRate*60*15)throw new Error('This MIDI arrangement exceeds the 15-minute native instrument render limit.');
    const automation=buildNativePluginAutomationEvents(slot.automation??{},0,frames/nativeRate,nativeRate);
    const bridgeSlotId=slot.id;
    let opened=false;
    try{
      const openedInfo=await bridge.nativePluginRequest({
        command:'open-vst3',instanceId:bridgeSlotId,path:slot.path,classId:slot.classId,
      });
      opened=true;
      if(!openedInfo?.instrument)throw new Error('The selected VST3 module is an audio effect, not a MIDI instrument. Scan and choose an instrument/synth plug-in.');
      if(slot.componentState||slot.controllerState){
        await bridge.nativePluginRequest({command:'set-state-vst3',instanceId:bridgeSlotId,
          componentState:slot.componentState??'',controllerState:slot.controllerState??''});
      }
      for(const [id,value] of Object.entries(slot.parameters??{})){
        await bridge.nativePluginRequest({command:'set-vst3-parameter',instanceId:bridgeSlotId,id:Number(id),value});
      }

      const left=new Float32Array(frames),right=new Float32Array(frames);
      const blockSize=48000;
      for(let offset=0;offset<frames;offset+=blockSize){
        const end=Math.min(frames,offset+blockSize);
        const blockEvents=events
          .filter(event=>event.sampleOffset>=offset&&event.sampleOffset<end)
          .map(event=>({...event,sampleOffset:event.sampleOffset-offset}));
        const blockAutomation=automation
          .filter(point=>point.sampleOffset>=offset&&point.sampleOffset<end)
          .map(point=>({...point,sampleOffset:point.sampleOffset-offset}));
        const count=end-offset;
        const response=await bridge.nativePluginRequest({
          command:'render-midi-vst3',instanceId:bridgeSlotId,frames:count,bpm:currentProject.bpm,
          events:blockEvents,automation:blockAutomation,
        });
        if(!response||!Array.isArray(response.left)||!Array.isArray(response.right)||
          response.left.length!==count||response.right.length!==count){
          throw new Error(slot.name+' returned an invalid MIDI instrument audio block.');
        }
        left.set(response.left,offset);right.set(response.right,offset);
      }

      const latency=Math.max(0,Math.min(nativeRate*2,Number(openedInfo.latencySamples??slot.latencySamples??0)));
      const rawTail=Number(openedInfo.tailSamples??slot.tailSamples??0);
      const tailFrames=Number.isFinite(rawTail)&&rawTail>0&&rawTail<nativeRate*20?Math.floor(rawTail):0;
      const drainFrames=latency+tailFrames;
      const flushedLeft=new Float32Array(frames+drainFrames);
      const flushedRight=new Float32Array(frames+drainFrames);
      flushedLeft.set(left);flushedRight.set(right);
      for(let offset=0;offset<drainFrames;offset+=blockSize){
        const count=Math.min(blockSize,drainFrames-offset);
        const response=await bridge.nativePluginRequest({
          command:'render-midi-vst3',instanceId:bridgeSlotId,frames:count,bpm:currentProject.bpm,events:[],automation:[],
        });
        if(!response||!Array.isArray(response.left)||!Array.isArray(response.right)||
          response.left.length!==count||response.right.length!==count){
          throw new Error(slot.name+' returned an invalid instrument tail block.');
        }
        flushedLeft.set(response.left,frames+offset);flushedRight.set(response.right,frames+offset);
      }
      const aligned=compensatePluginLatency(flushedLeft,flushedRight,latency);
      const audioContext=audioEngine.ensureInitialized(currentProject);
      const rendered=audioContext.createBuffer(2,aligned.left.length,nativeRate);
      rendered.getChannelData(0).set(aligned.left);rendered.getChannelData(1).set(aligned.right);
      const sourceId='src-native-instrument-'+Date.now();
      audioEngine.registerSourceBuffer(sourceId,rendered);
      setSources({...audioEngine.getAllSources()});
      const clip:AudioClip={
        id:'clip-native-instrument-'+Date.now(),sourceId,
        name:slot.name+' - MIDI Render',startTimeSec:0,durationSec:rendered.duration,sourceOffsetSec:0,
        fadeInSec:0,fadeOutSec:0,fadeInCurve:'linear',fadeOutCurve:'linear',
        gainDb:0,timeStretchRate:1,pitchShiftSemitones:0,color:target.color,origin:'stem-dsp',
      };
      let savedState:{componentState?:string;controllerState?:string}={};
      try{savedState=await bridge.nativePluginRequest({command:'get-state-vst3',instanceId:bridgeSlotId});}catch{}
      commitProject(prev=>({...prev,tracks:prev.tracks.map(track=>track.id===target.id?{
        ...track,
        nativeInstrument:{...slot,...savedState,latencySamples:latency,tailSamples:tailFrames},
        clips:[...track.clips,clip],
      }:track)}));
      setSelectedClipId(clip.id);
      showNotice('Rendered '+events.length+' MIDI note events through '+slot.name+' and added the audio clip to '+target.name+'.');
    }finally{
      if(opened){try{await bridge.nativePluginRequest({command:'close-vst3',instanceId:bridgeSlotId});}catch{}}
    }
  };


  const appendImportedAudioBuffer = (
    file: File,
    buffer: AudioBuffer,
    startTimeSec: number,
    requestedTrackId: string,
    clipName = file.name,
  ) => {
    const currentProject=projectRef.current;
    const targetTrack=currentProject.tracks.find(track=>track.id===requestedTrackId)??currentProject.tracks[0];
    if(!targetTrack)throw new Error('Add an audio track before importing media.');
    const importId='import-'+Date.now()+'-'+Math.floor(Math.random()*1000000);
    const sourceId='src-'+importId;
    audioEngine.registerSourceBuffer(sourceId,buffer);
    setSources({...audioEngine.getAllSources()});
    const clip:AudioClip={
      id:'clip-'+importId,sourceId,name:clipName,
      startTimeSec:Math.max(0,startTimeSec),durationSec:buffer.duration,sourceOffsetSec:0,
      fadeInSec:0.005,fadeOutSec:0.005,fadeInCurve:'linear',fadeOutCurve:'linear',
      gainDb:0,timeStretchRate:1,pitchShiftSemitones:0,color:targetTrack.color,origin:'import',
    };
    commitProject(prev=>({...prev,tracks:prev.tracks.map(track=>
      track.id===targetTrack.id?{...track,clips:[...track.clips,clip]}:track)}));
    setSelectedTrackId(targetTrack.id);
    setSelectedClipId(clip.id);
    return {clip,targetTrack};
  };

  const handleImportVideoFile = async (
    file:File,
    startTimeSec=playheadSec,
    requestedTrackId=selectedTrackId,
  ):Promise<void>=>{
    const currentProject=projectRef.current;
    const mediaUrl=URL.createObjectURL(file);
    const previousUrl=currentProject.videoTrack.videoUrl;
    commitProject(prev=>({...prev,videoTrack:{
      ...prev.videoTrack,filename:file.name,videoUrl:mediaUrl,visible:true,enabled:true,
      offsetSec:Math.max(0,startTimeSec),
    }}));
    if(previousUrl?.startsWith('blob:'))window.setTimeout(()=>URL.revokeObjectURL(previousUrl),1500);
    showNotice('Video imported. Scanning its audio streams…');

    try{
      const desktopBridge = (window as unknown as {
        cadenceDesktop?: VideoAudioImportBridge;
      }).cadenceDesktop;
      const inspection = await inspectVideoAudio(file, desktopBridge);
      if(inspection.streams.length===0){
        showNotice('Video preview imported, but no audio streams were found.');
        return;
      }
      commitProject(prev=>({...prev,videoTrack:{
        ...prev.videoTrack,durationSec:inspection.durationSec||prev.videoTrack.durationSec,
      }}));
      const defaults = inspection.streams.filter(stream=>stream.isDefault);
      const selected = defaults.length>0?defaults:inspection.streams.slice(0,1);
      setVideoAudioSelection({
        file,startTimeSec,requestedTrackId,streams:inspection.streams,
        selectedStreamIndexes:selected.map(stream=>stream.index),
      });
      showNotice('Found '+inspection.streams.length+' audio stream(s). Choose which ones to add to the timeline.');
    }catch(error){
      const message=error instanceof Error?error.message:'Unknown stream inspection error.';
      showNotice('Video preview added, but its audio streams could not be read: '+message);
    }
  };

  const handleConfirmVideoAudioImport = async ():Promise<void>=>{
    const pending=videoAudioSelection;
    if(!pending||pending.selectedStreamIndexes.length===0)return;
    setIsVideoAudioImporting(true);
    showNotice('Extracting '+pending.selectedStreamIndexes.length+' selected audio stream(s) with FFmpeg…');
    try{
      const desktopBridge=(window as unknown as {
        cadenceDesktop?: VideoAudioImportBridge;
      }).cadenceDesktop;
      const extracted=await extractVideoAudio(
        pending.file,pending.selectedStreamIndexes,desktopBridge,
      );
      const current=projectRef.current;
      const baseTrack=current.tracks.find(track=>track.id===pending.requestedTrackId)??current.tracks.find(track=>track.role==='audio')??current.tracks[0];
      if(!baseTrack)throw new Error('Add an audio track before importing video audio.');
      const stamp=Date.now();
      const fileBase=pending.file.name.replace(/\.[^.]+$/,'');
      const baseClips:AudioClip[]=[];
      const extraTracks:Track[]=[];
      let firstClipId:string|null=null;

      extracted.streams.forEach((stream,index)=>{
        const sourceId='src-video-stream-'+stamp+'-'+stream.index;
        const clipId='clip-video-stream-'+stamp+'-'+stream.index;
        const clip:AudioClip={
          id:clipId,sourceId,
          name:fileBase+' · '+(stream.language==='und'?'Audio '+(index+1):stream.language.toUpperCase())+' · '+stream.codec,
          startTimeSec:Math.max(0,pending.startTimeSec),
          durationSec:stream.durationSec||extracted.durationSec,
          sourceOffsetSec:0,
          fadeInSec:0.005,fadeOutSec:0.005,
          fadeInCurve:'linear',fadeOutCurve:'linear',
          gainDb:0,timeStretchRate:1,pitchShiftSemitones:0,
          color:TRACK_COLORS[(current.tracks.length+index)%TRACK_COLORS.length],
          origin:'import',
          streamUrl:stream.mediaUrl,
          waveformPeaks:stream.waveformPeaks,
          waveformBinsPerSec:stream.waveformBinsPerSec,
        };
        if(index===0){
          baseClips.push(clip);
          firstClipId=clip.id;
          return;
        }
        const extraTrack:Track={
          ...baseTrack,
          id:'trk-video-stream-'+stamp+'-'+stream.index,
          name:fileBase+' · '+(stream.language==='und'?'Audio '+(index+1):stream.language.toUpperCase()),
          role:'audio',
          color:clip.color,
          clips:[clip],
          midiClips:undefined,
          instrument:undefined,
          nativePluginRack:undefined,
          nativeInstrument:undefined,
        };
        extraTracks.push(extraTrack);
      });

      commitProject(prev=>({
        ...prev,
        tracks:prev.tracks.map(track=>track.id===baseTrack.id
          ?{...track,clips:[...track.clips,...baseClips]}
          :track).concat(extraTracks),
      }));
      setSelectedTrackId(baseTrack.id);
      setSelectedClipId(firstClipId);
      setVideoAudioSelection(null);
      showNotice('Imported '+extracted.streams.length+' file-backed audio stream(s) as separate timeline track(s). Long playback stays compressed on disk.');
    }catch(error){
      const message=error instanceof Error?error.message:'Unknown extraction error.';
      showNotice('Video preview added, but audio extraction failed: '+message);
    }finally{
      setIsVideoAudioImporting(false);
    }
  };

  const handleImportAudioFile = async (
    file:File,
    startTimeSec=playheadSec,
    requestedTrackId=selectedTrackId,
  ):Promise<void>=>{
    if(isVideoMediaFile(file)){
      await handleImportVideoFile(file,startTimeSec,requestedTrackId);
      return;
    }
    try{
      const buffer=await audioEngine.decodeAudioFile(file,projectRef.current);
      const {clip,targetTrack}=appendImportedAudioBuffer(file,buffer,startTimeSec,requestedTrackId);
      showNotice('Imported "'+file.name+'" ('+buffer.duration.toFixed(1)+'s) to '+targetTrack.name+'.');
      setSelectedClipId(clip.id);
    }catch(error){
      showNotice(error instanceof Error?'Could not import audio: '+error.message:'Could not decode this audio file. Use WAV, MP3, FLAC, OGG, AAC or M4A.');
    }
  };

  const handleImportFiles = async (
    files:File[],
    startTimeSec:number,
    targetTrackId:string,
  ):Promise<void>=>{
    const supported=files.filter(file=>isVideoMediaFile(file)||file.type.toLowerCase().startsWith('audio/')||
      /\\.(wav|mp3|flac|ogg|aac|m4a|aif|aiff)$/i.test(file.name));
    if(!supported.length){showNotice('Drop audio or video files onto an audio track to import them.');return;}
    const audioFiles=supported.filter(file=>!isVideoMediaFile(file));
    const videoFiles=supported.filter(file=>isVideoMediaFile(file));
    for(const file of audioFiles)await handleImportAudioFile(file,startTimeSec,targetTrackId);
    if(videoFiles.length>1){
      showNotice('Import audio/video files in batches with one video at a time so each video can present its own stream-selection list.');
    }
    if(videoFiles.length>0)await handleImportVideoFile(videoFiles[0],startTimeSec,targetTrackId);
  };

  const handleSaveProjectJson = async () => {
    try {
      const mediaBridge = (window as unknown as { cadenceDesktop?: VideoAudioImportBridge }).cadenceDesktop;
      const archive = await createProjectArchive(
        project,
        audioEngine.getAllSources(),
        recordedTakes,
        (mediaUrl) => readStreamMediaBytes(mediaUrl, mediaBridge)
      );
      const filename = `${project.name.replace(/[^a-z0-9_-]+/gi, '_') || 'Cadence_Project'}.cadence`;
      triggerDownload(archive, filename);
      const sourceCount = new Set(
        project.tracks.flatMap((track) => track.clips.map((clip) => clip.sourceId))
      ).size;
      showNotice(`Saved "${project.name}" with ${sourceCount} embedded audio source(s).`);
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'Could not save Cadence project archive.');
    }
  };

  const handleLoadProjectJson = async (file: File) => {
    try {
      if (file.name.toLowerCase().endsWith('.cadence')) {
        const loaded = await loadProjectArchive(
          file,
          (data, loadedProject) => audioEngine.decodeAudioData(data, loadedProject)
        );
        audioEngine.stop();
        audioEngine.replaceSourceBuffers(loaded.sources);
        setSources({ ...loaded.sources });
        setIsPlaying(false);
        const migratedProject = normalizeProjectFx(loaded.project);
        setProject(migratedProject);
        setRecordedTakes(loaded.recordedTakes);
        setHistoryPast([]);
        setHistoryFuture([]);
        if (migratedProject.tracks[0]) setSelectedTrackId(migratedProject.tracks[0].id);
        setSelectedClipId(migratedProject.tracks[0]?.clips[0]?.id ?? null);
        showNotice(
          `Loaded "${loaded.project.name}" with ${Object.keys(loaded.sources).length} audio source(s).`
        );
        return;
      }

      // Backward compatibility for older metadata-only .json project files.
      const parsed = JSON.parse(await file.text()) as unknown;
      if (!isDawProject(parsed)) throw new Error('Invalid or unsupported project JSON file.');
      audioEngine.stop();
      setIsPlaying(false);
      const migratedProject = normalizeProjectFx(parsed);
      setProject(migratedProject);
      setRecordedTakes([]);
      setHistoryPast([]);
      setHistoryFuture([]);
      if (migratedProject.tracks[0]) setSelectedTrackId(migratedProject.tracks[0].id);
      setSelectedClipId(migratedProject.tracks[0]?.clips[0]?.id ?? null);
      const missing = [
        ...new Set(migratedProject.tracks.flatMap((track) => track.clips.map((clip) => clip.sourceId))),
      ].filter((sourceId) => !audioEngine.getSourceBuffer(sourceId));
      setSources({ ...audioEngine.getAllSources() });
      showNotice(
        missing.length > 0
          ? `Loaded legacy project metadata, but ${missing.length} audio source(s) were not embedded. Use .cadence archives to preserve audio.`
          : `Loaded legacy project "${parsed.name}".`
      );
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'Could not open this project file.');
    }
  };

  const handleRunMidSideSeparation = async (params: {
    target: 'mix' | string;
    vocalLowCutHz: number;
    vocalHighCutHz: number;
    centerFocus: number;
    sideBoostDb: number;
  }): Promise<number> => {
    const ctx = audioEngine.ensureInitialized(project);
    const sr = ctx.sampleRate || 48000;
    const allSources = { ...audioEngine.getAllSources() };

    let durationSec = 16;
    const tracksToMix =
      params.target === 'mix'
        ? project.tracks
        : project.tracks.filter((t) => t.id === params.target);

    for (const t of tracksToMix) {
      for (const c of t.clips) {
        durationSec = Math.max(durationSec, c.startTimeSec + c.durationSec);
      }
    }

    const numFrames = Math.floor(durationSec * sr);
    const mixL = new Float32Array(numFrames);
    const mixR = new Float32Array(numFrames);

    for (const t of tracksToMix) {
      for (const c of t.clips) {
        const buf = allSources[c.sourceId];
        if (!buf) continue;
        const ch0 = buf.getChannelData(0);
        const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : ch0;
        const startFrame = Math.floor(c.startTimeSec * sr);
        const offsetFrame = Math.floor(c.sourceOffsetSec * sr);
        const lenFrames = Math.floor(c.durationSec * sr);

        for (let i = 0; i < lenFrames; i++) {
          const dst = startFrame + i;
          const src = offsetFrame + i;
          if (dst >= 0 && dst < numFrames && src >= 0 && src < ch0.length) {
            mixL[dst] += ch0[src] * 0.7;
            mixR[dst] += ch1[src] * 0.7;
          }
        }
      }
    }

    const stems = separateStemsMidSide(mixL, mixR, {
      vocalLowCutHz: params.vocalLowCutHz,
      vocalHighCutHz: params.vocalHighCutHz,
      centerFocus: params.centerFocus,
      sideBoostDb: params.sideBoostDb,
      sampleRate: sr,
    });

    const stemSpecs: {
      label: string;
      color: string;
      l: Float32Array;
      r: Float32Array;
    }[] = [
      { label: 'Stem: Vocals (Mid)', color: '#FB7185', l: stems.vocalsL, r: stems.vocalsR },
      {
        label: 'Stem: Instrumental (Side)',
        color: '#34D399',
        l: stems.instrumentalL,
        r: stems.instrumentalR,
      },
      { label: 'Stem: Bass (<165Hz)', color: '#38BDF8', l: stems.bassL, r: stems.bassR },
      { label: 'Stem: Drums', color: '#F59E0B', l: stems.drumsL, r: stems.drumsR },
    ];

    const newTracks: Track[] = [];
    const stamp = Date.now();

    stemSpecs.forEach((spec, idx) => {
      const buf = ctx.createBuffer(2, numFrames, sr);
      buf.getChannelData(0).set(spec.l);
      buf.getChannelData(1).set(spec.r);

      const srcId = `src-stem-${stamp}-${idx}`;
      audioEngine.registerSourceBuffer(srcId, buf);

      newTracks.push({
        id: `trk-stem-${stamp}-${idx}`,
        name: spec.label,
        role: 'stem',
        color: spec.color,
        volumeDb: -2,
        pan: 0,
        inputGainDb: 0,
        mute: idx > 0, // Audition isolated Vocal stem first, others muted ready for solo/mix
        solo: false,
        phaseInvert: false,
        recordArm: false,
        sendReverb: 0,
        sendDelay: 0,
        sendPreFader: false,
        fx: createDefaultTrackFx('stem'),
        showAutomation: false,
        activeAutomationParam: 'volume',
        automation: {
          volume: [{ id: `ak-s-${stamp}-${idx}`, timeSec: 0, value: 0.78 }],
          pan: [{ id: `akp-s-${stamp}-${idx}`, timeSec: 0, value: 0.5 }],
          reverbMix: [{ id: `akr-s-${stamp}-${idx}`, timeSec: 0, value: 0 }],
          eqPresence: [{ id: `ake-s-${stamp}-${idx}`, timeSec: 0, value: 0.5 }],
        },
        clips: [
          {
            id: `clip-stem-${stamp}-${idx}`,
            sourceId: srcId,
            name: `${spec.label.replace(/[:()<> ]+/g, '_')}.wav`,
            startTimeSec: 0,
            durationSec,
            sourceOffsetSec: 0,
            fadeInSec: 0.02,
            fadeOutSec: 0.05,
            fadeInCurve: 'linear',
            fadeOutCurve: 'linear',
            gainDb: 0,
            timeStretchRate: 1,
            pitchShiftSemitones: 0,
            color: spec.color,
          },
        ],
      });
    });

    setSources({ ...audioEngine.getAllSources() });
    setProject((prev) => ({
      ...prev,
      tracks: [...prev.tracks, ...newTracks],
    }));

    return newTracks.length;
  };

  const materializeStreamedProjectAudio = async (targetProject:DawProject):Promise<string[]>=>{
    const mediaBridge=(window as unknown as {cadenceDesktop?:VideoAudioImportBridge}).cadenceDesktop;
    const streamedBySource=new Map(targetProject.tracks.flatMap(track=>track.clips)
      .filter(clip=>clip.streamUrl&&!audioEngine.getSourceBuffer(clip.sourceId))
      .map(clip=>[clip.sourceId,clip] as const));
    const streamed=[...streamedBySource.values()];
    const added:string[]=[];
    try{
      for(const clip of streamed){
        if(!clip.streamUrl)continue;
        const bytes=await readStreamMediaBytes(clip.streamUrl,mediaBridge);
        const start=bytes.byteOffset;
        const end=start+bytes.byteLength;
        const audioBuffer=await audioEngine.decodeAudioData(bytes.buffer.slice(start,end) as ArrayBuffer,targetProject);
        audioEngine.registerSourceBuffer(clip.sourceId,audioBuffer);
        added.push(clip.sourceId);
      }
      return added;
    }catch(error){
      added.forEach(sourceId=>audioEngine.removeSourceBuffer(sourceId));
      throw error;
    }
  };

  const releaseMaterializedStreamedAudio=(sourceIds:string[])=>{
    sourceIds.forEach(sourceId=>audioEngine.removeSourceBuffer(sourceId));
  };

  const getChunkedRenderBridge = ():ChunkedRenderDesktopBridge=>{
    const bridge=(window as unknown as {cadenceDesktop?:ChunkedRenderDesktopBridge}).cadenceDesktop;
    if(!bridge?.decodeMediaRange||!bridge.beginWavExport||!bridge.writeWavExportChunk||!bridge.finishWavExport||!bridge.cancelWavExport){
      throw new Error('Chunk-based offline export requires the installed Cadence Audio desktop app.');
    }
    return bridge;
  };

  const createStreamRangeDecoder = (bridge:ChunkedRenderDesktopBridge)=>{
    const embeddedMediaCache=new Map<string,Uint8Array>();
    return async (
      mediaUrl:string,
      sourceOffsetSec:number,
      sourceDurationSec:number,
      sampleRate:number,
      context:OfflineAudioContext,
    ):Promise<AudioBuffer>=>{
      let mediaRef:string|Uint8Array=mediaUrl;
      if(mediaUrl.startsWith('blob:')){
        let embedded=embeddedMediaCache.get(mediaUrl);
        if(!embedded){
          embedded=await readStreamMediaBytes(mediaUrl,bridge);
          embeddedMediaCache.set(mediaUrl,embedded);
        }
        mediaRef=embedded;
      }
      const pcm=await bridge.decodeMediaRange(mediaRef,sourceOffsetSec,sourceDurationSec,sampleRate);
      const frameCount=Math.floor(pcm.byteLength/8);
      if(frameCount<1||pcm.byteLength%8!==0){
        throw new Error('FFmpeg returned an incomplete stereo float audio block.');
      }
      const audioBuffer=context.createBuffer(2,frameCount,sampleRate);
      const left=audioBuffer.getChannelData(0);
      const right=audioBuffer.getChannelData(1);
      const view=new DataView(pcm.buffer,pcm.byteOffset,pcm.byteLength);
      for(let frame=0;frame<frameCount;frame+=1){
        const offset=frame*8;
        left[frame]=view.getFloat32(offset,true);
        right[frame]=view.getFloat32(offset+4,true);
      }
      return audioBuffer;
    };
  };

  const handleAnalyzeMaster = async () => {
    const bridge=getChunkedRenderBridge();
    const res=await audioEngine.renderOfflineWavChunked(
      project,undefined,undefined,createStreamRangeDecoder(bridge),
    );
    return {
      integratedLufs:res.integratedLufs,
      truePeakDb:res.truePeakDb,
      durationSec:res.durationSec,
      byteLength:0,
      gainAppliedDb:res.gainAppliedDb,
    };
  };

  const handleExportMaster = async () => {
    const bridge=getChunkedRenderBridge();
    const writer=await bridge.beginWavExport({
      sampleRate:project.master.sampleRate,
      bitDepth:project.master.bitDepth,
      defaultName:`${project.name.replace(/[^a-z0-9_-]+/gi,'_')}_MASTER.wav`,
    });
    if(writer.canceled||!writer.sessionId)throw new Error('Master export was canceled.');
    const sessionId=writer.sessionId;
    try{
      const res=await audioEngine.renderOfflineWavChunked(
        project,undefined,
        async(chunk)=>{await bridge.writeWavExportChunk(sessionId,chunk);},
        createStreamRangeDecoder(bridge),
        progress=>showNotice(
          (progress.phase==='analyze'?'Analyzing':'Writing')+
          ' offline render chunk '+progress.completedChunks+'/'+progress.totalChunks+'…',
        ),
      );
      const saved=await bridge.finishWavExport(sessionId);
      showNotice('Master WAV saved: '+saved.filePath);
      return {
        integratedLufs:res.integratedLufs,
        truePeakDb:res.truePeakDb,
        durationSec:res.durationSec,
        byteLength:saved.byteLength,
        gainAppliedDb:res.gainAppliedDb,
      };
    }catch(error){
      await bridge.cancelWavExport(sessionId).catch(()=>false);
      throw error;
    }
  };

  const handleExportStems = async () => {
    const bridge=getChunkedRenderBridge();
    const decodeRange=createStreamRangeDecoder(bridge);
    let totalBytes=0;
    let exportedTracks=0;
    for(const track of project.tracks){
      const writer=await bridge.beginWavExport({
        sampleRate:project.master.sampleRate,
        bitDepth:project.master.bitDepth,
        defaultName:`${track.name.replace(/[^a-z0-9_-]+/gi,'_')}_STEM.wav`,
      });
      if(writer.canceled||!writer.sessionId)break;
      const sessionId=writer.sessionId;
      try{
        const res=await audioEngine.renderOfflineWavChunked(
          project,[track.id],
          async(chunk)=>{await bridge.writeWavExportChunk(sessionId,chunk);},
          decodeRange,
          progress=>showNotice(
            'Rendering '+track.name+': '+progress.phase+' chunk '+progress.completedChunks+'/'+progress.totalChunks+'…',
          ),
        );
        const saved=await bridge.finishWavExport(sessionId);
        totalBytes+=saved.byteLength;
        exportedTracks+=1;
      }catch(error){
        await bridge.cancelWavExport(sessionId).catch(()=>false);
        throw error;
      }
    }
    showNotice('Exported '+exportedTracks+' audio stem(s).');
    return {totalBytes,trackCount:exportedTracks};
  };

  const updateMaster = (patch: Partial<MasterBusState>) => {
    commitProject((prev) => ({ ...prev, master: { ...prev.master, ...patch } }), 400);
  };

  const copyrightScan = useMemo(
    () => scanProjectCopyright(project, sources),
    [project, sources]
  );

  const insertGeneratedBuffer = useCallback(
    (
      buf: AudioBuffer,
      clipName: string,
      startTimeSec: number,
      targetTrackId?: string,
      origin: AudioClip['origin'] = 'generative-ai'
    ) => {
      const srcId = `src-gen-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      audioEngine.registerSourceBuffer(srcId, buf);
      setSources({ ...audioEngine.getAllSources() });

      const targetTrack =
        projectRef.current.tracks.find((t) => t.id === targetTrackId) ??
        projectRef.current.tracks.find((t) => t.id === selectedTrackId) ??
        projectRef.current.tracks[0];
      if (!targetTrack) return;

      const clip: AudioClip = {
        id: `clip-gen-${Date.now()}`,
        sourceId: srcId,
        name: clipName,
        startTimeSec: Math.max(0, startTimeSec),
        durationSec: buf.duration,
        sourceOffsetSec: 0,
        fadeInSec: 0.02,
        fadeOutSec: 0.06,
        fadeInCurve: 'linear',
        fadeOutCurve: 'exponential',
        gainDb: 0,
        timeStretchRate: 1,
        pitchShiftSemitones: 0,
        color: targetTrack.color,
        origin,
      };

      commitProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) =>
          t.id === targetTrack.id ? { ...t, clips: [...t.clips, clip] } : t
        ),
      }));
      setSelectedClipId(clip.id);
    },
    [commitProject, selectedTrackId]
  );

  const handlePlaceFoleyAtHitpoint = (hp: VideoHitpoint) => {
    const ctx = audioEngine.ensureInitialized(project);
    const prompt = hp.type === 'scene-cut' ? 'cinematic sub impact' : 'footsteps foley';
    const buf = generatePromptAudioBuffer(ctx, prompt, project.bpm, 'A', 1.5);
    const name = `Foley_${hp.type}_F${hp.frameNumber}.wav`;
    insertGeneratedBuffer(buf, name, hp.timeSec, 'trk-drums', 'generative-ai');
    showNotice(`Placed Foley SFX "${name}" at SMPTE frame ${hp.frameNumber}.`);
  };

  const handleGeneratePromptAudio = async (params: {
    prompt: string;
    musicalKey: string;
    durationSec: number;
    category: 'sfx' | 'loop';
  }): Promise<string> => {
    const ctx = audioEngine.ensureInitialized(project);
    const buf = generatePromptAudioBuffer(
      ctx,
      params.prompt,
      project.bpm,
      params.musicalKey,
      params.durationSec
    );
    const cleanName = `${params.prompt.slice(0, 22).replace(/[^a-z0-9]+/gi, '_')}_${params.musicalKey}.wav`;
    insertGeneratedBuffer(buf, cleanName, playheadSec, undefined, 'generative-ai');
    return cleanName;
  };

  const handleGenerateMidiVocal = async (params: {
    lyrics: string;
    musicalKey: string;
    melodyPattern: 'anthem' | 'ballad' | 'hook';
  }): Promise<string> => {
    const ctx = audioEngine.ensureInitialized(project);
    const buf = generateMidiToVocalGuide(
      ctx,
      params.lyrics,
      project.bpm,
      params.musicalKey,
      params.melodyPattern
    );
    const name = `AI_GuideVox_${params.musicalKey}_${project.bpm}BPM.wav`;
    insertGeneratedBuffer(buf, name, playheadSec, 'trk-vocal', 'generative-ai');
    return name;
  };

  const handleRenderDrumPattern = async (
    pattern: DrumStepPattern,
    swingPct: number,
    targetTrackId: string
  ): Promise<string> => {
    const ctx = audioEngine.ensureInitialized(project);
    const sr = ctx.sampleRate || 48000;
    const stereo = synthesizeDrumStepBuffer(pattern, project.bpm, sr, swingPct);
    const buf = ctx.createBuffer(2, stereo.left.length, sr);
    buf.getChannelData(0).set(stereo.left);
    buf.getChannelData(1).set(stereo.right);
    const name = `DrumSeq_${project.bpm}BPM_${swingPct}pct.wav`;
    insertGeneratedBuffer(buf, name, playheadSec, targetTrackId, 'generative-ai');
    showNotice(`Rendered 16-step drum pattern "${name}" onto timeline.`);
    return name;
  };

  const handleRenderSynthSequence = async (
    notes: SynthSequenceNote[],
    waveform: SynthWaveform,
    cutoffHz: number,
    drive: number,
    targetTrackId: string
  ): Promise<string> => {
    const ctx = audioEngine.ensureInitialized(project);
    const sr = ctx.sampleRate || 48000;
    const stereo = synthesizePolySynthBuffer(
      notes,
      waveform,
      project.bpm,
      sr,
      cutoffHz,
      drive
    );
    const buf = ctx.createBuffer(2, stereo.left.length, sr);
    buf.getChannelData(0).set(stereo.left);
    buf.getChannelData(1).set(stereo.right);
    const name = `PolySynth_${waveform}_${project.bpm}BPM.wav`;
    insertGeneratedBuffer(buf, name, playheadSec, targetTrackId, 'generative-ai');
    showNotice(`Rendered polyphonic synth sequence "${name}" onto timeline.`);
    return name;
  };

  const handleToggleMetronome = () => {
    const nextEnabled = !project.metronomeEnabled;
    if (nextEnabled) {
      audioEngine.ensureInitialized(project);
      void audioEngine.previewMetronomeClick(true, project.metronomeVolume ?? 0.45);
    }
    commitProject((prev) => ({ ...prev, metronomeEnabled: nextEnabled }));
  };

  const handleChangeTimeSignature = (num: number, den: number) => {
    commitProject((prev) => ({
      ...prev,
      timeSignatureNum: num,
      timeSignatureDen: den,
    }));
  };

  // Global DAW Keyboard Shortcuts (Space = Play/Pause, Ctrl/Cmd+Z = Undo/Redo, Delete = Remove Clip)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        void handleTogglePlay();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedClipId && activeView === 'arrange') {
        const owner = projectRef.current.tracks.find((t) =>
          t.clips.some((c) => c.id === selectedClipId)
        );
        if (owner) {
          e.preventDefault();
          handleDeleteClip(owner.id, selectedClipId);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeView, handleDeleteClip, handleRedo, handleTogglePlay, handleUndo, selectedClipId]);

  return (
    <div
      className="h-screen w-screen flex flex-col bg-[#0E1014] text-[#E6E8EC] overflow-hidden"
      data-state={isPlaying ? 'playing' : 'stopped'}
    >
      <StudioMenuBar
        canUndo={historyPast.length > 0}
        canRedo={historyFuture.length > 0}
        activeView={activeView}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onSaveProject={handleSaveProjectJson}
        onLoadProject={(file) => void handleLoadProjectJson(file)}
        onImportAudio={(file) => void handleImportAudioFile(file)}
        onOpenExport={() => setIsExportOpen(true)}
        onSelectView={setActiveView}
      />
      <TopBar
        activeView={activeView}
        onSelectView={setActiveView}
        onOpenExport={() => setIsExportOpen(true)}
      />

      <TransportBar
        projectName={project.name}
        isPlaying={isPlaying}
        isRecording={isRecording}
        loopEnabled={project.loopEnabled}
        metronomeEnabled={Boolean(project.metronomeEnabled)}
        canUndo={historyPast.length > 0}
        canRedo={historyFuture.length > 0}
        playheadSec={playheadSec}
        bpm={project.bpm}
        timeSignatureNum={project.timeSignatureNum}
        timeSignatureDen={project.timeSignatureDen}
        gridSnap={gridSnap}
        zoomPxPerSec={zoomPxPerSec}
        activeTool={activeTool}
        onTogglePlay={() => void handleTogglePlay()}
        onStop={handleStop}
        onToggleRecord={() => void handleToggleRecord()}
        onRewind={handleRewind}
        onToggleLoop={() =>
          commitProject((prev) => ({ ...prev, loopEnabled: !prev.loopEnabled }))
        }
        onToggleMetronome={handleToggleMetronome}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onChangeBpm={(bpm) => commitProject((prev) => ({ ...prev, bpm }), 400)}
        onChangeTimeSignature={handleChangeTimeSignature}
        onChangeGridSnap={setGridSnap}
        onChangeZoom={setZoomPxPerSec}
        onChangeTool={setActiveTool}
        onSaveProjectJson={handleSaveProjectJson}
        onLoadProjectJson={(f) => void handleLoadProjectJson(f)}
        onImportAudioFile={(f) => void handleImportAudioFile(f)}
      />

      {noticeMessage && (
        <div
          role="status"
          className="bg-[#181E29] border-b border-amber-500/40 px-4 py-1.5 text-xs text-amber-200 flex items-center justify-between"
        >
          <span>{noticeMessage}</span>
          <button
            type="button"
            onClick={() => setNoticeMessage(null)}
            className="text-amber-300 hover:text-white text-xs font-semibold"
          >
            Dismiss
          </button>
        </div>
      )}

      <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {activeView === 'arrange' && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <VideoSyncLane
              videoTrack={project.videoTrack}
              playheadSec={playheadSec}
              zoomPxPerSec={zoomPxPerSec}
              onUpdateVideoTrack={(patch) =>
                setProject((prev) => ({
                  ...prev,
                  videoTrack: { ...prev.videoTrack, ...patch },
                }))
              }
              onSeekPlayhead={handleSeekPlayhead}
              onPlaceFoleyAtHitpoint={handlePlaceFoleyAtHitpoint}
              onImportVideo={(file)=>void handleImportVideoFile(file,playheadSec,selectedTrackId)}
            />
            <div className="flex-1 min-h-0 flex overflow-hidden">
              <TrackHeaderList
                tracks={project.tracks}
                selectedTrackId={selectedTrackId}
                trackPeaks={meters.trackPeaks}
                onSelectTrack={setSelectedTrackId}
                onUpdateTrack={updateTrack}
                onAddTrack={handleAddTrack}
                onOpenTrackFx={(trackId) => {
                  setSelectedTrackId(trackId);
                  setActiveView('fx');
                }}
              />
              <TimelineCanvas
                tracks={project.tracks}
                sources={sources}
                bpm={project.bpm}
                timeSigNum={project.timeSignatureNum}
                playheadSec={playheadSec}
                loopEnabled={project.loopEnabled}
                loopStartSec={project.loopStartSec}
                loopEndSec={project.loopEndSec}
                zoomPxPerSec={zoomPxPerSec}
                gridSnap={gridSnap}
                activeTool={activeTool}
                selectedTrackId={selectedTrackId}
                selectedClipId={selectedClipId}
                onSeekPlayhead={handleSeekPlayhead}
                onSelectClip={(trackId, clipId) => {
                  setSelectedTrackId(trackId);
                  setSelectedClipId(clipId);
                }}
                onUpdateClip={handleUpdateClip}
                onMoveClipToTrack={handleMoveClipToTrack}
                onSplitClip={handleSplitClip}
                onDeleteClip={handleDeleteClip}
                onDuplicateClip={handleDuplicateClip}
                onNormalizeClip={handleNormalizeClip}
                onReverseClip={handleReverseClip}
                onAddAutomationPoint={handleAddAutomationPoint}
                onImportFiles={handleImportFiles}
              />
            </div>
          </div>
        )}

        {activeView === 'mixer' && (
          <MixerConsole
            tracks={project.tracks}
            vcaGroups={project.vcaGroups ?? []}
            master={project.master}
            meters={meters}
            selectedTrackId={selectedTrackId}
            onSelectTrack={setSelectedTrackId}
            onUpdateTrack={updateTrack}
            onUpdateVcaGroup={(vcaId, patch) =>
              setProject((prev) => ({
                ...prev,
                vcaGroups: (prev.vcaGroups ?? []).map((v) =>
                  v.id === vcaId ? { ...v, ...patch } : v
                ),
              }))
            }
            onUpdateMaster={updateMaster}
            onAnalyzeMaster={handleAnalyzeMaster}
            onOpenExport={() => setIsExportOpen(true)}
          />
        )}

        {activeView === 'fx' && (
          <DspEffectsRack
            tracks={project.tracks}
            sources={sources}
            selectedTrackId={selectedTrackId}
            selectedClipId={selectedClipId}
            bpm={project.bpm}
            playheadSec={playheadSec}
            isPlaying={isPlaying}
            gainReductionDb={meters.trackGainReductionDb}
            nodeGraph={project.nodeGraph}
            onSelectTrack={setSelectedTrackId}
            onUpdateTrack={updateTrack}
            onUpdateTrackFx={updateTrackFx}
            onUpdateNodeGraph={(next) =>
              setProject((prev) => ({ ...prev, nodeGraph: next }))
            }
            onReplaceClipBuffer={(trackId, clipId, buffer, suffix) => {
              const nextSrcId = `src-psola-${Date.now()}`;
              audioEngine.registerSourceBuffer(nextSrcId, buffer);
              setSources({ ...audioEngine.getAllSources() });
              commitProject((prev) => ({
                ...prev,
                tracks: prev.tracks.map((t) =>
                  t.id === trackId
                    ? {
                        ...t,
                        clips: t.clips.map((c) =>
                          c.id === clipId
                            ? {
                                ...c,
                                sourceId: nextSrcId,
                                name: `${c.name.replace(/\.wav$/i, '')}${suffix}.wav`,
                                durationSec: buffer.duration,
                              }
                            : c
                        ),
                      }
                    : t
                ),
              }));
              showNotice('Rendered Pure-DSP Transient & PSOLA output onto timeline clip.');
            }}
          />
        )}

        {activeView === 'record' && (
          <RecordStudioPanel
            project={project}
            selectedTrackId={selectedTrackId}
            isRecording={isRecording}
            isMonitoring={isInputMonitoring}
            countInLabel={countInLabel}
            playheadSec={playheadSec}
            config={recordingConfig}
            takes={recordedTakes}
            onSetIsMonitoring={setIsInputMonitoring}
            onChangeConfig={(patch) =>
              setRecordingConfig((prev) => ({ ...prev, ...patch }))
            }
            onSelectArmedTrack={(trackId) => {
              setSelectedTrackId(trackId);
              commitProject((prev) => ({
                ...prev,
                tracks: prev.tracks.map((t) => ({
                  ...t,
                  recordArm: t.id === trackId,
                })),
              }));
            }}
            onToggleRecord={handleToggleRecord}
            onNormalizeTakeClip={handleNormalizeClip}
            onDeleteTake={(take) => {
              handleDeleteClip(take.trackId, take.clipId);
              setRecordedTakes((prev) => prev.filter((item) => item.id !== take.id));
              showNotice(`Deleted recorded take "${take.name}".`);
            }}
          />
        )}

        {activeView === 'midi' && (
          <PianoRollStudio
            bpm={project.bpm}
            tracks={project.tracks}
            selectedTrackId={selectedTrackId}
            playheadSec={playheadSec}
            onSelectTrack={setSelectedTrackId}
            onAddMidiTrack={handleAddMidiTrack}
            onUpdateMidiClips={handleUpdateMidiClips}
            onUpdateInstrument={handleUpdateMidiInstrument}
            onPreviewNote={(trackId,pitch)=>void audioEngine.previewMidiNote(projectRef.current,trackId,pitch)}
            onImportSample={handleImportMidiSample}
          />
        )}

        {activeView === 'plugins' && (
          <NativePluginHostPanel
            rack={project.tracks.find(track=>track.id===selectedTrackId)?.nativePluginRack??[]}
            instrument={project.tracks.find(track=>track.id===selectedTrackId)?.nativeInstrument}
            playheadSec={playheadSec}
            onRackChange={(rack)=>commitProject(prev=>({...prev,tracks:prev.tracks.map(track=>
              track.id===selectedTrackId?{...track,nativePluginRack:rack}:track)}))}
            onInstrumentChange={(instrument)=>commitProject(prev=>({...prev,tracks:prev.tracks.map(track=>
              track.id===selectedTrackId?{...track,nativeInstrument:instrument}:track)}))}
            onRenderMidiInstrument={handleRenderMidiInstrument}
            onProcessAudioFile={handleRenderThroughNativePlugin}
          />
        )}

        {activeView === 'generative' && (
          <GenerativeStudio
            bpm={project.bpm}
            tracks={project.tracks}
            onGeneratePromptAudio={handleGeneratePromptAudio}
            onGenerateMidiVocal={handleGenerateMidiVocal}
            onRunMidSideSeparation={handleRunMidSideSeparation}
            onRenderDrumPattern={handleRenderDrumPattern}
            onRenderSynthSequence={handleRenderSynthSequence}
          />
        )}

        {activeView === 'ecosystem' && (
          <StoreAndBlueprintView
            project={project}
            sources={sources}
            selectedTrackId={selectedTrackId}
            playheadSec={playheadSec}
            onApplyStoreFxPreset={(trackId, presetName, updater) => {
              updateTrackFx(trackId, updater);
              showNotice(`Installed store preset "${presetName}".`);
            }}
            onAddStoreLoop={async (name, prompt, key) => {
              await handleGeneratePromptAudio({
                prompt,
                musicalKey: key,
                durationSec: 4,
                category: 'loop',
              });
              showNotice(`Added store loop "${name}" to timeline.`);
            }}
            onApplyMacroProject={(nextProj, generated) => {
              if (generated.length > 0) {
                const ctx = audioEngine.ensureInitialized(nextProj);
                for (const item of generated) {
                  const buf = ctx.createBuffer(2, item.left.length, item.sampleRate);
                  buf.getChannelData(0).set(item.left);
                  buf.getChannelData(1).set(item.right);
                  audioEngine.registerSourceBuffer(item.sourceId, buf);
                }
                setSources({ ...audioEngine.getAllSources() });
              }
              setProject(nextProj);
              showNotice('Executed studio macro script across live project.');
            }}
          />
        )}
      </main>

      {videoAudioSelection&&(
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <section className="w-full max-w-xl overflow-hidden rounded-2xl border border-white/10 bg-[#171B20] shadow-2xl">
            <header className="flex items-center justify-between border-b border-white/10 px-5 py-4">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#D4A174]">Video audio import</p>
                <h2 className="mt-1 text-base font-semibold text-[#F1F3F5]">Choose audio streams</h2>
                <p className="mt-1 text-xs text-[#9CA3AF]">{videoAudioSelection.file.name}</p>
              </div>
              <button type="button" onClick={()=>setVideoAudioSelection(null)} className="rounded-lg px-2 py-1 text-sm text-[#9CA3AF] hover:bg-white/5 hover:text-white" aria-label="Close">✕</button>
            </header>
            <div className="max-h-[55vh] space-y-2 overflow-y-auto p-4">
              <p className="mb-3 text-xs text-[#A7ADB7]">Select one or more language/commentary tracks. Each selected stream is placed on its own timeline audio track.</p>
              {videoAudioSelection.streams.map((stream,index)=>{
                const checked=videoAudioSelection.selectedStreamIndexes.includes(stream.index);
                return (
                  <label key={stream.index} className={"flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition "+(checked?"border-[#C99C70]/60 bg-[#C99C70]/10":"border-white/10 bg-white/[0.025] hover:bg-white/[0.05]")}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={event=>setVideoAudioSelection(current=>{
                        if(!current)return current;
                        const selected=event.target.checked
                          ?[...current.selectedStreamIndexes,stream.index]
                          :current.selectedStreamIndexes.filter(item=>item!==stream.index);
                        return {...current,selectedStreamIndexes:selected};
                      })}
                      className="h-4 w-4 accent-[#D4A174]"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-[#E9ECEF]">{stream.label}</span>
                      <span className="mt-1 block text-[10px] text-[#9299A3]">Stream #{stream.index} · {stream.sampleRate?Math.round(stream.sampleRate/1000*10)/10+' kHz':'sample rate unknown'}{stream.isDefault?' · Default':''}</span>
                    </span>
                    <span className="text-[10px] text-[#9BA2AC]">Track {index+1}</span>
                  </label>
                );
              })}
            </div>
            <footer className="flex items-center justify-between gap-3 border-t border-white/10 px-5 py-4">
              <span className="text-xs text-[#A7ADB7]">{videoAudioSelection.selectedStreamIndexes.length} selected</span>
              <div className="flex gap-2">
                <button type="button" disabled={isVideoAudioImporting} onClick={()=>setVideoAudioSelection(null)} className="rounded-lg border border-white/10 px-4 py-2 text-xs text-[#B8BEC7] hover:bg-white/5 disabled:opacity-40">Cancel</button>
                <button type="button" disabled={isVideoAudioImporting||videoAudioSelection.selectedStreamIndexes.length===0} onClick={()=>void handleConfirmVideoAudioImport()} className="rounded-lg bg-[#C99C70] px-4 py-2 text-xs font-semibold text-[#181A1D] hover:bg-[#D8AE84] disabled:cursor-not-allowed disabled:opacity-40">{isVideoAudioImporting?'Extracting…':'Import selected streams'}</button>
              </div>
            </footer>
          </section>
        </div>
      )}

      <ExportModal
        isOpen={isExportOpen}
        master={project.master}
        trackCount={project.tracks.length}
        copyrightScan={copyrightScan}
        onUpdateMaster={updateMaster}
        onExportMaster={handleExportMaster}
        onExportStems={handleExportStems}
        onClose={() => setIsExportOpen(false)}
      />
    </div>
  );
}
