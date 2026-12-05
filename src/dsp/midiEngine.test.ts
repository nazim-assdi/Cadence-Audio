import test from 'node:test';import assert from 'node:assert/strict';
import {createStarterMidiClip,midiNoteToFrequency,quantizeMidiBeat} from './midiEngine';
test('MIDI pitch maps A4 to 440 Hz',()=>{assert.equal(midiNoteToFrequency(69),440);assert.ok(Math.abs(midiNoteToFrequency(81)-880)<1e-8);assert.equal(midiNoteToFrequency(200),midiNoteToFrequency(127));});
test('MIDI beat quantization snaps to sixteenths',()=>{assert.equal(quantizeMidiBeat(1.13),1.25);assert.equal(quantizeMidiBeat(-2),0);});
test('starter MIDI clip contains editable events across four bars',()=>{const c=createStarterMidiClip('test',8);assert.equal(c.startBeat,8);assert.equal(c.lengthBeats,16);assert.equal(c.notes.length,16);assert.ok(c.notes.every(n=>n.pitch>=0&&n.pitch<=127));assert.ok(c.notes.every(n=>n.startBeat+n.durationBeats<=c.lengthBeats));});
