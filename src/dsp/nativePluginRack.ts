import type {AutomationKeyframe,MidiClip} from '../types/daw';

export interface NativePluginAutomationEvent {
  id:number;
  sampleOffset:number;
  value:number;
}

/** Convert track-timeline automation points into sample offsets relative to an offline clip render. */
export function buildNativePluginAutomationEvents(
  automation:Record<string,AutomationKeyframe[]>,
  clipStartSec:number,
  clipDurationSec:number,
  sampleRate:number
):NativePluginAutomationEvent[]{
  if(!Number.isFinite(clipStartSec)||!Number.isFinite(clipDurationSec)||clipDurationSec<=0||
    !Number.isFinite(sampleRate)||sampleRate<=0)return [];
  const length=Math.ceil(clipDurationSec*sampleRate);
  const events:NativePluginAutomationEvent[]=[];
  for(const [rawId,points] of Object.entries(automation)){
    const id=Number(rawId);
    if(!Number.isInteger(id)||id<0||!Array.isArray(points))continue;
    for(const point of points){
      if(!Number.isFinite(point.timeSec)||!Number.isFinite(point.value))continue;
      const sampleOffset=Math.round((point.timeSec-clipStartSec)*sampleRate);
      if(sampleOffset<0||sampleOffset>=length)continue;
      events.push({id,sampleOffset,value:Math.max(0,Math.min(1,point.value))});
    }
  }
  return events.sort((a,b)=>a.sampleOffset-b.sampleOffset||a.id-b.id);
}

/** Trim plugin-reported leading latency while retaining any flushed effect tail. */
export function compensatePluginLatency(
  left:Float32Array,
  right:Float32Array,
  latencySamples:number
):{left:Float32Array;right:Float32Array}{
  const commonLength=Math.min(left.length,right.length);
  const latency=Math.max(0,Math.min(commonLength,Math.floor(Number.isFinite(latencySamples)?latencySamples:0)));
  return {
    left:left.slice(latency,commonLength),
    right:right.slice(latency,commonLength),
  };
}


export interface NativeMidiEvent {
  type:'noteOn'|'noteOff'|'controlChange'|'pitchBend'|'channelPressure'|'polyPressure'|'programChange';
  pitch:number;
  velocity:number;
  channel:number;
  noteId:number;
  sampleOffset:number;
  controller?:number;
  value?:number;
}
export interface NativeMidiRenderPlan {
  events:NativeMidiEvent[];
  frames:number;
  durationSec:number;
}

/** Convert persisted Piano Roll clips into ordered VST3 note events and render length. */
export function buildNativeMidiRenderPlan(
  clips:Array<Pick<MidiClip,'startBeat'|'notes'|'controllerEvents'>>,
  bpm:number,
  sampleRate:number,
  tailGuardSec=.25
):NativeMidiRenderPlan{
  const safeBpm=Math.max(20,Math.min(300,Number.isFinite(bpm)?bpm:120));
  if(!Number.isFinite(sampleRate)||sampleRate<=0)return {events:[],frames:0,durationSec:0};
  const secondsPerBeat=60/safeBpm;
  const events:NativeMidiEvent[]=[];
  let lastNoteEndSec=0;
  let noteId=1;
  for(const clip of clips){
    if(!Number.isFinite(clip.startBeat)||!Array.isArray(clip.notes))continue;
    for(const note of clip.notes){
      if(!Number.isFinite(note.startBeat)||!Number.isFinite(note.durationBeats)||note.durationBeats<=0)continue;
      const startSec=(clip.startBeat+note.startBeat)*secondsPerBeat;
      const endSec=startSec+note.durationBeats*secondsPerBeat;
      if(!Number.isFinite(startSec)||!Number.isFinite(endSec)||startSec<0)continue;
      const pitch=Math.max(0,Math.min(127,Math.round(note.pitch)));
      const velocity=Math.max(0,Math.min(1,note.velocity>1?note.velocity/127:note.velocity));
      const id=noteId++;
      events.push({type:'noteOn',pitch,velocity,channel:0,noteId:id,sampleOffset:Math.round(startSec*sampleRate)});
      events.push({type:'noteOff',pitch,velocity:0,channel:0,noteId:id,sampleOffset:Math.round(endSec*sampleRate)});
      lastNoteEndSec=Math.max(lastNoteEndSec,endSec);
    }
  }
  for(const clip of clips){
    for(const event of clip.controllerEvents??[]){
      if(!Number.isFinite(event.startBeat)||event.startBeat<0||!Number.isFinite(event.value))continue;
      const controllerSec=(clip.startBeat+event.startBeat)*secondsPerBeat;
      const sampleOffset=Math.round(controllerSec*sampleRate);
      if(sampleOffset<0)continue;
      lastNoteEndSec=Math.max(lastNoteEndSec,controllerSec);
      events.push({
        type:event.type,pitch:Math.max(0,Math.min(127,Math.round(event.pitch??60))),
        velocity:Math.max(0,Math.min(1,event.value)),channel:Math.max(0,Math.min(15,Math.round(event.channel))),
        noteId:0,sampleOffset,controller:event.controller,value:Math.max(0,Math.min(1,event.value)),
      });
    }
  }
  const priority=(type:NativeMidiEvent['type'])=>type==='noteOff'?0:
    type==='noteOn'?2:1;
  events.sort((a,b)=>a.sampleOffset-b.sampleOffset||priority(a.type)-priority(b.type));
  const durationSec=lastNoteEndSec>0?lastNoteEndSec+Math.max(0,tailGuardSec):0;
  return {events,frames:Math.max(0,Math.ceil(durationSec*sampleRate)),durationSec};
}
