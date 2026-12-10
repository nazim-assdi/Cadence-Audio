#import <AudioToolbox/AudioToolbox.h>
#import <Foundation/Foundation.h>
#include <algorithm>
#include <cstdio>
#include <stdexcept>
#include <string>
#include <vector>
#include "au_host.h"

using json = nlohmann::json;

namespace {
struct AUInput {
  const float* left = nullptr;
  const float* right = nullptr;
  UInt32 frames = 0;
};
AudioUnit gUnit = nullptr;
AUInput gInput;
std::string gUnitName;

OSStatus cadenceInputCallback(void* refCon, AudioUnitRenderActionFlags*,
                              const AudioTimeStamp*, UInt32, UInt32 frames,
                              AudioBufferList* ioData) {
  auto* input = static_cast<AUInput*>(refCon);
  if (!input || !input->left || !input->right || frames > input->frames)
    return kAudio_ParamError;
  for (UInt32 buffer = 0; buffer < ioData->mNumberBuffers; ++buffer) {
    auto& out = ioData->mBuffers[buffer];
    float* destination = reinterpret_cast<float*>(out.mData);
    if (ioData->mNumberBuffers == 1) {
      for (UInt32 i = 0; i < frames; ++i)
        destination[i] = 0.5f * (input->left[i] + input->right[i]);
    } else {
      const float* source = buffer == 0 ? input->left : input->right;
      std::copy(source, source + frames, destination);
    }
    out.mDataByteSize = frames * sizeof(float);
  }
  return noErr;
}

void closeUnit() {
  if (!gUnit) return;
  AudioUnitUninitialize(gUnit);
  AudioComponentInstanceDispose(gUnit);
  gUnit = nullptr;
  gUnitName.clear();
}

NSString* componentName(AudioComponent component) {
  CFStringRef copied = nullptr;
  AudioComponentCopyName(component, &copied);
  NSString* value = copied ? (__bridge NSString*)copied : @"";
  if (copied) CFRelease(copied);
  return value;
}

AudioStreamBasicDescription stereoFloatFormat() {
  AudioStreamBasicDescription format{};
  format.mSampleRate = 48000.0;
  format.mFormatID = kAudioFormatLinearPCM;
  format.mFormatFlags = kAudioFormatFlagsNativeFloatPacked | kAudioFormatFlagIsNonInterleaved;
  format.mBytesPerPacket = sizeof(float);
  format.mFramesPerPacket = 1;
  format.mBytesPerFrame = sizeof(float);
  format.mChannelsPerFrame = 2;
  format.mBitsPerChannel = 32;
  return format;
}
}

json cadenceScanAudioUnits() {
  json entries = json::array();
  AudioComponentDescription query{};
  query.componentType = kAudioUnitType_Effect;
  AudioComponent component = nullptr;
  while ((component = AudioComponentFindNext(component, &query)) != nullptr) {
    AudioComponentDescription desc{};
    if (AudioComponentGetDescription(component, &desc) != noErr) continue;
    NSString* name = componentName(component);
    entries.push_back({
      {"type", desc.componentType}, {"subtype", desc.componentSubType},
      {"manufacturer", desc.componentManufacturer},
      {"name", name.UTF8String ? name.UTF8String : ""}, {"format", "AU"}
    });
  }
  return entries;
}

