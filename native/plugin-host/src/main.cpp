#include <algorithm>
#include <cstdint>
#include <iostream>
#include <memory>
#include <map>
#include <unordered_map>
#include <stdexcept>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

#include "public.sdk/source/common/memorystream.h"
#include "public.sdk/source/vst/hosting/hostclasses.h"
#include "public.sdk/source/vst/hosting/module.h"
#include "public.sdk/source/vst/hosting/plugprovider.h"
#include "public.sdk/source/vst/hosting/processdata.h"
#include "public.sdk/source/vst/hosting/eventlist.h"
#include "public.sdk/source/vst/hosting/parameterchanges.h"
#include "pluginterfaces/vst/ivstaudioprocessor.h"
#include "pluginterfaces/vst/ivsteditcontroller.h"
#include "pluginterfaces/vst/ivstmidicontrollers.h"
#include "pluginterfaces/vst/ivstcomponent.h"
#include "pluginterfaces/vst/vstspeaker.h"
#include "public.sdk/source/vst/utility/stringconvert.h"

#ifdef CADENCE_HAS_AUDIO_UNIT
#include "au_host.h"
#endif

using json = nlohmann::json;
using namespace Steinberg;
using namespace Steinberg::Vst;

namespace {
const char* kBase64Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
std::string encodeBase64(const char* data, size_t length) {
  std::string output;
  output.reserve(((length + 2) / 3) * 4);
  for (size_t i = 0; i < length; i += 3) {
    const uint32_t a = static_cast<unsigned char>(data[i]);
    const uint32_t b = i + 1 < length ? static_cast<unsigned char>(data[i + 1]) : 0;
    const uint32_t d = i + 2 < length ? static_cast<unsigned char>(data[i + 2]) : 0;
    const uint32_t block = (a << 16) | (b << 8) | d;
    output.push_back(kBase64Alphabet[(block >> 18) & 63]);
    output.push_back(kBase64Alphabet[(block >> 12) & 63]);
    output.push_back(i + 1 < length ? kBase64Alphabet[(block >> 6) & 63] : '=');
    output.push_back(i + 2 < length ? kBase64Alphabet[block & 63] : '=');
  }
  return output;
}
std::vector<char> decodeBase64(const std::string& text) {
  static const std::string alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::vector<char> output;
  uint32_t buffer = 0;
  int bits = -8;
  for (unsigned char ch : text) {
    if (ch == '=') break;
    const auto position = alphabet.find(static_cast<char>(ch));
    if (position == std::string::npos) continue;
    buffer = (buffer << 6) | static_cast<uint32_t>(position);
    bits += 6;
    if (bits >= 0) {
      output.push_back(static_cast<char>((buffer >> bits) & 0xff));
      bits -= 8;
    }
  }
  return output;
}
}
namespace {
FUnknown* gHostContext = new HostApplication();

class Vst3Instance {
public:
  ~Vst3Instance() { close(); }

  void close() {
    if (processor) processor->setProcessing(false);
    if (component) component->setActive(false);
    processData.unprepare();
    pendingParameters.clear();
    midiMapping = nullptr;
    processor = nullptr;
    controller = nullptr;
    component = nullptr;
    provider = nullptr;
    PluginContextFactory::instance().setPluginContext(nullptr);
    module = nullptr;
    instrumentMode = false;
    samplePosition = 0;
    openedPath.clear();
    openedName.clear();
  }

  json scan() {
    json entries = json::array();
    for (const auto& path : VST3::Hosting::Module::getModulePaths()) {
      std::string error;
      auto loaded = VST3::Hosting::Module::create(path, error);
      if (!loaded) continue;
      auto factory = loaded->getFactory();
      factory.setHostContext(gHostContext);
      for (const auto& info : factory.classInfos()) {
        if (info.category() != kVstAudioEffectClass) continue;
        entries.push_back({
          {"path", path},
          {"classId", info.ID().toString()},
          {"name", info.name()},
          {"vendor", info.vendor()},
          {"version", info.version()},
          {"category", info.category()},
          {"subCategories", info.subCategories()},
          {"instrument", std::any_of(info.subCategories().begin(), info.subCategories().end(), [](const std::string& value) { return value.find("Instrument") != std::string::npos; })}
        });
      }
    }
    return entries;
  }

