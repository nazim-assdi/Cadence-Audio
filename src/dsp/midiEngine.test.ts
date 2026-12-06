import test from 'node:test';import assert from 'node:assert/strict';
import {createStarterMidiClip,midiNoteToFrequency,quantizeMidiBeat,selectMidiSampleZone} from './midiEngine';
test('MIDI pitch maps A4 to 440 Hz',()=>{assert.equal(midiNoteToFrequency(69),440);assert.ok(Math.abs(midiNoteToFrequency(81)-880)<1e-8);assert.equal(midiNoteToFrequency(200),midiNoteToFrequency(127));});
test('MIDI beat quantization snaps to sixteenths',()=>{assert.equal(quantizeMidiBeat(1.13),1.25);assert.equal(quantizeMidiBeat(-2),0);});
test('starter MIDI clip contains editable events across four bars',()=>{const c=createStarterMidiClip('test',8);assert.equal(c.startBeat,8);assert.equal(c.lengthBeats,16);assert.equal(c.notes.length,16);assert.ok(c.notes.every(n=>n.pitch>=0&&n.pitch<=127));assert.ok(c.notes.every(n=>n.startBeat+n.durationBeats<=c.lengthBeats));});

test('sample zones resolve by key range and fall back to the nearest root note',()=>{
 const zones=[
  {id:'low',name:'Low',sourceId:'low.wav',rootNote:48,lowNote:0,highNote:59,loop:false},
  {id:'high',name:'High',sourceId:'high.wav',rootNote:72,lowNote:60,highNote:127,loop:true},
 ];
 assert.equal(selectMidiSampleZone(zones,55)?.id,'low');
 assert.equal(selectMidiSampleZone(zones,84)?.id,'high');
 assert.equal(selectMidiSampleZone([],60),undefined);
});

test('velocity layers select the correct sample for the same key range',()=>{
 const zones=[
  {id:'soft',name:'Soft',sourceId:'soft.wav',rootNote:60,lowNote:48,highNote:72,lowVelocity:0,highVelocity:.49,loop:false},
  {id:'hard',name:'Hard',sourceId:'hard.wav',rootNote:60,lowNote:48,highNote:72,lowVelocity:.5,highVelocity:1,loop:false},
 ];
 assert.equal(selectMidiSampleZone(zones,60,.2)?.id,'soft');
 assert.equal(selectMidiSampleZone(zones,60,.9)?.id,'hard');
 assert.equal(selectMidiSampleZone(zones,60,.5)?.id,'hard');
});

import {MidiSampleRoundRobin,inferMidiRootNoteFromFilename} from './midiEngine';
test('sample-bank filename root parser uses the Piano Roll octave convention',()=>{
 assert.equal(inferMidiRootNoteFromFilename('Violin_C3_soft.wav'),48);
 assert.equal(inferMidiRootNoteFromFilename('Piano_F#4_RR2.wav'),66);
 assert.equal(inferMidiRootNoteFromFilename('Cello_Bb2.wav'),46);
 assert.equal(inferMidiRootNoteFromFilename('unknown.wav',57),57);
});
test('round-robin groups cycle and reset independently for each key/velocity split',()=>{
 const zones=[
  {id:'rr-a',name:'A',sourceId:'a.wav',rootNote:60,lowNote:48,highNote:72,lowVelocity:0,highVelocity:1,roundRobinGroup:'violin-sustain',roundRobinOrder:1,loop:false},
  {id:'rr-b',name:'B',sourceId:'b.wav',rootNote:60,lowNote:48,highNote:72,lowVelocity:0,highVelocity:1,roundRobinGroup:'violin-sustain',roundRobinOrder:2,loop:false},
  {id:'soft',name:'Soft',sourceId:'soft.wav',rootNote:60,lowNote:48,highNote:72,lowVelocity:0,highVelocity:.49,roundRobinGroup:'violin-soft',roundRobinOrder:1,loop:false},
 ];
 const selector=new MidiSampleRoundRobin();
 assert.equal(selector.select(zones,60,.8)?.id,'rr-a');
 assert.equal(selector.select(zones,60,.8)?.id,'rr-b');
 assert.equal(selector.select(zones,60,.8)?.id,'rr-a');
 assert.equal(selector.select(zones,60,.2)?.id,'soft');
 selector.reset('violin-sustain');
 assert.equal(selector.select(zones,60,.8)?.id,'rr-a');
});

test('round-robin counters are isolated between separate instruments',()=>{
 const zones=[
  {id:'a1',name:'A1',sourceId:'a1.wav',rootNote:60,lowNote:48,highNote:72,lowVelocity:0,highVelocity:1,roundRobinGroup:'piano',roundRobinOrder:1,loop:false},
  {id:'a2',name:'A2',sourceId:'a2.wav',rootNote:60,lowNote:48,highNote:72,lowVelocity:0,highVelocity:1,roundRobinGroup:'piano',roundRobinOrder:2,loop:false},
 ];
 const selector=new MidiSampleRoundRobin();
 assert.equal(selector.select(zones,60,.8,'track-A')?.id,'a1');
 assert.equal(selector.select(zones,60,.8,'track-A')?.id,'a2');
 assert.equal(selector.select(zones,60,.8,'track-B')?.id,'a1');
 assert.equal(selector.select(zones,60,.8,'track-A')?.id,'a1');
});