json cadenceOpenAudioUnit(const json& request) {
  closeUnit();
  AudioComponentDescription desc{};
  desc.componentType = request.at("type").get<uint32_t>();
  desc.componentSubType = request.at("subtype").get<uint32_t>();
  desc.componentManufacturer = request.at("manufacturer").get<uint32_t>();
  AudioComponent component = AudioComponentFindNext(nullptr, &desc);
  if (!component) throw std::runtime_error("Audio Unit component was not found.");

  const OSStatus created = AudioComponentInstanceNew(component, &gUnit);
  if (created != noErr || !gUnit)
    throw std::runtime_error("Audio Unit instantiation failed: " + std::to_string(created));

  auto format = stereoFloatFormat();
  OSStatus status = AudioUnitSetProperty(gUnit, kAudioUnitProperty_StreamFormat,
    kAudioUnitScope_Input, 0, &format, sizeof(format));
  if (status == noErr) status = AudioUnitSetProperty(gUnit, kAudioUnitProperty_StreamFormat,
    kAudioUnitScope_Output, 0, &format, sizeof(format));
  if (status != noErr) {
    closeUnit();
    throw std::runtime_error("Audio Unit rejected the 48 kHz stereo Float32 stream format: " + std::to_string(status));
  }

  AURenderCallbackStruct callback{cadenceInputCallback, &gInput};
  status = AudioUnitSetProperty(gUnit, kAudioUnitProperty_SetRenderCallback,
    kAudioUnitScope_Input, 0, &callback, sizeof(callback));
  if (status != noErr) {
    closeUnit();
    throw std::runtime_error("Could not attach Audio Unit input callback: " + std::to_string(status));
  }
  status = AudioUnitInitialize(gUnit);
  if (status != noErr) {
    closeUnit();
    throw std::runtime_error("Audio Unit initialization failed: " + std::to_string(status));
  }

  NSString* name = componentName(component);
  gUnitName = name.UTF8String ? name.UTF8String : "Audio Unit";
  UInt32 parameterBytes = 0;
  status = AudioUnitGetPropertyInfo(gUnit, kAudioUnitProperty_ParameterList,
    kAudioUnitScope_Global, 0, &parameterBytes, nullptr);
  if (status != noErr) parameterBytes = 0;
  std::vector<AudioUnitParameterID> ids(parameterBytes / sizeof(AudioUnitParameterID));
  if (!ids.empty()) {
    UInt32 size = parameterBytes;
    AudioUnitGetProperty(gUnit, kAudioUnitProperty_ParameterList,
      kAudioUnitScope_Global, 0, ids.data(), &size);
  }

  json params = json::array();
  for (const auto id : ids) {
    AudioUnitParameterInfo info{};
    UInt32 size = sizeof(info);
    if (AudioUnitGetProperty(gUnit, kAudioUnitProperty_ParameterInfo,
      kAudioUnitScope_Global, id, &info, &size) != noErr) continue;
    AudioUnitParameterValue value = 0;
    AudioUnitGetParameter(gUnit, id, kAudioUnitScope_Global, 0, &value);
    char title[256]{};
    if (info.cfNameString) CFStringGetCString(info.cfNameString, title, sizeof(title), kCFStringEncodingUTF8);
    else std::snprintf(title, sizeof(title), "%s", info.name);
    params.push_back({
      {"id", id}, {"title", title}, {"value", value},
      {"minimum", info.minValue}, {"maximum", info.maxValue}, {"flags", info.flags}
    });
  }

  Float64 latencySeconds = 0.0, tailSeconds = 0.0;
  UInt32 scalarSize = sizeof(Float64);
  AudioUnitGetProperty(gUnit, kAudioUnitProperty_Latency, kAudioUnitScope_Global, 0, &latencySeconds, &scalarSize);
  scalarSize = sizeof(Float64);
  AudioUnitGetProperty(gUnit, kAudioUnitProperty_TailTime, kAudioUnitScope_Global, 0, &tailSeconds, &scalarSize);
  return {
    {"format", "AU"}, {"name", gUnitName},
    {"type", desc.componentType}, {"subtype", desc.componentSubType},
    {"manufacturer", desc.componentManufacturer}, {"parameters", params},
    {"sampleRate", 48000}, {"maxBlockSize", 512},
    {"latencySamples", static_cast<uint32_t>(std::max<Float64>(0.0, latencySeconds * 48000.0))},
    {"tailSamples", static_cast<uint32_t>(std::max<Float64>(0.0, tailSeconds * 48000.0))},
    {"tailSeconds", std::max<Float64>(0.0, tailSeconds)},
    {"processingMode", "native-offline-block"}
  };
}

void cadenceCloseAudioUnit() { closeUnit(); }

json cadenceGetAudioUnitState() {
  if (!gUnit) throw std::runtime_error("No Audio Unit is open.");
  CFPropertyListRef propertyList = nullptr;
  UInt32 size = sizeof(propertyList);
  const OSStatus status = AudioUnitGetProperty(gUnit, kAudioUnitProperty_ClassInfo,
    kAudioUnitScope_Global, 0, &propertyList, &size);
  if (status != noErr || !propertyList)
    return {{"state", ""}, {"available", false}};
  CFErrorRef error = nullptr;
  CFDataRef data = CFPropertyListCreateData(kCFAllocatorDefault, propertyList,
    kCFPropertyListBinaryFormat_v1_0, 0, &error);
  CFRelease(propertyList);
  if (!data) {
    if (error) CFRelease(error);
    return {{"state", ""}, {"available", false}};
  }
  NSData* nativeData = (__bridge_transfer NSData*)data;
  NSString* encoded = [nativeData base64EncodedStringWithOptions:0];
  return {{"state", encoded.UTF8String ? encoded.UTF8String : ""}, {"available", true}};
}