  json open(const std::string& path, const std::string& wantedClassId) {
    close();
    std::string error;
    module = VST3::Hosting::Module::create(path, error);
    if (!module) throw std::runtime_error("VST3 module load failed: " + error);
    auto factory = module->getFactory();
    factory.setHostContext(gHostContext);

    bool found = false;
    for (const auto& info : factory.classInfos()) {
      if (info.category() != kVstAudioEffectClass) continue;
      if (!wantedClassId.empty() && info.ID().toString() != wantedClassId) continue;
      instrumentMode = std::any_of(info.subCategories().begin(), info.subCategories().end(), [](const std::string& value) { return value.find("Instrument") != std::string::npos; });
      PluginContextFactory::instance().setPluginContext(gHostContext);
      provider = owned(new PlugProvider(factory, info, true));
      openedName = info.name();
      found = true;
      break;
    }
    if (!found) throw std::runtime_error("No matching VST3 audio-effect class was found.");
    if (!provider->initialize()) throw std::runtime_error("VST3 PlugProvider initialization failed.");

    component = provider->getComponentPtr();
    controller = provider->getControllerPtr();
    midiMapping = FUnknownPtr<IMidiMapping>(controller);
    processor = FUnknownPtr<IAudioProcessor>(component);
    if (!component || !processor) throw std::runtime_error("Plug-in does not expose IAudioProcessor.");

    const int32 inputs = component->getBusCount(kAudio, kInput);
    const int32 outputs = component->getBusCount(kAudio, kOutput);
    if ((!instrumentMode && inputs != 1) || outputs != 1)
      throw std::runtime_error("This host supports one stereo output bus and either one (effect) or subcategory-defined instrument routing.");

    BusInfo outputInfo{};
    if (component->getBusInfo(kAudio, kOutput, 0, outputInfo) != kResultTrue || outputInfo.busType != kMain)
      throw std::runtime_error("The VST3 plug-in does not expose a compatible main output bus.");
    BusInfo inputInfo{};
    if (!instrumentMode &&
        (component->getBusInfo(kAudio, kInput, 0, inputInfo) != kResultTrue || inputInfo.busType != kMain))
      throw std::runtime_error("The VST3 effect does not expose a compatible main input bus.");

    if (processor->canProcessSampleSize(kSample32) != kResultTrue)
      throw std::runtime_error("The VST3 plug-in does not support 32-bit float processing.");

    SpeakerArrangement inputArrangement = SpeakerArr::kStereo;
    SpeakerArrangement outputArrangement = SpeakerArr::kStereo;
    const auto arrangementResult = instrumentMode
      ? processor->setBusArrangements(nullptr, 0, &outputArrangement, 1)
      : processor->setBusArrangements(&inputArrangement, 1, &outputArrangement, 1);
    if (arrangementResult != kResultTrue)
      throw std::runtime_error("The VST3 plug-in rejected the requested stereo bus arrangement.");
    SpeakerArrangement negotiatedOutput = SpeakerArr::kEmpty;
    if (processor->getBusArrangement(kOutput, 0, negotiatedOutput) != kResultTrue ||
        negotiatedOutput != SpeakerArr::kStereo)
      throw std::runtime_error("The VST3 plug-in did not retain the requested stereo output layout.");
    if (!instrumentMode) {
      SpeakerArrangement negotiatedInput = SpeakerArr::kEmpty;
      if (processor->getBusArrangement(kInput, 0, negotiatedInput) != kResultTrue ||
          negotiatedInput != SpeakerArr::kStereo)
        throw std::runtime_error("The VST3 effect did not retain the requested stereo input layout.");
    }

    if (!processData.prepare(*component, kMaxBlock, kSample32) ||
        processData.numInputs != inputs || processData.numOutputs != 1 ||
        (!instrumentMode && processData.inputs[0].numChannels != 2) ||
        processData.outputs[0].numChannels != 2)
      throw std::runtime_error("Could not prepare the VST3 stereo processing buffers.");

    if ((!instrumentMode && component->activateBus(kAudio, kInput, 0, true) != kResultTrue) ||
        component->activateBus(kAudio, kOutput, 0, true) != kResultTrue)
      throw std::runtime_error("The VST3 plug-in could not activate its main audio buses.");
    const int32 eventInputs = component->getBusCount(kEvent, kInput);
    for (int32 i = 0; i < eventInputs; ++i)
      component->activateBus(kEvent, kInput, i, true);
    if (instrumentMode && eventInputs < 1)
      throw std::runtime_error("This VST3 instrument exposes no MIDI/event input bus.");

    processData.processMode = kOffline;
    processData.symbolicSampleSize = kSample32;
    processData.inputEvents = &events;
    processData.inputParameterChanges = &inputChanges;
    processData.outputParameterChanges = &outputChanges;
    processData.processContext = &processContext;

    processContext = {};
    processContext.sampleRate = kSampleRate;
    processContext.tempo = 120.0;
    processContext.timeSigNumerator = 4;
    processContext.timeSigDenominator = 4;
    processContext.state = ProcessContext::kTempoValid | ProcessContext::kTimeSigValid;

    ProcessSetup setup{};
    setup.processMode = kOffline;
    setup.symbolicSampleSize = kSample32;
    setup.maxSamplesPerBlock = kMaxBlock;
    setup.sampleRate = kSampleRate;
    if (processor->setupProcessing(setup) != kResultOk)
      throw std::runtime_error("VST3 setupProcessing failed.");
    if (component->setActive(true) != kResultOk)
      throw std::runtime_error("VST3 component activation failed.");
    if (processor->setProcessing(true) != kResultOk)
      throw std::runtime_error("VST3 setProcessing failed.");

    openedPath = path;
    return describe();
  }

