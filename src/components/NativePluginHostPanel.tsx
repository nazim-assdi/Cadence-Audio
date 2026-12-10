import {useMemo,useRef,useState} from 'react';
import {AudioWaveform,ArrowDown,ArrowUp,CheckCircle2,Cpu,RefreshCw,SlidersHorizontal,PlugZap,Unplug,Save,Trash2,Power,Clock3} from 'lucide-react';
import type {NativePluginSlot} from '../types/daw';

type PluginFormat='VST3'|'AU';
type NativePlugin={
 format:PluginFormat;name:string;vendor?:string;version?:string;path?:string;classId?:string;
 type?:number;subtype?:number;manufacturer?:number;category?:string;subCategories?:string[];instrument?:boolean;
};
type Parameter={id:number;title:string;unit?:string;value:number;minimum?:number;maximum?:number;stepCount?:number;automatable?:boolean;flags?:number;};
interface Props{
 rack:NativePluginSlot[];
 instrument?:NativePluginSlot;
 playheadSec:number;
 onRackChange:(rack:NativePluginSlot[])=>void;
 onInstrumentChange:(instrument:NativePluginSlot|undefined)=>void;
 onProcessAudioFile:(file:File,rack:NativePluginSlot[])=>Promise<void>;
 onRenderMidiInstrument:(instrument:NativePluginSlot)=>Promise<void>;
}
const makeInstanceId=()=>`cadence-plugin-${Date.now()}-${Math.floor(Math.random()*100000)}`;

