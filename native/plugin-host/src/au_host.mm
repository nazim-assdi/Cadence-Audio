#import <AudioToolbox/AudioToolbox.h>
#import <Foundation/Foundation.h>
#include "au_host.h"

using json = nlohmann::json;

static NSString *CadenceString(const CFStringRef value) {
  if (!value) return @"";
  return (__bridge NSString *)value;
}

json cadenceScanAudioUnits() {
  json entries = json::array();
  AudioComponentDescription query{};
  query.componentType = kAudioUnitType_Effect;
  AudioComponent component = nullptr;
  while ((component = AudioComponentFindNext(component, &query)) != nullptr) {
    AudioComponentDescription desc{};
    if (AudioComponentGetDescription(component, &desc) != noErr) continue;
    CFStringRef nameRef = nullptr;
    AudioComponentCopyName(component, &nameRef);
    NSString *name = CadenceString(nameRef);
    if (nameRef) CFRelease(nameRef);
    entries.push_back({
      {"type", desc.componentType},
      {"subtype", desc.componentSubType},
      {"manufacturer", desc.componentManufacturer},
      {"name", name.UTF8String ? name.UTF8String : ""},
      {"format", "AU"}
    });
  }
  return entries;
}

json cadenceOpenAudioUnit(const json& request) {
  AudioComponentDescription desc{};
  desc.componentType = request.at("type").get<uint32_t>();
  desc.componentSubType = request.at("subtype").get<uint32_t>();
  desc.componentManufacturer = request.at("manufacturer").get<uint32_t>();
  desc.componentFlags = 0;
  desc.componentFlagsMask = 0;

  AudioComponent component = AudioComponentFindNext(nullptr, &desc);
  if (!component) throw std::runtime_error("Audio Unit component was not found.");
  AudioComponentInstance instance = nullptr;
  const OSStatus created = AudioComponentInstanceNew(component, &instance);
  if (created != noErr || !instance)
    throw std::runtime_error("Audio Unit instantiation failed: " + std::to_string(created));
  const OSStatus initialized = AudioUnitInitialize(instance);
  if (initialized != noErr) {
    AudioComponentInstanceDispose(instance);
    throw std::runtime_error("Audio Unit initialization failed: " + std::to_string(initialized));
  }
  UInt32 parameterCount = 0;
  AudioUnitGetProperty(instance, kAudioUnitProperty_ParameterList, kAudioUnitScope_Global, 0,
                       nullptr, &parameterCount);
  std::vector<AudioUnitParameterID> ids(parameterCount / sizeof(AudioUnitParameterID));
  if (!ids.empty()) {
    UInt32 size = static_cast<UInt32>(ids.size() * sizeof(AudioUnitParameterID));
    AudioUnitGetProperty(instance, kAudioUnitProperty_ParameterList, kAudioUnitScope_Global, 0,
                         ids.data(), &size);
  }
  json params = json::array();
  for (const auto id : ids) {
    AudioUnitParameterInfo info{};
    UInt32 size = sizeof(info);
    if (AudioUnitGetProperty(instance, kAudioUnitProperty_ParameterInfo,
        kAudioUnitScope_Global, id, &info, &size) != noErr) continue;
    AudioUnitParameterValue value = 0;
    AudioUnitGetParameter(instance, id, kAudioUnitScope_Global, 0, &value);
    char title[256]{};
    if (info.unitName) CFStringGetCString(info.unitName, title, sizeof(title), kCFStringEncodingUTF8);
    params.push_back({
      {"id", id},
      {"name", title},
      {"value", value},
      {"minimum", info.minValue},
      {"maximum", info.maxValue},
      {"flags", info.flags}
    });
  }

  CFStringRef nameRef = nullptr;
  AudioComponentCopyName(component, &nameRef);
  NSString *name = CadenceString(nameRef);
  if (nameRef) CFRelease(nameRef);
  AudioUnitUninitialize(instance);
  AudioComponentInstanceDispose(instance);
  return {
    {"format", "AU"},
    {"name", name.UTF8String ? name.UTF8String : ""},
    {"type", desc.componentType},
    {"subtype", desc.componentSubType},
    {"manufacturer", desc.componentManufacturer},
    {"parameters", params},
    {"instantiated", true},
    {"note", "AU component instantiated and enumerated. This inspection command closes it; audio render routing is not yet exposed."}
  };
}