  json describe() const {
    const uint32_t latency = processor ? processor->getLatencySamples() : 0;
    const uint32_t tail = processor ? processor->getTailSamples() : kNoTail;
    json result{
      {"format", "VST3"},
      {"instrument", instrumentMode},
      {"latencySamples", latency},
      {"tailSamples", tail},
      {"tailInfinite", tail == kInfiniteTail},
      {"tailSeconds", (tail == kInfiniteTail || tail == kNoTail) ? 0.0 : static_cast<double>(tail) / kSampleRate},
      {"path", openedPath},
      {"name", openedName},
      {"sampleRate", kSampleRate},
      {"maxBlockSize", kMaxBlock},
      {"processingMode", "native-offline-block"},
      {"parameters", json::array()},
      {"inputs", json::array()},
      {"outputs", json::array()}
    };
    if (component) {
      for (int32 dirIndex = 0; dirIndex < 2; ++dirIndex) {
        const auto direction = dirIndex == 0 ? kInput : kOutput;
        const int32 count = component->getBusCount(kAudio, direction);
        for (int32 i = 0; i < count; ++i) {
          BusInfo info{};
          if (component->getBusInfo(kAudio, direction, i, info) == kResultOk) {
            const auto name = StringConvert::convert(info.name, 128);
            result[dirIndex == 0 ? "inputs" : "outputs"].push_back({
              {"index", i}, {"name", name}, {"channels", info.channelCount}
            });
          }
        }
      }
    }
    if (controller) {
      const int32 count = controller->getParameterCount();
      for (int32 i = 0; i < count; ++i) {
        ParameterInfo info{};
        if (controller->getParameterInfo(i, info) != kResultOk) continue;
        result["parameters"].push_back({
          {"id", info.id},
          {"title", StringConvert::convert(info.title, 128)},
          {"unit", StringConvert::convert(info.units, 128)},
          {"value", controller->getParamNormalized(info.id)},
          {"stepCount", info.stepCount},
          {"automatable", (info.flags & ParameterInfo::kCanAutomate) != 0}
        });
      }
    }
    return result;
  }

  json setParameter(ParamID id, double value) {
    if (!controller) throw std::runtime_error("No VST3 plug-in is open.");
    const auto normalized = std::clamp(value, 0.0, 1.0);
    if (controller->setParamNormalized(id, normalized) != kResultOk)
      throw std::runtime_error("Plug-in rejected the parameter value.");
    pendingParameters[id] = normalized;
    return {{"id", id}, {"value", controller->getParamNormalized(id)}};
  }

