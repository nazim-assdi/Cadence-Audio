cmake_minimum_required(VERSION 3.25)
if(CMAKE_HOST_SYSTEM_NAME STREQUAL "Darwin")
  project(CadenceNativePluginHost LANGUAGES C CXX OBJCXX)
else()
  project(CadenceNativePluginHost LANGUAGES C CXX)
endif()

include(FetchContent)
set(SMTG_ENABLE_VST3_PLUGIN_EXAMPLES OFF CACHE BOOL "" FORCE)
set(SMTG_ENABLE_VST3_HOSTING_EXAMPLES OFF CACHE BOOL "" FORCE)
set(SMTG_ENABLE_VSTGUI_SUPPORT OFF CACHE BOOL "" FORCE)
set(SMTG_ENABLE_WAYLAND_SUPPORT OFF CACHE BOOL "" FORCE)
set(SMTG_ENABLE_VST3_PLUGIN_EXAMPLES OFF CACHE BOOL "" FORCE)

FetchContent_Declare(vst3sdk
  GIT_REPOSITORY https://github.com/steinbergmedia/vst3sdk.git
  GIT_TAG master
  GIT_SHALLOW FALSE
  GIT_SUBMODULES_RECURSE TRUE
)
FetchContent_MakeAvailable(vst3sdk)

FetchContent_Declare(nlohmann_json
  GIT_REPOSITORY https://github.com/nlohmann/json.git
  GIT_TAG v3.12.0
)
FetchContent_MakeAvailable(nlohmann_json)

add_executable(cadence-vst3-host
  src/main.cpp
  "${vst3sdk_SOURCE_DIR}/public.sdk/source/common/memorystream.cpp"
  "${vst3sdk_SOURCE_DIR}/public.sdk/source/vst/hosting/plugprovider.cpp"
)
if(WIN32)
  target_sources(cadence-vst3-host PRIVATE "${vst3sdk_SOURCE_DIR}/public.sdk/source/vst/hosting/module_win32.cpp")
elseif(APPLE)
  target_sources(cadence-vst3-host PRIVATE "${vst3sdk_SOURCE_DIR}/public.sdk/source/vst/hosting/module_mac.mm")
  set_source_files_properties("${vst3sdk_SOURCE_DIR}/public.sdk/source/vst/hosting/module_mac.mm" PROPERTIES COMPILE_FLAGS "-fobjc-arc")
  target_link_libraries(cadence-vst3-host PRIVATE "-framework CoreFoundation")
else()
  target_sources(cadence-vst3-host PRIVATE "${vst3sdk_SOURCE_DIR}/public.sdk/source/vst/hosting/module_linux.cpp")
  target_link_libraries(cadence-vst3-host PRIVATE dl pthread)
endif()

target_compile_features(cadence-vst3-host PRIVATE cxx_std_17)
target_link_libraries(cadence-vst3-host PRIVATE sdk_hosting sdk nlohmann_json::nlohmann_json)
target_include_directories(cadence-vst3-host PRIVATE "${vst3sdk_SOURCE_DIR}")
set_target_properties(cadence-vst3-host PROPERTIES
  RUNTIME_OUTPUT_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}/../bin"
  RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_CURRENT_SOURCE_DIR}/../bin"
  RUNTIME_OUTPUT_DIRECTORY_RELWITHDEBINFO "${CMAKE_CURRENT_SOURCE_DIR}/../bin"
  RUNTIME_OUTPUT_DIRECTORY_DEBUG "${CMAKE_CURRENT_SOURCE_DIR}/../bin"
)

if(APPLE)
  target_compile_definitions(cadence-vst3-host PRIVATE CADENCE_HAS_AUDIO_UNIT=1)
  target_sources(cadence-vst3-host PRIVATE src/au_host.mm)
  set_source_files_properties(src/au_host.mm PROPERTIES COMPILE_FLAGS "-fobjc-arc")
  target_link_libraries(cadence-vst3-host PRIVATE "-framework AudioToolbox" "-framework Foundation")
endif()
