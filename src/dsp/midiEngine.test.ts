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