  json processMidi(const json& request) {
    if (!processor || !component || !instrumentMode)
      throw std::runtime_error("The loaded VST3 instance is not a MIDI instrument.");
    const size_t frames = request.at("frames").get<size_t>();
    if (!frames || frames > static_cast<size_t>(kSampleRate))
      throw std::runtime_error("A MIDI instrument render request must contain 1..48000 frames.");
    const auto sourceEvents = request.value("events", json::array());
    json outputLeft = json::array(), outputRight = json::array();
    const double bpm = std::clamp(request.value("bpm", 120.0), 20.0, 300.0);
    processContext.tempo = bpm;
    for (size_t offset = 0; offset < frames; offset += kMaxBlock) {
      const size_t count = std::min(static_cast<size_t>(kMaxBlock), frames - offset);
      events.clear();
      inputChanges.clearQueue();
      for (const auto& midi : sourceEvents) {
        const auto absoluteOffset = midi.value("sampleOffset", static_cast<int64_t>(-1));
        if (absoluteOffset < static_cast<int64_t>(offset) ||
            absoluteOffset >= static_cast<int64_t>(offset + count)) continue;
        Event event{};
        event.sampleOffset = static_cast<int32>(absoluteOffset - static_cast<int64_t>(offset));
        const auto eventType = midi.value("type", std::string("noteOn"));
        const auto pitch = static_cast<int16>(std::clamp(midi.value("pitch", 60), 0, 127));
        const auto channel = static_cast<int16>(std::clamp(midi.value("channel", 0), 0, 15));
        const auto velocity = static_cast<float>(std::clamp(midi.value("velocity", 1.0), 0.0, 1.0));
        const auto noteId = midi.value("noteId", static_cast<int32>(pitch));
        if (eventType == "controlChange" || eventType == "pitchBend" ||
            eventType == "channelPressure" || eventType == "polyPressure" ||
            eventType == "programChange") {
          CtrlNumber controllerNumber = kCtrlModWheel;
          if (eventType == "controlChange")
            controllerNumber = static_cast<CtrlNumber>(std::clamp(midi.value("controller", 1), 0, 127));
          else if (eventType == "pitchBend") controllerNumber = kPitchBend;
          else if (eventType == "channelPressure") controllerNumber = kAfterTouch;
          else if (eventType == "polyPressure") controllerNumber = kCtrlPolyPressure;
          else if (eventType == "programChange") controllerNumber = kCtrlProgramChange;
          ParamID mappedParameter = 0;
          if (midiMapping && midiMapping->getMidiControllerAssignment(0, channel, controllerNumber, mappedParameter) == kResultTrue) {
            int32 queueIndex = -1;
            auto* queue = inputChanges.addParameterData(mappedParameter, queueIndex);
            if (queue) {
              int32 pointIndex = 0;
              const auto normalized = static_cast<ParamValue>(std::clamp(midi.value("value", static_cast<double>(velocity)), 0.0, 1.0));
              queue->addPoint(event.sampleOffset, normalized, pointIndex);
            }
          }
          continue;
        }
        if (eventType == "noteOff") {
          event.type = Event::kNoteOffEvent;
          event.noteOff.channel = channel;
          event.noteOff.pitch = pitch;
          event.noteOff.velocity = velocity;
          event.noteOff.noteId = noteId;
        } else {
          event.type = Event::kNoteOnEvent;
          event.noteOn.channel = channel;
          event.noteOn.pitch = pitch;
          event.noteOn.velocity = velocity;
          event.noteOn.tuning = 0.0f;
          event.noteOn.noteId = noteId;
        }
        events.addEvent(event);
      }
      for (const auto& parameter : pendingParameters) {
        int32 queueIndex = -1;
        auto* queue = inputChanges.addParameterData(parameter.first, queueIndex);
        if (queue) {
          int32 pointIndex = 0;
          queue->addPoint(0, parameter.second, pointIndex);
        }
      }
      const auto automation = request.value("automation", json::array());
      for (const auto& point : automation) {
        const auto absoluteOffset = point.value("sampleOffset", static_cast<int64_t>(-1));
        if (absoluteOffset < static_cast<int64_t>(offset) ||
            absoluteOffset >= static_cast<int64_t>(offset + count)) continue;
        int32 queueIndex = -1;
        auto* queue = inputChanges.addParameterData(point.at("id").get<ParamID>(), queueIndex);
        if (queue) {
          int32 pointIndex = 0;
          queue->addPoint(static_cast<int32>(absoluteOffset - static_cast<int64_t>(offset)),
            std::clamp(point.at("value").get<double>(), 0.0, 1.0), pointIndex);
        }
      }
      processData.numSamples = static_cast<int32>(count);
      for (int32 inputBus = 0; inputBus < processData.numInputs; ++inputBus)
        processData.inputs[inputBus].silenceFlags = instrumentMode ? UINT64_MAX : 0;
      processData.outputs[0].silenceFlags = 0;
      processContext.continousTimeSamples = samplePosition;
      processContext.projectTimeSamples = samplePosition;
      if (processor->process(processData) != kResultOk)
        throw std::runtime_error("VST3 instrument process failed.");
      samplePosition += static_cast<int64>(count);
      auto* outLeft = processData.outputs[0].channelBuffers32[0];
      auto* outRight = processData.outputs[0].channelBuffers32[1];
      for (size_t i = 0; i < count; ++i) {
        outputLeft.push_back(outLeft[i]);
        outputRight.push_back(outRight[i]);
      }
      events.clear();
      outputChanges.clearQueue();
    }
    pendingParameters.clear();
    return {
      {"left", outputLeft}, {"right", outputRight}, {"frames", frames},
      {"latencySamples", processor->getLatencySamples()},
      {"tailSamples", processor->getTailSamples()}
    };
  }

