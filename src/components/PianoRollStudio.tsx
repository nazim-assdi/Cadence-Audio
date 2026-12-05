import {useEffect,useMemo,useRef,useState,type PointerEvent as ReactPointerEvent} from 'react';
import {AudioLines,Copy,Plus,Trash2,Volume2} from 'lucide-react';
import type {MidiClip,MidiInstrumentState,MidiNote,Track} from '../types/daw';
import {createStarterMidiClip,DEFAULT_MIDI_INSTRUMENT,quantizeMidiBeat} from '../dsp/midiEngine';
interface Props {
 bpm:number;tracks:Track[];selectedTrackId:string;playheadSec:number;
 onSelectTrack:(id:string)=>void;onAddMidiTrack:()=>void;
 onUpdateMidiClips:(id:string,clips:MidiClip[])=>void;
 onUpdateInstrument:(id:string,instrument:MidiInstrumentState)=>void;
 onPreviewNote:(id:string,pitch:number)=>void;
}
const LOW=36,HIGH=83,ROW=18,KEYS=['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'];
const WAVES:MidiInstrumentState['waveform'][]=['sine','triangle','sawtooth','square'];
const noteName=(pitch:number)=>KEYS[pitch%12]+(Math.floor(pitch/12)-1);
const clampPitch=(n:number)=>Math.max(LOW,Math.min(HIGH,n));
export function PianoRollStudio({bpm,tracks,selectedTrackId,playheadSec,onSelectTrack,onAddMidiTrack,onUpdateMidiClips,onUpdateInstrument,onPreviewNote}:Props){
 const midiTracks=useMemo(()=>tracks.filter(t=>Boolean(t.instrument||t.midiClips?.length)),[tracks]);
 const track=midiTracks.find(t=>t.id===selectedTrackId)||midiTracks[0]||null;
 const clips=track?.midiClips||[];
 const [clipId,setClipId]=useState(''),[noteId,setNoteId]=useState<string|null>(null),[draft,setDraft]=useState<MidiNote[]>([]);
 const grid=useRef<HTMLDivElement|null>(null);
 const drag=useRef<{pointerId:number;id:string;mode:'move'|'resize';x:number;y:number;start:number;duration:number;pitch:number;notes:MidiNote[]}|null>(null);
 const draftRef=useRef<MidiNote[]>([]);
 const clip=clips.find(c=>c.id===clipId)||clips[0]||null;
 const instrument=track?.instrument||DEFAULT_MIDI_INSTRUMENT;
 useEffect(()=>{if(!clips.some(c=>c.id===clipId)){setClipId(clips[0]?.id||'');setNoteId(null);}},[track?.id,clips,clipId]);
 useEffect(()=>{const next=clip?.notes||[];setDraft(next);draftRef.current=next;setNoteId(old=>next.some(n=>n.id===old)?old:null);},[clip?.id,clip?.notes]);
 const updateNotes=(next:MidiNote[])=>{if(!track||!clip)return;draftRef.current=next;setDraft(next);onUpdateMidiClips(track.id,clips.map(c=>c.id===clip.id?{...c,notes:next}:c));};
 const addClip=()=>{if(!track)return;const start=clips.reduce((m,c)=>Math.max(m,c.startBeat+c.lengthBeats),0);const next=createStarterMidiClip('midi-'+Date.now(),start);onUpdateMidiClips(track.id,[...clips,next]);setClipId(next.id);};
 const addNote=(e:ReactPointerEvent<HTMLDivElement>)=>{
  if(!track||!clip||!grid.current)return;const r=grid.current.getBoundingClientRect();
  const beat=quantizeMidiBeat((e.clientX-r.left)/r.width*clip.lengthBeats,.25);
  const pitch=clampPitch(HIGH-Math.floor((e.clientY-r.top)/ROW));
  const item:MidiNote={id:'note-'+Date.now()+'-'+draft.length,pitch,startBeat:Math.min(clip.lengthBeats-.25,beat),durationBeats:1,velocity:.76};
  updateNotes([...draft,item]);setNoteId(item.id);
 };
 const pointerDown=(e:ReactPointerEvent<HTMLDivElement>)=>{
  if(!clip)return;const target=e.target as HTMLElement;const el=target.closest<HTMLElement>('[data-midi-note]');
  if(!el){addNote(e);return;}const id=el.dataset.noteId,item=draft.find(n=>n.id===id);if(!item||!grid.current)return;
  e.preventDefault();e.stopPropagation();grid.current.setPointerCapture(e.pointerId);
  drag.current={pointerId:e.pointerId,id:item.id,mode:target.closest('[data-resize]')?'resize':'move',x:e.clientX,y:e.clientY,start:item.startBeat,duration:item.durationBeats,pitch:item.pitch,notes:[...draft]};
  setNoteId(item.id);
 };
 const pointerMove=(e:ReactPointerEvent<HTMLDivElement>)=>{
  const d=drag.current;if(!d||d.pointerId!==e.pointerId||!clip||!grid.current)return;
  const r=grid.current.getBoundingClientRect(),delta=Math.round(((e.clientX-d.x)/r.width*clip.lengthBeats)/.25)*.25,pitchDelta=-Math.round((e.clientY-d.y)/ROW);
  const next=d.notes.map(n=>n.id!==d.id?n:d.mode==='resize'
   ?{...n,durationBeats:Math.max(.25,Math.min(clip.lengthBeats-d.start,quantizeMidiBeat(d.duration+delta,.25)))}
   :{...n,startBeat:Math.max(0,Math.min(clip.lengthBeats-n.durationBeats,quantizeMidiBeat(d.start+delta,.25))),pitch:clampPitch(d.pitch+pitchDelta)});
  draftRef.current=next;setDraft(next);
 };
 const pointerUp=(e:ReactPointerEvent<HTMLDivElement>)=>{const d=drag.current;if(!d||d.pointerId!==e.pointerId)return;drag.current=null;updateNotes(draftRef.current);};
 const selected=draft.find(n=>n.id===noteId)||null;
 const instrumentPatch=(patch:Partial<MidiInstrumentState>)=>{if(track)onUpdateInstrument(track.id,{...instrument,...patch});};
 const playhead=((playheadSec*bpm/60-(clip?.startBeat||0))/(clip?.lengthBeats||16))*100;
 return <section className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[#282C25]">
  <div className="studio-modulebar shrink-0"><div className="min-w-0"><span className="studio-eyebrow">COMPOSITION · MIDI</span><h1 className="mt-1 font-display text-sm font-semibold text-[#E8E5D9]">Piano Roll & Instrument</h1><p className="mt-1 text-[11px] text-[#B8B7AA]">Native MIDI note events are saved with the project and played through the track FX chain</p></div>
   <div className="flex flex-wrap items-center gap-2"><select aria-label="MIDI track" value={track?.id||''} onChange={e=>onSelectTrack(e.target.value)} className="max-w-52 rounded-lg border border-white/10 bg-[#2D312A] px-3 py-2 text-xs text-[#E8E5D9]">{midiTracks.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select>
    <button type="button" onClick={onAddMidiTrack} className="rounded-lg border border-[#D09A64]/35 bg-[#D09A64]/10 px-3 py-2 text-xs font-semibold text-[#E7BD91]"><Plus className="mr-1 inline h-3.5 w-3.5"/>Add MIDI Track</button>
    <button type="button" disabled={!track} onClick={addClip} className="rounded-lg bg-[#B8794B] px-3 py-2 text-xs font-semibold text-[#201A14] disabled:opacity-40"><Plus className="mr-1 inline h-3.5 w-3.5"/>New 4-Bar Clip</button>
   </div>
  </div>
  {!track?<div className="flex flex-1 items-center justify-center p-8"><div className="studio-panel max-w-md p-8 text-center"><AudioLines className="mx-auto h-8 w-8 text-[#D09A64]"/><h2 className="mt-3 text-sm font-semibold">Start a MIDI instrument track</h2><p className="mt-2 text-xs text-[#B8B7AA]">Create a native MIDI track with editable note events and an instrument voice.</p><button type="button" onClick={onAddMidiTrack} className="mt-5 rounded-lg bg-[#B8794B] px-4 py-2.5 text-xs font-semibold text-[#201A14]">Create MIDI Track</button></div></div>
  :!clip?<div className="flex flex-1 items-center justify-center"><div className="studio-panel p-8 text-center"><h2 className="text-sm font-semibold">No MIDI clips on this track</h2><button type="button" onClick={addClip} className="mt-4 rounded-lg bg-[#B8794B] px-4 py-2 text-xs font-semibold text-[#201A14]">Create four-bar clip</button></div></div>
  :<div className="flex-1 min-h-0 overflow-auto p-4">
   <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><div className="flex flex-wrap items-center gap-2"><span className="studio-state-chip is-live"><AudioLines className="h-3 w-3"/>MIDI TRACK</span><select value={clip.id} onChange={e=>{setClipId(e.target.value);setNoteId(null);}} className="rounded-lg border border-white/10 bg-[#30342D] px-3 py-2 text-xs">{clips.map(c=><option key={c.id} value={c.id}>{c.name} · Bar {Math.floor(c.startBeat/4)+1}</option>)}</select><span className="text-[10px] text-[#96988C]">{clip.lengthBeats/4} bars · {bpm} BPM · 1/16 grid</span></div><span className="text-[10px] text-[#B8B7AA]">Click grid: add · drag: move · right edge: resize · right-click: delete</span></div>
   <div className="flex min-w-[980px] rounded-xl border border-white/10 bg-[#30342D] p-2"><div className="w-12 shrink-0 pt-6">{Array.from({length:HIGH-LOW+1},(_,row)=>{const p=HIGH-row,black=[1,3,6,8,10].includes(p%12);return <button key={p} type="button" onClick={()=>onPreviewNote(track.id,p)} title={'Preview '+noteName(p)} className={'flex w-full items-center justify-center border-b border-white/[0.05] text-[8px] font-mono '+(black?'bg-[#252922] text-[#B8B7AA]':'bg-[#444A40] text-[#E8E5D9]')} style={{height:ROW}}>{p%12===0?noteName(p):''}</button>;})}</div>
    <div className="min-w-0 flex-1"><div className="grid h-6" style={{gridTemplateColumns:'repeat('+(clip.lengthBeats/4)+',minmax(0,1fr))'}}>{Array.from({length:clip.lengthBeats/4},(_,i)=><div key={i} className="border-l border-white/15 pl-2 text-[9px] font-mono text-[#B8B7AA]">BAR {i+1}</div>)}</div>
     <div ref={grid} className="relative touch-none select-none overflow-hidden rounded-r-md border-l border-white/10" style={{height:ROW*(HIGH-LOW+1),backgroundColor:'#292E27',backgroundImage:'repeating-linear-gradient(to right,rgba(232,228,215,.06) 0,rgba(232,228,215,.06) 1px,transparent 1px,transparent calc(100% / 64)),repeating-linear-gradient(to right,rgba(208,154,100,.24) 0,rgba(208,154,100,.24) 1px,transparent 1px,transparent 25%)'}} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp}>
      {Array.from({length:HIGH-LOW+1},(_,row)=>{const p=HIGH-row,black=[1,3,6,8,10].includes(p%12);return <div key={p} className={'absolute inset-x-0 border-b border-white/[0.035] '+(black?'bg-black/[0.08]':'')} style={{top:row*ROW,height:ROW,pointerEvents:'none'}}/>;})}
      {draft.map(n=><button key={n.id} type="button" data-midi-note data-note-id={n.id} onContextMenu={e=>{e.preventDefault();updateNotes(draft.filter(v=>v.id!==n.id));setNoteId(null);}} title={noteName(n.pitch)+' · '+n.durationBeats+' beats · velocity '+Math.round(n.velocity*127)} className={'absolute z-10 flex items-center justify-between overflow-hidden rounded border px-1 text-[8px] font-semibold '+(selected?.id===n.id?'border-[#F4C89E] bg-[#C58C5A] text-[#241B13]':'border-[#7EBD9E] bg-[#5A9A78] text-[#102319]')} style={{left:(n.startBeat/clip.lengthBeats*100)+'%',top:(HIGH-n.pitch)*ROW+1,width:Math.max(1.6,n.durationBeats/clip.lengthBeats*100)+'%',height:ROW-2}}><span>{noteName(n.pitch)}</span><span data-resize className="absolute right-0 top-0 h-full w-2 cursor-ew-resize bg-black/15"/></button>)}
      {playhead>0&&playhead<100&&<div className="pointer-events-none absolute inset-y-0 z-20 w-px bg-[#F6E7D3]" style={{left:playhead+'%'}}/>}
     </div></div>
   </div>
   <div className="mt-3 grid grid-cols-1 gap-3 xl:grid-cols-[1.1fr_1fr]">
    <section className="studio-panel p-4"><div className="mb-3 flex items-center justify-between"><div><p className="studio-eyebrow">NOTE INSPECTOR</p><h2 className="mt-1 text-xs font-semibold text-[#E8E5D9]">Selected MIDI Event</h2></div><div className="flex gap-1"><button type="button" disabled={!selected} onClick={()=>selected&&updateNotes([...draft,{...selected,id:'note-'+Date.now(),startBeat:Math.min(clip.lengthBeats-selected.durationBeats,selected.startBeat+selected.durationBeats)}])} className="rounded-md border border-white/10 p-2 text-[#B8B7AA] disabled:opacity-30" title="Duplicate"><Copy className="h-3.5 w-3.5"/></button><button type="button" disabled={!selected} onClick={()=>{if(selected){updateNotes(draft.filter(n=>n.id!==selected.id));setNoteId(null);}}} className="rounded-md border border-white/10 p-2 text-rose-300 disabled:opacity-30" title="Delete"><Trash2 className="h-3.5 w-3.5"/></button></div></div>
     {selected?<div className="grid grid-cols-2 gap-3 text-[10px]"><div><label className="mb-1 block text-[#96988C]">Pitch</label><div className="rounded-md bg-[#2D312A] px-3 py-2 text-xs font-mono">{noteName(selected.pitch)} · MIDI {selected.pitch}</div></div><div><label className="mb-1 block text-[#96988C]">Start beat</label><div className="rounded-md bg-[#2D312A] px-3 py-2 text-xs font-mono">{selected.startBeat.toFixed(2)}</div></div><label className="space-y-1"><span className="block text-[#96988C]">Duration</span><input type="number" min=".25" max={clip.lengthBeats} step=".25" value={selected.durationBeats} onChange={e=>updateNotes(draft.map(n=>n.id===selected.id?{...n,durationBeats:Math.max(.25,Math.min(clip.lengthBeats-n.startBeat,Number(e.target.value)||.25))}:n))} className="w-full rounded-md px-2 py-2 text-xs"/></label><label className="space-y-1"><span className="block text-[#96988C]">Velocity · {Math.round(selected.velocity*127)}</span><input type="range" min="1" max="127" value={Math.round(selected.velocity*127)} onChange={e=>updateNotes(draft.map(n=>n.id===selected.id?{...n,velocity:Number(e.target.value)/127}:n))} className="studio-slider w-full"/></label></div>:<p className="text-[10px] text-[#96988C]">Select a note to edit its duration and velocity.</p>}
    </section>
    <section className="studio-panel p-4"><div className="mb-3 flex items-center gap-2"><Volume2 className="h-4 w-4 text-[#D09A64]"/><div><p className="studio-eyebrow">REAL-TIME INSTRUMENT</p><h2 className="mt-1 text-xs font-semibold text-[#E8E5D9]">Poly Synth Voice</h2></div></div>
     <div className="grid grid-cols-2 gap-3 text-[10px]">
      <label className="space-y-1"><span className="block text-[#96988C]">Oscillator</span><select value={instrument.waveform} onChange={e=>instrumentPatch({waveform:e.target.value as MidiInstrumentState['waveform']})} className="w-full rounded-md px-2 py-2 text-xs">{WAVES.map(w=><option key={w} value={w}>{w}</option>)}</select></label>
      <label className="space-y-1"><span className="block text-[#96988C]">Filter · {Math.round(instrument.cutoffHz)} Hz</span><input type="range" min="120" max="19000" step="10" value={instrument.cutoffHz} onChange={e=>instrumentPatch({cutoffHz:Number(e.target.value)})} className="studio-slider w-full"/></label>
      {(['attackMs','decayMs','releaseMs'] as const).map(key=><label key={key} className="space-y-1"><span className="block text-[#96988C]">{key.replace('Ms','')} · {instrument[key]} ms</span><input type="range" min="1" max={key==='attackMs'?1200:2400} value={instrument[key]} onChange={e=>instrumentPatch({[key]:Number(e.target.value)})} className="studio-slider w-full"/></label>)}
      <label className="space-y-1"><span className="block text-[#96988C]">Sustain · {Math.round(instrument.sustain*100)}%</span><input type="range" min="0" max="100" value={instrument.sustain*100} onChange={e=>instrumentPatch({sustain:Number(e.target.value)/100})} className="studio-slider w-full"/></label>
      <label className="space-y-1"><span className="block text-[#96988C]">Resonance · {instrument.resonance.toFixed(1)}</span><input type="range" min=".1" max="14" step=".1" value={instrument.resonance} onChange={e=>instrumentPatch({resonance:Number(e.target.value)})} className="studio-slider w-full"/></label>
      <label className="space-y-1"><span className="block text-[#96988C]">Detune · {instrument.detuneCents} cents</span><input type="range" min="0" max="30" value={instrument.detuneCents} onChange={e=>instrumentPatch({detuneCents:Number(e.target.value)})} className="studio-slider w-full"/></label>
      <label className="space-y-1"><span className="block text-[#96988C]">Second oscillator · {Math.round(instrument.secondOscillatorMix*100)}%</span><input type="range" min="0" max="100" value={instrument.secondOscillatorMix*100} onChange={e=>instrumentPatch({secondOscillatorMix:Number(e.target.value)/100})} className="studio-slider w-full"/></label>
     </div><p className="mt-3 text-[9px] text-[#96988C]">Local Web Audio poly synth with dual oscillators, ADSR, detune and resonant filtering. Not a sample-library or VST host.</p>
    </section>
   </div>
  </div>}
 </section>;
}
