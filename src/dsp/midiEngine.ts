import type {MidiClip,MidiNote,MidiInstrumentState,MidiSampleZone} from '../types/daw';
export const DEFAULT_MIDI_INSTRUMENT:MidiInstrumentState={waveform:'triangle',attackMs:12,decayMs:180,sustain:.62,releaseMs:260,cutoffHz:12500,resonance:.8,detuneCents:4,secondOscillatorMix:.24,outputLevel:.7};
export function midiNoteToFrequency(note:number):number{const n=Math.max(0,Math.min(127,Math.round(note)));return 440*Math.pow(2,(n-69)/12);}
export function quantizeMidiBeat(beat:number,division=.25):number{const d=Math.max(1/64,Math.min(4,division));return Math.round(Math.max(0,Number.isFinite(beat)?beat:0)/d)*d;}
export function createStarterMidiClip(id:string,startBeat=0):MidiClip{
 const pitches=[60,64,67,72,69,67,64,62,57,60,64,69,55,59,62,67];
 const notes:MidiNote[]=pitches.map((pitch,index)=>({id:`${id}-note-${index+1}`,pitch,startBeat:index,durationBeats:.82,velocity:index%4===0?.82:.68}));
 return {id,name:'MIDI Pattern 01',startBeat:Math.max(0,startBeat),lengthBeats:16,notes};
}

/** Select the sample zone covering a note; otherwise use the closest root-note zone. */
export function selectMidiSampleZone(zones:MidiSampleZone[],pitch:number):MidiSampleZone|undefined {
  if(!zones.length)return undefined;
  const safe=Math.max(0,Math.min(127,Math.round(pitch)));
  return zones.find(zone=>safe>=zone.lowNote&&safe<=zone.highNote) ??
    zones.reduce((best,zone)=>Math.abs(zone.rootNote-safe)<Math.abs(best.rootNote-safe)?zone:best);
}
