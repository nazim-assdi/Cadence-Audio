import type {AutomationKeyframe} from '../types/daw';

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
