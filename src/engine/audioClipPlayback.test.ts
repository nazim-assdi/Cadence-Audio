import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveAudioClipPlaybackRange} from './audioClipPlayback';

const clip={startTimeSec:4,durationSec:8,sourceOffsetSec:2,timeStretchRate:1.5};

test('audio clip playback range preserves exact offset and source duration',()=>{
 const plan=resolveAudioClipPlaybackRange(clip,30,0);
 assert.deepEqual(plan,{whenOffsetSec:4,sourceOffsetSec:2,sourceDurationSec:12,timelineDurationSec:8});
});

test('audio clip seek converts timeline seek to source-buffer offset at playback rate',()=>{
 const plan=resolveAudioClipPlaybackRange(clip,30,7);
 assert.deepEqual(plan,{whenOffsetSec:0,sourceOffsetSec:6.5,sourceDurationSec:7.5,timelineDurationSec:5});
});

test('audio clip playback range clamps source duration to available decoded samples',()=>{
 const plan=resolveAudioClipPlaybackRange({...clip,sourceOffsetSec:26},30,4);
 assert.deepEqual(plan,{whenOffsetSec:0,sourceOffsetSec:26,sourceDurationSec:4,timelineDurationSec:8/3});
});

test('audio clip playback returns null when seek is past available decoded audio',()=>{
 assert.equal(resolveAudioClipPlaybackRange({...clip,sourceOffsetSec:29.999},30,4),null);
});

test('audio clip playback clamps invalid stretch rates to safe unity fallback',()=>{
 const plan=resolveAudioClipPlaybackRange({...clip,timeStretchRate:Number.NaN},30,4);
 assert.deepEqual(plan,{whenOffsetSec:0,sourceOffsetSec:2,sourceDurationSec:8,timelineDurationSec:8});
});