  json getState() {
    if (!component) throw std::runtime_error("No VST3 plug-in is open.");
    MemoryStream componentStream;
    if (component->getState(&componentStream) != kResultOk)
      throw std::runtime_error("VST3 component did not provide a state stream.");
    MemoryStream controllerStream;
    if (controller && controller->getState(&controllerStream) != kResultOk)
      throw std::runtime_error("VST3 controller did not provide a state stream.");
    const auto componentSize = static_cast<size_t>(componentStream.getSize());
    const auto controllerSize = static_cast<size_t>(controllerStream.getSize());
    return {
      {"componentState", encodeBase64(componentStream.getData(), componentSize)},
      {"controllerState", encodeBase64(controllerStream.getData(), controllerSize)},
      {"latencySamples", processor ? processor->getLatencySamples() : 0},
      {"tailSamples", processor ? processor->getTailSamples() : kNoTail}
    };
  }

  json setState(const json& request) {
    if (!component) throw std::runtime_error("No VST3 plug-in is open.");
    auto componentBytes = decodeBase64(request.value("componentState", std::string{}));
    auto controllerBytes = decodeBase64(request.value("controllerState", std::string{}));
    if (!componentBytes.empty()) {
      MemoryStream stream(componentBytes.data(), static_cast<TSize>(componentBytes.size()));
      if (component->setState(&stream) != kResultOk)
        throw std::runtime_error("VST3 component state restore failed.");
      if (controller) {
        MemoryStream controllerStream(componentBytes.data(), static_cast<TSize>(componentBytes.size()));
        if (controller->setComponentState(&controllerStream) != kResultOk)
          throw std::runtime_error("VST3 controller could not synchronize component state.");
      }
    }
    if (controller && !controllerBytes.empty()) {
      MemoryStream stream(controllerBytes.data(), static_cast<TSize>(controllerBytes.size()));
      if (controller->setState(&stream) != kResultOk)
        throw std::runtime_error("VST3 controller state restore failed.");
    }
    pendingParameters.clear();
    return describe();
  }

