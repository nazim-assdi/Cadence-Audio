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
 assert.deepEqual([...aligned.left],[.1,.2,.3,.4,.5]);
 assert.deepEqual([...aligned.right],[-.1,-.2,-.3,-.4,-.5]);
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
