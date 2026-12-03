# Cadence Studio — Advanced FX Suite

Cadence Studio's Advanced FX tab exposes 48 track-level processors across the original creative suite, expanded DSP suite and the **Mastering, Restoration & Spatial Suite**. The track FX chain is available in realtime playback through an AudioWorklet, and the same settings remain available for offline selected-clip rendering.

## New restoration and mastering processors

1. **Sub-Harmonic Aligner** — searches a bounded delay range in the low-frequency stereo band and adjusts the low component toward better channel correlation.
2. **Spectral De-Clicker & De-Crackler** — adaptive short-window impulse repair for isolated ticks, pops and crackle-like transients. This is time-domain sample repair rather than a full STFT spectral interpolation system.
3. **Transient Modulator Matrix** — independent low, mid and high-band attack/sustain envelopes with two crossovers.
4. **Vocal Formant Shifter** — shifts vocal-formant emphasis regions to change timbral character while leaving the fundamental pitch detector untouched. It is a formant-color approximation, not a full LPC/phase-vocoder formant shifter.
5. **Ensemble & Chorus Modulator** — separate multi-voice modulated delay settings.
6. **Binaural / 360° Spatial Panner** — azimuth/elevation controls, interaural delay/level differences, distance gain and a far-ear head-shadow approximation. It outputs stereo binaural audio; it is not a full Ambisonics encoder/decoder or individualized HRTF renderer.
7. **Transient Clipper / Peak Limiter** — soft-knee transient clipping with an explicit peak ceiling.
8. **Dynamic Resonance Suppressor** — bounded dynamic attenuation across nine fixed resonance bands. The realtime path uses a lightweight sample-domain envelope detector; the offline path uses a more detailed band analysis.
9. **Spectral Gate** — four broad frequency regions with independent envelope gates and a shared threshold/reduction control.
10. **Phase Rotator** — cascaded first-order all-pass stages around an adjustable pivot frequency.
11. **Transient Clipper & Soft Saturation** — threshold-aware nonlinear saturation for transient density.
12. **Vocal Tuning & Melody Correction** — monophonic scale-aware pitch correction plus an editable eight-region manual pitch-offset lane. It is not a polyphonic note-separation or full Melodyne-style note editor.
13. **Multi-Mode Filter Sweep** — cyclic logarithmic low-pass, high-pass or band-pass frequency sweep.
14. **Harmonic Enhancer & Air Band** — high-band harmonic enrichment and air lift.
15. **Headphone Crossfeed** — filtered, slightly delayed opposite-channel blend for less hard-panned headphone imaging.
16. **Dynamic Transient Shaper** — envelope-adaptive attack/sustain shaping.

## Processing notes

- New controls are stored in each track's AdvancedFxState; older projects receive defaults through normalizeProjectFx().
- Advanced FX are inserted per track in the live playback graph using an AudioWorklet. Parameter changes are posted to the running worklet without restarting playback. Offline selected-clip rendering is still available.
- Stereo-only processors (sub-harmonic alignment, binaural panning and crossfeed) require a stereo buffer.
- The click repair and resonance suppression algorithms are intentionally lightweight, CPU-friendly approximations. Always audition the processed clip and adjust sensitivity/reduction conservatively on complex material.
- The eight-region manual pitch lane applies per-region cent offsets over the selected clip's timeline. It is not automatic note segmentation.
