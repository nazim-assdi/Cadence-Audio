# Native VST3 / Audio Unit hosting — engineering boundary

Cadence Audio currently runs its audio graph in Chromium Web Audio. This renderer cannot load native VST3 or Audio Unit binaries, execute plug-in DSP in a native real-time audio callback, or provide the host lifecycle required by either format.

## Required native host work

- A separate native audio-host process (not renderer-side dynamic loading).
- VST3 SDK integration for Windows/Linux and Audio Unit v2/v3 integration on macOS. AU is macOS-only.
- Audio/MIDI bus negotiation, sample-rate/block-size negotiation, parameter automation, latency compensation, state serialization, preset browsing, editor-window parenting, crash isolation and process restart.
- Bounded IPC/shared-memory audio transport with an explicit underrun policy; control IPC must never run on the real-time audio thread.
- Plug-in scan/cache database with architecture, vendor, version and validation status.
- Automated host validation using licensed test plug-ins and the relevant SDK validator.

## Why this is not marked implemented

No native host executable, SDK checkout, plug-in test binaries, macOS runner, or signed plug-in validation corpus is available in this repository's current build environment. A directory scanner or mock plug-in tile would not constitute hosting. The existing modular graph's vst3 node is only a project/UI model, not a running native plug-in instance.

## Suggested implementation sequence

1. Build a C++ host daemon against the Steinberg VST3 SDK; add a macOS-only AU adapter.
2. Define a versioned JSON control protocol and shared-memory audio ring buffers.
3. Add Electron main-process supervision and strict renderer IPC allowlists.
4. Integrate native plug-in instances into track and modular-graph routing with latency compensation.
5. Run the Steinberg validator plus a licensed third-party plug-in matrix on Windows/macOS/Linux, and publish per-format test results.

Until those steps pass, the product must display native VST3/AU hosting as unavailable.
