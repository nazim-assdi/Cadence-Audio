import test from 'node:test';
import assert from 'node:assert/strict';
import {chooseAudioRecorderMimeType,isVideoMediaFile} from './videoAudioImport';

test('video media detection recognizes MIME types and common filename extensions',()=>{
 assert.equal(isVideoMediaFile({name:'film.mp4',type:''}),true);
 assert.equal(isVideoMediaFile({name:'film.MOV',type:'application/octet-stream'}),true);
 assert.equal(isVideoMediaFile({name:'film.webm',type:'video/webm'}),true);
 assert.equal(isVideoMediaFile({name:'song.wav',type:'audio/wav'}),false);
});

test('audio capture prefers widely supported WebM Opus and falls back safely',()=>{
 assert.equal(chooseAudioRecorderMimeType(['audio/ogg;codecs=opus','audio/webm;codecs=opus']),'audio/webm;codecs=opus');
 assert.equal(chooseAudioRecorderMimeType(['audio/mp4']),'audio/mp4');
 assert.equal(chooseAudioRecorderMimeType([]),undefined);
});
