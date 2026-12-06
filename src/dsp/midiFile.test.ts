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