export function NativePluginHostPanel({rack,instrument,playheadSec,onRackChange,onInstrumentChange,onProcessAudioFile,onRenderMidiInstrument}:Props){
 const bridge=window.cadenceDesktop;
 const [format,setFormat]=useState<PluginFormat>('VST3');
 const [plugins,setPlugins]=useState<NativePlugin[]>([]);
 const [activeId,setActiveId]=useState<string|null>(null);
 const [parameters,setParameters]=useState<Parameter[]>([]);
 const [status,setStatus]=useState('Scan installed plug-ins to begin.');
 const [busy,setBusy]=useState(false);
 const [renderBusy,setRenderBusy]=useState(false);
 const [showAutomation,setShowAutomation]=useState(false);
 const fileInput=useRef<HTMLInputElement|null>(null);
 const activeSlot=rack.find(slot=>slot.id===activeId)??(instrument?.id===activeId?instrument:null);
 const supported=Boolean(bridge?.nativePluginRequest);
 const isMac=bridge?.platform==='darwin';
 const subtitle=useMemo(()=>activeSlot
  ?activeSlot.format==='VST3'?'Steinberg VST 3 · isolated native instance':'Apple Audio Unit · native instance'
  :'Plugin instances are stored in the selected track rack.',[activeSlot]);

 const patchSlot=(id:string,patch:Partial<NativePluginSlot>)=>{
  if(instrument?.id===id){onInstrumentChange({...instrument,...patch});return;}
  onRackChange(rack.map(slot=>slot.id===id?{...slot,...patch}:slot));
 };
 const scan=async()=>{
  if(!bridge?.nativePluginRequest){setStatus('Native hosting is available only in the packaged desktop app.');return;}
  setBusy(true);setStatus('Scanning standard '+format+' locations…');
  try{
   const result=await bridge.nativePluginRequest({command:format==='VST3'?'scan-vst3':'scan-au'});
   const found=(result?.plugins||[]).map((item:any)=>({...item,format}));
   setPlugins(found);setStatus('Found '+found.length+' '+format+' plug-in(s).');
  }catch(error){setStatus(error instanceof Error?error.message:'Could not scan native plug-ins.');}
  finally{setBusy(false);}
 };
 const commandFor=(slot:NativePluginSlot,kind:'open'|'close'|'parameter'|'process')=>{
  if(slot.format==='VST3')return ({open:'open-vst3',close:'close-vst3',parameter:'set-vst3-parameter',process:'process-vst3'} as const)[kind];
  return ({open:'open-au',close:'close-au',parameter:'set-au-parameter',process:'process-au'} as const)[kind];
 };
 const openSlot=async(slot:NativePluginSlot)=>{
  if(!bridge?.nativePluginRequest)return;
  setBusy(true);setStatus('Loading '+slot.name+' into native plugin instance…');
  try{
   const args=slot.format==='VST3'
    ?{path:slot.path,classId:slot.classId,instanceId:slot.id}
    :{type:slot.componentType,subtype:slot.subtype,manufacturer:slot.manufacturer};
   const result=await bridge.nativePluginRequest({command:commandFor(slot,'open'),...args});
   if(slot.format==='VST3'&&(slot.componentState||slot.controllerState)){
    await bridge.nativePluginRequest({command:'set-state-vst3',instanceId:slot.id,
      componentState:slot.componentState??'',controllerState:slot.controllerState??''});
   }else if(slot.format==='AU'&&slot.componentState){
    await bridge.nativePluginRequest({command:'set-au-state',state:slot.componentState});
   }
   for(const [id,value] of Object.entries(slot.parameters??{})){
    await bridge.nativePluginRequest({command:commandFor(slot,'parameter'),instanceId:slot.id,id:Number(id),value});
   }
   const restoredParameters=(result?.parameters||[]).map((parameter:Parameter)=>({
    ...parameter,value:slot.parameters?.[String(parameter.id)]??parameter.value,
   }));
   setActiveId(slot.id);setParameters(restoredParameters);
   setStatus(slot.name+' loaded. Latency: '+(result?.latencySamples??slot.latencySamples??0)+' samples.');
  }catch(error){setStatus(error instanceof Error?error.message:'Could not load this plug-in.');}
  finally{setBusy(false);}
 };
 const addPlugin=async(plugin:NativePlugin)=>{
  if(!bridge?.nativePluginRequest)return;
  const id=makeInstanceId();
  const slot:NativePluginSlot={
   id,format:plugin.format,role:'effect',name:plugin.name,enabled:true,path:plugin.path,classId:plugin.classId,
   componentType:plugin.type,subtype:plugin.subtype,manufacturer:plugin.manufacturer,
   parameters:{},automation:{},latencySamples:0,tailSamples:0,
  };
  setBusy(true);setStatus('Loading '+plugin.name+' and adding it to this track…');
  try{
   const args=plugin.format==='VST3'
    ?{path:plugin.path,classId:plugin.classId,instanceId:id}
    :{type:plugin.type,subtype:plugin.subtype,manufacturer:plugin.manufacturer};
   const result=await bridge.nativePluginRequest({command:commandFor(slot,'open'),...args});
   let state:{componentState?:string;controllerState?:string}={};
   if(plugin.format==='VST3'){
    try{state=await bridge.nativePluginRequest({command:'get-state-vst3',instanceId:id});}
    catch{state={};}
   }else{
    const auState=await bridge.nativePluginRequest({command:'get-au-state'});
    if(auState?.available&&auState.state)state.componentState=auState.state;
   }
   const initialParameters=Object.fromEntries((result?.parameters??[]).map((parameter:Parameter)=>[String(parameter.id),parameter.value]));
   const added:NativePluginSlot={...slot,...state,parameters:initialParameters,
    latencySamples:result?.latencySamples??0,tailSamples:result?.tailSamples??0};
   if(plugin.format==='VST3'&&result?.instrument){
    const nativeInstrument:NativePluginSlot={...added,role:'instrument'};
    onInstrumentChange(nativeInstrument);setActiveId(id);setParameters(result?.parameters||[]);
    setStatus(plugin.name+' assigned as the selected MIDI track instrument.');
   }else{
    onRackChange([...rack,added]);setActiveId(id);setParameters(result?.parameters||[]);
    setStatus(plugin.name+' added to the track effect rack.');
   }
  }catch(error){setStatus(error instanceof Error?error.message:'Could not add plug-in.');}
  finally{setBusy(false);}
 };
 const closeActive=async()=>{
  if(!activeSlot||!bridge?.nativePluginRequest)return;
  try{await bridge.nativePluginRequest({command:commandFor(activeSlot,'close'),instanceId:activeSlot.id});}
  catch(error){setStatus(error instanceof Error?error.message:'Could not unload plugin instance.');}
  setActiveId(null);setParameters([]);setStatus('Native instance unloaded; the saved rack slot remains in the project.');
 };
 const removeSlot=async(slot:NativePluginSlot)=>{
  if(bridge?.nativePluginRequest){
   try{await bridge.nativePluginRequest({command:commandFor(slot,'close'),instanceId:slot.id});}catch{}
  }
  if(activeId===slot.id){setActiveId(null);setParameters([]);}
  if(instrument?.id===slot.id)onInstrumentChange(undefined);
  else onRackChange(rack.filter(item=>item.id!==slot.id));
 };
 const renderInstrument=async()=>{
  if(!instrument){setStatus('Assign a VST3 instrument to this MIDI track first.');return;}
  setRenderBusy(true);setStatus('Rendering MIDI notes through '+instrument.name+'…');
  try{await onRenderMidiInstrument(instrument);setStatus('Instrument MIDI render completed and added to the timeline.');}
  catch(error){setStatus(error instanceof Error?error.message:'MIDI instrument rendering failed.');}
  finally{setRenderBusy(false);}
 };
 const moveSlot=(id:string,delta:number)=>{
  const from=rack.findIndex(slot=>slot.id===id),to=from+delta;
  if(from<0||to<0||to>=rack.length)return;
  const next=[...rack];const [item]=next.splice(from,1);next.splice(to,0,item);onRackChange(next);
 };
 const setParameter=async(parameter:Parameter,next:number)=>{
  if(!activeSlot||!bridge?.nativePluginRequest)return;
  try{
   const result=await bridge.nativePluginRequest({command:commandFor(activeSlot,'parameter'),
    instanceId:activeSlot.id,id:parameter.id,value:next});
   const actual=Number(result?.value??next);
   setParameters(current=>current.map(item=>item.id===parameter.id?{...item,value:actual}:item));
   patchSlot(activeSlot.id,{parameters:{...(activeSlot.parameters??{}),[String(parameter.id)]:actual}});
  }catch(error){setStatus(error instanceof Error?error.message:'Plug-in parameter update failed.');}
 };
 const savePluginState=async()=>{
  if(!activeSlot||!bridge?.nativePluginRequest)return;
  try{
   if(activeSlot.format==='VST3'){
    const state=await bridge.nativePluginRequest({command:'get-state-vst3',instanceId:activeSlot.id});
    patchSlot(activeSlot.id,{componentState:state.componentState,controllerState:state.controllerState,
     latencySamples:state.latencySamples??activeSlot.latencySamples,tailSamples:state.tailSamples??activeSlot.tailSamples});
   }else{
    const state=await bridge.nativePluginRequest({command:'get-au-state'});
    if(!state?.available||!state.state)throw new Error('This Audio Unit does not expose a class-info state property.');
    patchSlot(activeSlot.id,{componentState:state.state});
   }
   setStatus('Native plug-in state saved into the Cadence project.');
  }catch(error){setStatus(error instanceof Error?error.message:'Could not save plug-in state.');}
 };
 const addAutomationPoint=(parameter:Parameter)=>{
  if(!activeSlot)return;
  if(activeSlot.format==='AU'||activeSlot.role==='instrument'){setStatus('Sample-accurate parameter automation currently applies to VST3 effect slots only.');return;}
  const key=String(parameter.id);
  const points=[...(activeSlot.automation?.[key]??[]),{
   id:'native-auto-'+Date.now(),timeSec:Math.max(0,playheadSec),value:Math.max(0,Math.min(1,parameter.value))
  }].sort((a,b)=>a.timeSec-b.timeSec);
  patchSlot(activeSlot.id,{automation:{...(activeSlot.automation??{}),[key]:points}});
  setStatus('Automation point added at '+playheadSec.toFixed(2)+' seconds.');
 };
 const removeAutomationPoint=(parameterId:number,keyframeId:string)=>{
  if(!activeSlot)return;
  const key=String(parameterId);
  const points=(activeSlot.automation?.[key]??[]).filter(point=>point.id!==keyframeId);
  patchSlot(activeSlot.id,{automation:{...(activeSlot.automation??{}),[key]:points}});
 };
 const processFile=async(file:File)=>{
  if(!rack.some(slot=>slot.enabled)){setStatus('Add and enable at least one plug-in in this track rack.');return;}
  setRenderBusy(true);setStatus('Processing '+file.name+' through the enabled rack in order…');
  try{await onProcessAudioFile(file,rack);setStatus('Rack render completed and added as a new timeline clip.');}
  catch(error){setStatus(error instanceof Error?error.message:'Native rack render failed.');}
  finally{setRenderBusy(false);}
 };

 return <section className="flex-1 min-h-0 overflow-auto bg-[#282C25] p-5 text-[#E8E5D9]">
  <div className="mx-auto max-w-6xl space-y-4">
   <header className="flex flex-wrap items-start justify-between gap-3">
    <div><span className="studio-eyebrow">NATIVE EXTENSIONS</span><h1 className="mt-1 text-lg font-semibold">Native Plugin Host & Rack</h1>
     <p className="mt-1 text-xs text-[#A9AA9D]">Per-track VST3/AU effect rack plus VST3 MIDI instrument rendering · saved with the project</p></div>
    <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#30342D] p-1">
     <button type="button" onClick={()=>{setFormat('VST3');setPlugins([]);}} className={'rounded-md px-3 py-2 text-xs '+(format==='VST3'?'bg-[#B8794B] text-[#201A14]':'text-[#C8C8BC]')}>VST3</button>
     <button type="button" disabled={!isMac} onClick={()=>{setFormat('AU');setPlugins([]);}} className={'rounded-md px-3 py-2 text-xs '+(format==='AU'?'bg-[#B8794B] text-[#201A14]':'text-[#C8C8BC] disabled:opacity-30')}>Audio Unit</button>
    </div>
   </header>
   {!supported&&<div className="rounded-xl border border-amber-400/25 bg-amber-400/[0.06] p-3 text-xs text-amber-100">Native helper executable not detected. Build the desktop app with the native/plugin-host CMake target. Web preview cannot load native plug-in binaries.</div>}
   <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_1.15fr]">
    <section className="studio-panel min-h-72 p-4">
     <div className="mb-3 flex items-center justify-between gap-2">
      <div className="flex items-center gap-2"><PlugZap className="h-4 w-4 text-[#D09A64]"/><div><p className="studio-eyebrow">PLUGIN BROWSER</p><h2 className="mt-1 text-sm font-semibold">Installed {format} modules</h2></div></div>
      <button type="button" onClick={()=>void scan()} disabled={!supported||busy||(format==='AU'&&!isMac)} className="rounded-lg border border-white/10 bg-[#30342D] px-3 py-2 text-xs text-[#E8E5D9] disabled:opacity-40"><RefreshCw className={'mr-1 inline h-3.5 w-3.5 '+(busy?'animate-spin':'')}/>Scan</button>
     </div>
     {plugins.length===0?<div className="flex min-h-40 flex-col items-center justify-center text-center text-[#93978A]"><Cpu className="h-7 w-7 opacity-60"/><p className="mt-2 text-xs">No scan results yet</p><p className="mt-1 max-w-xs text-[10px]">Scans the operating system's standard plug-in locations.</p></div>
      :<div className="max-h-[460px] space-y-1 overflow-auto">{plugins.map((plugin,index)=><div key={plugin.format==='VST3'?plugin.path+'-'+plugin.classId:index} className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#2B3028] p-2.5">
        <div className="min-w-0"><p className="truncate text-xs font-semibold">{plugin.name}</p><p className="truncate text-[10px] text-[#92968A]">{plugin.instrument?'Instrument':'Effect'} · {plugin.vendor||plugin.path||'Native plug-in'} {plugin.version?'· '+plugin.version:''}</p></div>
        <button type="button" disabled={busy} onClick={()=>void addPlugin(plugin)} className="shrink-0 rounded-md bg-[#B8794B] px-3 py-1.5 text-[10px] font-semibold text-[#201A14] disabled:opacity-40">{plugin.instrument?'Assign instrument':'Add to rack'}</button>
       </div>)}</div>}
    </section>
    <div className="space-y-4">
     <section className="studio-panel p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
       <div className="flex items-center gap-2"><Power className="h-4 w-4 text-[#D09A64]"/><div><p className="studio-eyebrow">TRACK INSERT CHAIN</p><h2 className="mt-1 text-sm font-semibold">Native plug-in rack</h2></div></div>
       <span className="text-[10px] text-[#96988C]">{rack.filter(slot=>slot.enabled).length}/{rack.length} enabled</span>
      </div>
      {instrument&&<div className={'mb-3 flex items-center gap-2 rounded-lg border p-2 '+(activeId===instrument.id?'border-[#B8794B]/60 bg-[#36392F]':'border-[#87B79A]/30 bg-[#2D332B]')}>
       <span className="rounded bg-[#87B79A]/15 px-2 py-1 text-[9px] text-[#A7D3B4]">MIDI INSTRUMENT</span>
       <button type="button" onClick={()=>void openSlot(instrument)} className="min-w-0 flex-1 text-left"><p className="truncate text-xs font-semibold">{instrument.name}</p><p className="text-[9px] text-[#909588]">VST3 instrument · {instrument.latencySamples??0} samples latency</p></button>
       <button type="button" onClick={()=>void renderInstrument()} disabled={renderBusy} className="rounded-md bg-[#B8794B] px-2 py-1.5 text-[10px] font-semibold text-[#201A14] disabled:opacity-40">Render MIDI</button>
       <button type="button" onClick={()=>void removeSlot(instrument)} title="Remove instrument" className="rounded p-1 text-rose-300"><Trash2 className="h-3.5 w-3.5"/></button>
      </div>}
      {rack.length===0&&!instrument?<p className="rounded-lg border border-dashed border-white/10 p-5 text-center text-xs text-[#92968A]">Scan a format and add native effects or a VST3 instrument.</p>
       :<div className="space-y-1.5">{rack.map((slot,index)=><div key={slot.id} className={'flex items-center gap-2 rounded-lg border p-2 '+(activeId===slot.id?'border-[#B8794B]/60 bg-[#36392F]':'border-white/[0.07] bg-[#2A2E27]')}>
        <span className="w-5 text-center text-[10px] text-[#808679]">{index+1}</span>
        <button type="button" onClick={()=>onRackChange(rack.map(item=>item.id===slot.id?{...item,enabled:!item.enabled}:item))} title={slot.enabled?'Bypass insert':'Enable insert'} className={'rounded p-1 '+(slot.enabled?'text-[#9EC5A8]':'text-[#82877C]')}><Power className="h-3.5 w-3.5"/></button>
        <button type="button" onClick={()=>void openSlot(slot)} className="min-w-0 flex-1 text-left"><p className="truncate text-xs font-semibold">{slot.name}</p><p className="text-[9px] text-[#909588]">{slot.format} · {slot.latencySamples??0} samples latency · {Object.values(slot.automation??{}).reduce((sum,points)=>sum+points.length,0)} automation points</p></button>
        <button type="button" onClick={()=>moveSlot(slot.id,-1)} disabled={index===0} title="Move up" className="rounded p-1 text-[#AEB2A5] disabled:opacity-20"><ArrowUp className="h-3.5 w-3.5"/></button>
        <button type="button" onClick={()=>moveSlot(slot.id,1)} disabled={index===rack.length-1} title="Move down" className="rounded p-1 text-[#AEB2A5] disabled:opacity-20"><ArrowDown className="h-3.5 w-3.5"/></button>
        <button type="button" onClick={()=>void removeSlot(slot)} title="Remove from rack" className="rounded p-1 text-rose-300 hover:bg-rose-400/10"><Trash2 className="h-3.5 w-3.5"/></button>
       </div>)}</div>}
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/[0.08] pt-3">
       <input ref={fileInput} type="file" accept="audio/*,.wav,.mp3,.flac,.ogg,.aif,.aiff" className="hidden" onChange={event=>{const file=event.target.files?.[0];if(file)void processFile(file);event.target.value='';}}/>
       <button type="button" onClick={()=>fileInput.current?.click()} disabled={!rack.some(slot=>slot.enabled)||renderBusy} className="rounded-lg bg-[#B8794B] px-3 py-2 text-xs font-semibold text-[#201A14] disabled:opacity-40"><AudioWaveform className="mr-1 inline h-3.5 w-3.5"/>Apply rack to audio file</button>
       <span className="text-[10px] text-[#909588]">Renders enabled slots in chain order</span>
      </div>
     </section>
     <section className="studio-panel min-h-72 p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
       <div className="flex min-w-0 items-center gap-2"><SlidersHorizontal className="h-4 w-4 text-[#D09A64]"/><div className="min-w-0"><p className="studio-eyebrow">PLUGIN INSTANCE</p><h2 className="mt-1 truncate text-sm font-semibold">{activeSlot?.name||'Choose a rack slot'}</h2></div></div>
       {activeSlot&&<div className="flex items-center gap-1">
        <button type="button" onClick={()=>void savePluginState()} title="Save native plug-in state" className="rounded-lg border border-white/10 p-2 text-[#B8B7AA]"><Save className="h-4 w-4"/></button>
        <button type="button" onClick={()=>void closeActive()} title="Unload native instance" className="rounded-lg border border-white/10 p-2 text-[#B8B7AA]"><Unplug className="h-4 w-4"/></button>
       </div>}
      </div>
      <p className="mb-3 text-[10px] text-[#96988C]">{subtitle}</p>
      {!activeSlot?<div className="flex min-h-36 items-center justify-center text-center text-[11px] text-[#858A7D]">Choose a rack slot to load its native parameter editor</div>
       :parameters.length===0?<p className="text-xs text-[#A5A79B]">This plug-in did not expose host parameters.</p>
       :<div className="max-h-[360px] space-y-3 overflow-auto pr-1">{parameters.map(param=>{
        const min=activeSlot.format==='AU'?(param.minimum??0):0;
        const max=activeSlot.format==='AU'?(param.maximum??1):1;
        const points=activeSlot.automation?.[String(param.id)]??[];
        return <div key={param.id} className="rounded-lg border border-white/[0.05] bg-[#292D26] p-2">
         <label className="block"><span className="mb-1 flex items-center justify-between gap-2 text-[10px] text-[#C9C9BE]"><span className="truncate">{param.title||'Parameter '+param.id}</span><span className="shrink-0 font-mono text-[#D9B28E]">{Number(param.value).toFixed(3)} {param.unit||''}</span></span><input type="range" min={min} max={max} step={activeSlot.format==='VST3'?1/1000:Math.max((max-min)/1000,.000001)} value={Math.min(max,Math.max(min,param.value))} onChange={event=>void setParameter(param,Number(event.target.value))} className="studio-slider w-full"/></label>
         <div className="mt-1 flex flex-wrap items-center justify-between gap-2"><button type="button" onClick={()=>addAutomationPoint(param)} className="text-[9px] text-[#D4A174] hover:underline"><Clock3 className="mr-1 inline h-3 w-3"/>Add point at playhead</button><span className="text-[9px] text-[#92968A]">{points.length} point(s)</span></div>
         {showAutomation&&points.map(point=><div key={point.id} className="mt-1 flex items-center justify-between text-[9px] text-[#9FA295]"><span>{point.timeSec.toFixed(2)}s · {point.value.toFixed(3)}</span><button type="button" onClick={()=>removeAutomationPoint(param.id,point.id)} className="text-rose-300">Remove</button></div>)}
        </div>;
       })}</div>}
      {activeSlot&&<div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] pt-3">
       <button type="button" onClick={()=>setShowAutomation(value=>!value)} className="text-[10px] text-[#D4A174]">{showAutomation?'Hide':'Show'} automation points</button>
       <span className="text-[9px] text-[#909588]">State saved in project on save</span>
      </div>}
      <p className="mt-3 text-[10px] leading-relaxed text-[#94988B]">Audio effects render as an offline insert chain. VST3 instruments can render this track's Piano Roll MIDI to audio. Native vendor editor windows and live, low-latency playback inserts are not yet enabled; generic parameters are used where available.</p>
     </section>
    </div>
   </div>
   <div className="flex items-start gap-2 rounded-lg border border-white/[0.07] bg-[#30342D]/70 p-3 text-[10px] text-[#A6A89D]"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#87B79A]"/><span>{status}</span></div>
  </div>
 </section>;
}
