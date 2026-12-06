import test from 'node:test';
import assert from 'node:assert/strict';
import {buildNativePluginAutomationEvents,compensatePluginLatency} from './nativePluginRack';
import {isDawProject} from './projectArchive';

test('native rack automation maps timeline keyframes to clip-relative sample offsets',()=>{
 const events=buildNativePluginAutomationEvents({
  '12':[
   {id:'a',timeSec:12.5,value:.25},
   {id:'b',timeSec:13,value:1.3},
   {id:'c',timeSec:11.9,value:.5},
  ],
  '7':[{id:'d',timeSec:12.5,value:-.2}],
 },12,2,48000);
 assert.deepEqual(events,[
  {id:7,sampleOffset:24000,value:0},
  {id:12,sampleOffset:24000,value:.25},
  {id:12,sampleOffset:48000,value:1},
 ]);
});

test('native rack automation ignores invalid ids, non-finite points and points outside the clip',()=>{
 const events=buildNativePluginAutomationEvents({
  bad:[{id:'x',timeSec:1,value:.5}],
  '2':[
   {id:'before',timeSec:-.1,value:.5},
   {id:'after',timeSec:2,value:.7},
   {id:'nan',timeSec:Number.NaN,value:.5},
  ],
 },0,2,48000);
 assert.deepEqual(events,[]);
});

test('latency compensation trims only the reported leading delay and preserves the flushed tail',()=>{
 const aligned=compensatePluginLatency(
  Float32Array.from([0,0,.1,.2,.3,.4,.5]),
  Float32Array.from([0,0,-.1,-.2,-.3,-.4,-.5]),
  2
 );
 for(const [index,value] of [.1,.2,.3,.4,.5].entries())assert.ok(Math.abs(aligned.left[index]-value)<1e-6);
 for(const [index,value] of [-.1,-.2,-.3,-.4,-.5].entries())assert.ok(Math.abs(aligned.right[index]-value)<1e-6);
});

test('Cadence project validator preserves a correctly shaped native insert rack',()=>{
 const project={name:'Rack test',master:{},tracks:[{
  id:'track-1',clips:[],nativePluginRack:[{
   id:'slot-1',format:'VST3',name:'Compressor',enabled:true,path:'C:/VST3/Compressor.vst3',
   classId:'001122',componentState:'AA==',controllerState:'AQ==',
   parameters:{'17':.75},latencySamples:64,tailSamples:2400,
   automation:{'17':[{id:'point-1',timeSec:1,value:.75}]},
  }],
 }]};
 assert.equal(isDawProject(project),true);
 project.tracks[0].nativePluginRack[0].format='VST2';
 assert.equal(isDawProject(project),false);
});

import {buildNativeMidiRenderPlan} from './nativePluginRack';
test('Piano Roll clips become correctly ordered VST3 MIDI note-on/off sample events',()=>{
 const plan=buildNativeMidiRenderPlan([
  {startBeat:0,notes:[
   {id:'n60',pitch:60,startBeat:0,durationBeats:1,velocity:.5},
   {id:'n64',pitch:64,startBeat:1,durationBeats:.5,velocity:127},
  ]},
  {startBeat:4,notes:[{id:'n67',pitch:67,startBeat:.25,durationBeats:.25,velocity:.75}]},
 ],120,48000,.25);
 assert.deepEqual(plan.events,[
  {type:'noteOn',pitch:60,velocity:.5,channel:0,noteId:1,sampleOffset:0},
  {type:'noteOff',pitch:60,velocity:0,channel:0,noteId:1,sampleOffset:24000},
  {type:'noteOn',pitch:64,velocity:1,channel:0,noteId:2,sampleOffset:24000},
  {type:'noteOff',pitch:64,velocity:0,channel:0,noteId:2,sampleOffset:36000},
  {type:'noteOn',pitch:67,velocity:.75,channel:0,noteId:3,sampleOffset:102000},
  {type:'noteOff',pitch:67,velocity:0,channel:0,noteId:3,sampleOffset:108000},
 ]);
 assert.equal(plan.frames,120000);
 assert.equal(plan.durationSec,2.5);
});
test('native MIDI render planner clamps extreme velocity and ignores invalid/negative events',()=>{
 const plan=buildNativeMidiRenderPlan([{startBeat:0,notes:[
  {id:'invalid',pitch:140,startBeat:-1,durationBeats:1,velocity:2},
  {id:'n61',pitch:61,startBeat:0,durationBeats:1,velocity:128},
  {id:'n62',pitch:62,startBeat:0,durationBeats:0,velocity:.4},
 ]}],120,48000);
 assert.equal(plan.events.length,2);
 assert.equal(plan.events[0].pitch,61);
 assert.equal(plan.events[0].velocity,1);
});

test('native MIDI schedule retains controller, pitch bend, aftertouch and program events',()=>{
 const plan=buildNativeMidiRenderPlan([{
  startBeat:0,notes:[{id:'n60',pitch:60,startBeat:0,durationBeats:1,velocity:.8}],
  controllerEvents:[
   {id:'cc',type:'controlChange',startBeat:.25,channel:1,controller:74,value:.6},
   {id:'bend',type:'pitchBend',startBeat:.5,channel:1,value:.75},
   {id:'pressure',type:'channelPressure',startBeat:.75,channel:1,value:.4},
   {id:'poly',type:'polyPressure',startBeat:.8,channel:1,pitch:60,value:.3},
   {id:'program',type:'programChange',startBeat:1,channel:1,value:.2},
  ],
 }],120,48000,.25);
 assert.deepEqual(plan.events.filter(event=>!event.type.startsWith('note')).map(event=>({
  type:event.type,channel:event.channel,controller:event.controller,pitch:event.pitch,value:event.value,sampleOffset:event.sampleOffset
 })),[
  {type:'controlChange',channel:1,controller:74,pitch:60,value:.6,sampleOffset:6000},
  {type:'pitchBend',channel:1,controller:undefined,pitch:60,value:.75,sampleOffset:12000},
  {type:'channelPressure',channel:1,controller:undefined,pitch:60,value:.4,sampleOffset:18000},
  {type:'polyPressure',channel:1,controller:undefined,pitch:60,value:.3,sampleOffset:19200},
  {type:'programChange',channel:1,controller:undefined,pitch:60,value:.2,sampleOffset:24000},
 ]);
});
