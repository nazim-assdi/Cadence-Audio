# Cadence Audio multisample bank

The MIDI instrument model stores sample zones within the project. Each zone has a source buffer, root key, calculated key range, velocity range, loop flag and optional round-robin group/order.

## Import

Use Piano Roll → Load Sample Bank to select multiple audio files together. Filenames containing a note token are interpreted as root notes; examples:
- `Violin_C3_sustain.wav` → C3
- `Piano_F#4_soft.wav` → F-sharp 4
- `Cello_Bb2.wav` → B-flat 2

The parser follows the Piano Roll's MIDI octave labels (C3 = MIDI 48). When a filename has no note token, the current root-note field is used.

For velocity layers, set Velocity Min/Max before importing. Add another sample at the same root with a different velocity range to create soft/hard layers. Samples with the same round-robin group, key split and velocity split rotate by their configured order. The counter is isolated per MIDI track and split and resets for offline renders. Each zone can be looped, edited or removed after import.

## Current scope

Imported audio assets are stored in the Cadence project archive, so the bank travels with the project. This is a user-buildable multisample bank foundation; Cadence does not ship a pre-licensed commercial instrument library. Automatic multi-root detection is filename-based rather than waveform pitch detection. The current sampler has a single round-robin group selector per zone and does not yet include round-robin randomization, release-trigger samples, key-switch articulation maps, per-zone envelopes/filters, velocity crossfade curves, sample start/end editing, or a dedicated soundfont/SFZ import engine.
