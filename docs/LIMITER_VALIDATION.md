# Limiter validation protocol

## Independent in-repository reference checks

The test file `src/dsp/limiterRegression.test.ts` includes a test-only true-peak reference implemented as a 16x, 32-tap Blackman-windowed sinc interpolator. It does not import or call the production `BS1770LoudnessMeter` or `measureTruePeakDb`.

The test set exercises the five EBU Tech 3341 (November 2023) Table 1 signals 15–19:
- 0.5 amplitude sine at Fs/4, phase 0°
- 0.5 amplitude sine at Fs/4, phase 45°
- 0.5 amplitude sine at Fs/6, phase 60°
- 0.5 amplitude sine at Fs/8, phase 67.5°
- 1.41 amplitude sine at Fs/4, phase 45°

The raw signal measurements are checked against the published expected levels using the EBU tolerance of +0.2 / -0.4 dB. The same signals are then passed through the Cadence limiter and re-measured independently against a -1 dBTP ceiling. Additional near-Nyquist, stereo-asymmetric and end-of-buffer transient tests run at 44.1 and 96 kHz.

The mastering pass now applies a 0.25 dB residual safety margin when its internal post-limiter estimate exceeds the selected ceiling. This is conservative headroom for differences between the real-time limiter detector, production meter and the independent test reference.

## Scope and limits

These are independent, reproducible engineering regression checks aligned to EBU minimum true-peak test vectors, not an EBU certification or external laboratory report. Signals 20–23 and the complete EBU downloadable WAV corpus have not been imported and executed in this repository. No independent lab, hardware capture or third-party compliance report has been performed. A passing result here must not be described as formal conformance certification.

For final validation, run the official EBU Loudness Test Set v05 and the full Tech 3341 minimum test suite at each supported sample rate. Record the unrounded reference measurements and test environment in the release report.
