// Internal regression coverage only. This is not an independent standards-conformance test.
import test from 'node:test';
import assert from 'node:assert/strict';
import {applyHighQualityMasterPass,calculateTruePeakDb} from './dynamicsAndMeters';
function peakDb(left:Float32Array,right:Float32Array){return calculateTruePeakDb(left,right);}
function sine(length:number,frequency:number,sampleRate:number,amplitude:number,phase=0){
 const data=new Float32Array(length);
 for(let i=0;i<length;i++)data[i]=amplitude*Math.sin(2*Math.PI*frequency*i/sampleRate+phase);
 return data;
}
const ceiling=-1;
test('look-ahead mastering regression: hot sine and inter-sample peaks stay under ceiling',()=>{
 const sr=48000,n=sr*2,left=sine(n,997,sr,1.35,.37),right=sine(n,997,sr,1.1,1.13);
 const result=applyHighQualityMasterPass(left,right,{normalizeToLufs:null,truePeakCeilingDb:ceiling},sr);
 assert.ok(peakDb(result.left,result.right)<=ceiling+.01);
 assert.ok(result.truePeakDb<=ceiling+.01);
});
test('look-ahead mastering regression: full-scale impulses and stereo asymmetry stay under ceiling',()=>{
 const sr=44100,n=sr,left=new Float32Array(n),right=new Float32Array(n);
 for(let i=0;i<n;i++){left[i]=i%997===0?1.8:0;right[i]=i%1237===0?-.9:0;}
 const result=applyHighQualityMasterPass(left,right,{normalizeToLufs:null,truePeakCeilingDb:ceiling},sr);
 assert.ok(peakDb(result.left,result.right)<=ceiling+.01);
});
test('look-ahead mastering regression: near-Nyquist content and end transient are bounded',()=>{
 const sr=96000,n=sr/2,left=sine(n,.47*sr,sr,1.25,.8),right=sine(n,.47*sr,sr,.95,2.2);
 left[n-2]=1.7;right[n-1]=-1.5;
 const result=applyHighQualityMasterPass(left,right,{normalizeToLufs:null,truePeakCeilingDb:ceiling},sr);
 assert.ok(peakDb(result.left,result.right)<=ceiling+.01);
});
