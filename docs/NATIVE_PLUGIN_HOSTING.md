# Cadence Audio native plugin hosting

## Implemented in the native helper

Cadence now has a separate C++ helper process that is built against Steinberg's VST3 SDK. Electron starts it only when the Native Plugins workspace is used. Requests use newline-delimited JSON over stdin/stdout; SDK diagnostics are routed to stderr, and the renderer reaches the helper only through a strict Electron IPC command allowlist.

### VST3 on Windows, Linux and macOS
- Scan standard VST3 module paths and list audio-effect classes with vendor, version, module path and class ID.
- Load a selected effect in an isolated native helper process, initialize its component/controller, negotiate a stereo 32-bit-float main input/output bus at 48 kHz, and read parameter metadata.
- Change normalized VST3 parameters.
- Process imported audio offline in native 512-frame audio blocks and add the rendered result as a new timeline clip.
- Closing the DAW process tears down the helper process.

The initial VST3 bridge deliberately supports one main stereo input bus and one main stereo output bus. It rejects unsupported bus layouts instead of pretending they work. The host currently targets audio effects; it does not host VST3 instruments/synths, MIDI event input, sidechains, arbitrary bus layouts or plug-in editor windows. VST3 state chunks, preset browsing, latency-compensated live track inserts and crash recovery/restart UI are not yet implemented.

### Audio Units on macOS
- Scan installed Audio Unit effects.
- Instantiate a selected Audio Unit, set a stereo Float32/48 kHz format, enumerate global parameters and set parameter values.
- Render audio blocks using the native Audio Unit render API and return the offline processed clip.

The AU implementation is macOS-only and has not been built or run on a physical macOS machine in this session. AUv3 extension workflows, instruments/music-device units, parameter scope selection, editor windows, state/preset handling and live low-latency inserts remain out of scope for this first bridge.

## Build

Run `npm run build:native` from the repository root. The build fetches the Steinberg SDK and nlohmann/json using CMake FetchContent. The resulting helper is placed in `native/bin` and packaged under the app's `resources/native` directory.

The desktop packaging scripts invoke this native build before electron-builder. CI has Windows, Linux and macOS native compile jobs; their results must be checked before describing the native helper as build-verified.

## Deliberate safety and support boundary

The renderer never loads a native binary or gets Node.js access. All native commands pass through the preload bridge, main-process sender validation and a fixed command allowlist. Plug-in scanning is limited to the OS standard paths; user-defined paths and a persistent plug-in scan database have not been added yet.

This is a first native audio-effect host stage, not full parity with a mature DAW plug-in system. In particular, the current workflow is offline render-to-track, not live real-time track insert processing.