  json process(const json& request) {
    if (!processor || !component) throw std::runtime_error("No VST3 plug-in is open.");
    if (instrumentMode) throw std::runtime_error("This VST3 instance is an instrument; use render-midi-vst3 with MIDI events.");
    const auto& leftJson = request.at("left");
    const auto& rightJson = request.at("right");
    if (!leftJson.is_array() || !rightJson.is_array() || leftJson.size() != rightJson.size())
      throw std::runtime_error("Stereo input arrays must have equal lengths.");
    const size_t frames = leftJson.size();
    if (request.value("bypass", false)) {
      samplePosition += static_cast<int64>(frames);
      return {{"left", leftJson}, {"right", rightJson}, {"frames", frames}, {"bypassed", true}};
    }
    if (frames == 0 || frames > static_cast<size_t>(kSampleRate))
      throw std::runtime_error("A native render request must contain 1..48000 frames (one second max).");
    if (processData.numInputs < 1 || processData.numOutputs < 1)
      throw std::runtime_error("This host bridge currently requires an audio effect with input and output buses.");
    const auto inChannels = processData.inputs[0].numChannels;
    if (inChannels < 1) throw std::runtime_error("The plug-in has no active input channels.");

    json outputLeft = json::array(), outputRight = json::array();
    for (size_t offset = 0; offset < frames; offset += kMaxBlock) {
      const size_t count = std::min(static_cast<size_t>(kMaxBlock), frames - offset);
      std::vector<Sample32> left(count), right(count), silence(count, 0.0f);
      for (size_t i = 0; i < count; ++i) {
        left[i] = leftJson[offset + i].get<float>();
        right[i] = rightJson[offset + i].get<float>();
      }
      processData.setChannelBuffer(kInput, 0, 0, left.data());
      if (inChannels > 1) processData.setChannelBuffer(kInput, 0, 1, right.data());
      for (int32 ch = 2; ch < inChannels; ++ch)
        processData.setChannelBuffer(kInput, 0, ch, silence.data());

      processData.numSamples = static_cast<int32>(count);
      for (const auto& parameter : pendingParameters) {
        int32 queueIndex = -1;
        auto* queue = inputChanges.addParameterData(parameter.first, queueIndex);
        if (queue) {
          int32 pointIndex = 0;
          queue->addPoint(0, parameter.second, pointIndex);
        }
      }
      const auto automation = request.value("automation", json::array());
      for (const auto& point : automation) {
        const auto absoluteOffset = point.value("sampleOffset", static_cast<int64_t>(-1));
        if (absoluteOffset < static_cast<int64_t>(offset) ||
            absoluteOffset >= static_cast<int64_t>(offset + count)) continue;
        const auto parameterId = point.at("id").get<ParamID>();
        int32 queueIndex = -1;
        auto* queue = inputChanges.addParameterData(parameterId, queueIndex);
        if (queue) {
          int32 pointIndex = 0;
          const auto value = std::clamp(point.at("value").get<double>(), 0.0, 1.0);
          queue->addPoint(static_cast<int32>(absoluteOffset - static_cast<int64_t>(offset)), value, pointIndex);
        }
      }
      const auto midiEvents = request.value("events", json::array());
      for (const auto& midi : midiEvents) {
        const auto absoluteOffset = midi.value("sampleOffset", static_cast<int64_t>(-1));
        if (absoluteOffset < static_cast<int64_t>(offset) ||
            absoluteOffset >= static_cast<int64_t>(offset + count)) continue;
        Event event{};
        event.sampleOffset = static_cast<int32>(absoluteOffset - static_cast<int64_t>(offset));
        const auto eventType = midi.value("type", std::string("noteOn"));
        const auto pitch = static_cast<int16>(std::clamp(midi.value("pitch", 60), 0, 127));
        const auto channel = static_cast<int16>(std::clamp(midi.value("channel", 0), 0, 15));
        const auto velocity = static_cast<float>(std::clamp(midi.value("velocity", 1.0), 0.0, 1.0));
        const auto noteId = midi.value("noteId", static_cast<int32>(pitch));
        if (eventType == "noteOff") {
          event.type = Event::kNoteOffEvent;
          event.noteOff.channel = channel;
          event.noteOff.pitch = pitch;
          event.noteOff.velocity = velocity;
          event.noteOff.noteId = noteId;
        } else if (eventType == "polyPressure") {
          event.type = Event::kPolyPressureEvent;
          event.polyPressure.channel = channel;
          event.polyPressure.pitch = pitch;
          event.polyPressure.pressure = velocity;
          event.polyPressure.noteId = noteId;
        } else {
          event.type = Event::kNoteOnEvent;
          event.noteOn.channel = channel;
          event.noteOn.pitch = pitch;
          event.noteOn.velocity = velocity;
          event.noteOn.tuning = 0.0f;
          event.noteOn.noteId = noteId;
        }
        events.addEvent(event);
      }
      processData.inputs[0].silenceFlags = 0;
      processData.outputs[0].silenceFlags = 0;
      processContext.continousTimeSamples = samplePosition;
      processContext.projectTimeSamples = samplePosition;
      if (processor->process(processData) != kResultOk)
        throw std::runtime_error("VST3 IAudioProcessor::process failed.");
      samplePosition += static_cast<int64>(count);

      if (processData.numOutputs < 1 || processData.outputs[0].numChannels < 1)
        throw std::runtime_error("The plug-in produced no audio output.");
      auto* outLeft = processData.outputs[0].channelBuffers32[0];
      auto* outRight = processData.outputs[0].numChannels > 1
        ? processData.outputs[0].channelBuffers32[1] : outLeft;
      for (size_t i = 0; i < count; ++i) {
        outputLeft.push_back(outLeft[i]);
        outputRight.push_back(outRight[i]);
      }
      events.clear();
      inputChanges.clearQueue();
      outputChanges.clearQueue();
    }
    pendingParameters.clear();
    return {
      {"left", outputLeft}, {"right", outputRight}, {"frames", frames},
      {"latencySamples", processor->getLatencySamples()},
      {"tailSamples", processor->getTailSamples()}
    };
  }
private:
  static constexpr int32 kMaxBlock = 512;
  static constexpr double kSampleRate = 48000.0;
  int64 samplePosition = 0;
  VST3::Hosting::Module::Ptr module;
  IPtr<PlugProvider> provider;
  IPtr<IComponent> component;
  IPtr<IEditController> controller;
  FUnknownPtr<IMidiMapping> midiMapping;
  FUnknownPtr<IAudioProcessor> processor;
  HostProcessData processData;
  EventList events;
  ParameterChanges inputChanges, outputChanges;
  std::unordered_map<ParamID, ParamValue> pendingParameters;
  bool instrumentMode = false;
  ProcessContext processContext{};
  std::string openedPath, openedName;
};
} // namespace

