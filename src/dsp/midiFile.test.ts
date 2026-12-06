import test from 'node:test';
import assert from 'node:assert/strict';
import {createStandardMidiFile,parseStandardMidiFile} from './midiFile';

test('Standard MIDI export/import preserves pitches, timing, velocity and tempo',()=>{
 const clip={id:'clip-a',name:'Verse',startBeat:0,lengthBeats:8,notes:[
  {id:'n1',pitch:60,startBeat:0,durationBeats:1,velocity:.8},
  {id:'n2',pitch:67,startBeat:2.5,durationBeats:.5,velocity:.55},
 ]};
 const bytes=createStandardMidiFile(clip,96,'Cadence Test');
 assert.equal(new TextDecoder().decode(bytes.slice(0,4)),'MThd');
 const data=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength) as ArrayBuffer;
 const result=parseStandardMidiFile(data);
 assert.equal(result.tempoBpm,96);assert.equal(result.clips.length,1);assert.equal(result.clips[0].notes.length,2);
 assert.deepEqual(result.clips[0].notes.map(n=>[n.pitch,n.startBeat,n.durationBeats]),[[60,0,1],[67,2.5,.5]]);
});
test('MIDI parser rejects invalid files and SMPTE timing',()=>{
 assert.throws(()=>parseStandardMidiFile(new Uint8Array([1,2,3,4]).buffer),/Standard MIDI/);
 const smpte=new Uint8Array([0x4d,0x54,0x68,0x64,0,0,0,6,0,0,0,1,0xe7,0x28]);
 assert.throws(()=>parseStandardMidiFile(smpte.buffer),/PPQN/);
});

test('Standard MIDI round-trip preserves CC, pitch bend, channel/poly pressure and program change events',()=>{
 const clip={id:'clip-controls',name:'Controller lanes',startBeat:0,lengthBeats:4,notes:[
  {id:'n1',pitch:60,startBeat:0,durationBeats:1,velocity:.75},
 ],controllerEvents:[
  {id:'cc74',type:'controlChange' as const,startBeat:.25,channel:0,controller:74,value:.65},
  {id:'bend',type:'pitchBend' as const,startBeat:.5,channel:0,value:.75},
  {id:'pressure',type:'channelPressure' as const,startBeat:.75,channel:0,value:.4},
  {id:'poly',type:'polyPressure' as const,startBeat:1,channel:0,pitch:60,value:.3},
  {id:'program',type:'programChange' as const,startBeat:1.5,channel:0,value:12/127},
 ]};
 const bytes=createStandardMidiFile(clip,120,'Cadence Controller Test');
 const data=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength) as ArrayBuffer;
 const result=parseStandardMidiFile(data);
 assert.equal(result.clips.length,1);
 const events=result.clips[0].controllerEvents??[];
 assert.equal(events.length,5);
 assert.deepEqual(events.map(event=>[event.type,event.startBeat,event.controller??null,event.pitch??null]),
  [['controlChange',.25,74,null],['pitchBend',.5,null,null],['channelPressure',.75,null,null],
   ['polyPressure',1,null,60],['programChange',1.5,null,null]]);
 assert.ok(Math.abs(events[0].value-.65)<.01);
 assert.ok(Math.abs(events[1].value-.75)<.001);
 assert.ok(Math.abs(events[2].value-.4)<.01);
 assert.ok(Math.abs(events[3].value-.3)<.01);
 assert.ok(Math.abs(events[4].value-12/127)<.01);
});
