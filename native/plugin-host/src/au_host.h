#pragma once
#include <cstdint>
#include <nlohmann/json.hpp>

nlohmann::json cadenceScanAudioUnits();
nlohmann::json cadenceOpenAudioUnit(const nlohmann::json& request);
void cadenceCloseAudioUnit();
nlohmann::json cadenceSetAudioUnitParameter(std::uint32_t id, float value);
nlohmann::json cadenceGetAudioUnitState();
nlohmann::json cadenceSetAudioUnitState(const nlohmann::json& request);
nlohmann::json cadenceProcessAudioUnit(const nlohmann::json& request);