json cadenceSetAudioUnitState(const json& request) {
  if (!gUnit) throw std::runtime_error("No Audio Unit is open.");
  const std::string encoded = request.value("state", std::string{});
  if (encoded.empty()) return {{"restored", false}, {"reason", "No Audio Unit state was saved."}};
  NSString* base64 = [NSString stringWithUTF8String:encoded.c_str()];
  NSData* data = [[NSData alloc] initWithBase64EncodedString:base64 options:0];
  if (!data) throw std::runtime_error("Audio Unit state is not valid base64 data.");
  CFErrorRef error = nullptr;
  CFPropertyListRef propertyList = CFPropertyListCreateWithData(kCFAllocatorDefault,
    (__bridge CFDataRef)data, kCFPropertyListImmutable, nullptr, &error);
  if (!propertyList) {
    if (error) CFRelease(error);
    throw std::runtime_error("Audio Unit state property list could not be decoded.");
  }
  const OSStatus status = AudioUnitSetProperty(gUnit, kAudioUnitProperty_ClassInfo,
    kAudioUnitScope_Global, 0, &propertyList, sizeof(propertyList));
  CFRelease(propertyList);
  if (status != noErr)
    throw std::runtime_error("Audio Unit rejected its saved class-info state: " + std::to_string(status));
  return {{"restored", true}};
}

json cadenceSetAudioUnitParameter(std::uint32_t id, float value) {
  if (!gUnit) throw std::runtime_error("No Audio Unit is open.");
  const OSStatus status = AudioUnitSetParameter(gUnit, id, kAudioUnitScope_Global, 0, value, 0);
  if (status != noErr) throw std::runtime_error("Audio Unit rejected the parameter value: " + std::to_string(status));
  AudioUnitParameterValue actual = 0;
  AudioUnitGetParameter(gUnit, id, kAudioUnitScope_Global, 0, &actual);
  return {{"id", id}, {"value", actual}};
}

json cadenceProcessAudioUnit(const json& request) {
  if (!gUnit) throw std::runtime_error("No Audio Unit is open.");
  const auto& leftJson = request.at("left");
  const auto& rightJson = request.at("right");
  if (!leftJson.is_array() || !rightJson.is_array() || leftJson.size() != rightJson.size())
    throw std::runtime_error("Stereo input arrays must have equal lengths.");
  const size_t frames = leftJson.size();
  if (!frames || frames > 48000) throw std::runtime_error("Audio Unit render request must contain 1..48000 frames.");

  std::vector<float> left(frames), right(frames), outLeft(frames), outRight(frames);
  for (size_t i = 0; i < frames; ++i) {
    left[i] = leftJson[i].get<float>();
    right[i] = rightJson[i].get<float>();
  }

  for (size_t offset = 0; offset < frames; offset += 512) {
    const size_t count = std::min<size_t>(512, frames - offset);
    gInput = {left.data() + offset, right.data() + offset, static_cast<UInt32>(count)};
    struct StereoBuffers { UInt32 count; AudioBuffer buffers[2]; } output{};
    output.count = 2;
    output.buffers[0] = {1, static_cast<UInt32>(count * sizeof(float)), outLeft.data() + offset};
    output.buffers[1] = {1, static_cast<UInt32>(count * sizeof(float)), outRight.data() + offset};
    AudioBufferList* outputList = reinterpret_cast<AudioBufferList*>(&output);
    AudioTimeStamp time{};
    time.mFlags = kAudioTimeStampSampleTimeValid;
    time.mSampleTime = request.value("samplePosition", 0.0) + offset;
    AudioUnitRenderActionFlags flags = 0;
    const OSStatus status = AudioUnitRender(gUnit, &flags, &time, 0,
      static_cast<UInt32>(count), outputList);
    if (status != noErr)
      throw std::runtime_error("Audio Unit render failed: " + std::to_string(status));
  }
  return {{"left", outLeft}, {"right", outRight}, {"frames", frames}};
}
