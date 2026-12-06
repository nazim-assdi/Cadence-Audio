import test from 'node:test';
import assert from 'node:assert/strict';
import { generateHarmonySequence } from './harmonyArchitect';
import { synthesizePolySynthBuffer } from './audioUtilities';

test('C major uplifting progression creates a familiar four-chord movement', () => {
  const result = generateHarmonySequence({
    key: 'C',
    scale: 'major',
    mood: 'uplifting',
    bars: 4,
    texture: 'chords',
  });

  assert.equal(result.keyLabel, 'C Major');
  assert.deepEqual(result.chords.map((chord) => chord.symbol), ['C', 'G', 'Am', 'F']);
  assert.deepEqual(result.chords.map((chord) => chord.roman), ['I', 'V', 'vi', 'IV']);
  assert.equal(result.chords.length, 4);
  assert.equal(result.notes.length, 12);
  assert.equal(Math.max(...result.notes.map((note) => note.step)), 48);
});

test('minor and dorian progressions stay inside their selected scale', () => {
  for (const scale of ['minor', 'dorian'] as const) {
    const result = generateHarmonySequence({
      key: 'D',
      scale,
      mood: 'cinematic',
      bars: 8,
      texture: 'full',
    });
    const intervals = scale === 'minor'
      ? [0, 2, 3, 5, 7, 8, 10]
      : [0, 2, 3, 5, 7, 9, 10];
    const tonic = 2;
    const allowed = new Set(intervals.map((interval) => (tonic + interval) % 12));

    assert.equal(result.chords.length, 8);
    assert.ok(result.notes.length > 8 * 3);
    for (const note of result.notes) {
      assert.ok(
        allowed.has(((note.midi % 12) + 12) % 12),
        `${scale} emitted out-of-scale MIDI note ${note.midi}`
      );
    }
  }
});

test('all textures create the expected note density across sixteen bars', () => {
  const build = (texture: 'chords' | 'arpeggio' | 'bass' | 'full') =>
    generateHarmonySequence({
      key: 'F#',
      scale: 'major',
      mood: 'ambient',
      bars: 16,
      texture,
    });

  const chords = build('chords');
  const arp = build('arpeggio');
  const bass = build('bass');
  const full = build('full');

  assert.equal(chords.notes.length, 16 * 3);
  assert.equal(arp.notes.length, 16 * 8);
  assert.equal(bass.notes.length, 16 * 2);
  assert.equal(full.notes.length, chords.notes.length + arp.notes.length);
  assert.ok(full.notes.every((note) => note.step >= 0 && note.step < 256));
});

test('progression output is deterministic for identical settings', () => {
  const options = {
    key: 'Bb' as const,
    scale: 'minor' as const,
    mood: 'dark' as const,
    bars: 8 as const,
    texture: 'arpeggio' as const,
  };
  assert.deepEqual(generateHarmonySequence(options), generateHarmonySequence(options));
});


test('poly synth renderer allocates audio for all generated bars', () => {
  const sequence = generateHarmonySequence({
    key: 'C',
    scale: 'major',
    mood: 'uplifting',
    bars: 4,
    texture: 'full',
  });
  const sampleRate = 8000;
  const rendered = synthesizePolySynthBuffer(
    sequence.notes,
    'triangle',
    120,
    sampleRate,
    3200,
    0.18
  );

  assert.equal(rendered.left.length, sampleRate * 8);
  assert.equal(rendered.right.length, rendered.left.length);
  assert.ok(rendered.left.some((sample) => Math.abs(sample) > 0.001));
});