json dispatch(std::map<std::string, std::unique_ptr<Vst3Instance>>& instances,
              Vst3Instance& scanner, const json& request) {
  const std::string command = request.value("command", "");
  const std::string instanceId = request.value("instanceId", std::string("cadence-default"));
  if (command == "scan-vst3") return {{"plugins", scanner.scan()}};
#ifdef CADENCE_HAS_AUDIO_UNIT
  if (command == "scan-au") return {{"plugins", cadenceScanAudioUnits()}};
  if (command == "open-au") return cadenceOpenAudioUnit(request);
  if (command == "close-au") { cadenceCloseAudioUnit(); return {{"closed", true}}; }
  if (command == "get-au-state") return cadenceGetAudioUnitState();
  if (command == "set-au-state") return cadenceSetAudioUnitState(request);
  if (command == "set-au-parameter")
    return cadenceSetAudioUnitParameter(request.at("id").get<uint32_t>(), request.at("value").get<float>());
  if (command == "process-au") return cadenceProcessAudioUnit(request);
#endif
  if (command == "open-vst3") {
    auto instance = std::make_unique<Vst3Instance>();
    auto result = instance->open(request.at("path").get<std::string>(), request.value("classId", ""));
    instances[instanceId] = std::move(instance);
    result["instanceId"] = instanceId;
    return result;
  }
  if (command == "close-vst3") {
    instances.erase(instanceId);
    return {{"closed", true}, {"instanceId", instanceId}};
  }
  auto found = instances.find(instanceId);
  if (found == instances.end())
    throw std::runtime_error("VST3 instance is not loaded: " + instanceId);
  auto& host = *found->second;
  if (command == "describe-vst3") return host.describe();
  if (command == "get-state-vst3") return host.getState();
  if (command == "set-state-vst3") return host.setState(request);
  if (command == "set-vst3-parameter")
    return host.setParameter(request.at("id").get<ParamID>(), request.at("value").get<double>());
  if (command == "process-vst3") return host.process(request);
  if (command == "render-midi-vst3") return host.processMidi(request);
  throw std::runtime_error("Unknown native-host command: " + command);
}

int main() {
  PlugProvider::setErrorStream(&std::cerr);
  Vst3Instance scanner;
  std::map<std::string, std::unique_ptr<Vst3Instance>> instances;
  std::string line;
  while (std::getline(std::cin, line)) {
    try {
      const auto request = json::parse(line);
      const auto id = request.value("id", json(nullptr));
      json response{{"id", id}, {"ok", true}, {"result", dispatch(instances, scanner, request)}};
      std::cout << response.dump() << std::endl;
    } catch (const std::exception& error) {
      json response{{"ok", false}, {"error", error.what()}};
      try { response["id"] = json::parse(line).value("id", json(nullptr)); } catch (...) {}
      std::cout << response.dump() << std::endl;
    }
  }
  instances.clear();
#ifdef CADENCE_HAS_AUDIO_UNIT
  cadenceCloseAudioUnit();
#endif
  return 0;
}
