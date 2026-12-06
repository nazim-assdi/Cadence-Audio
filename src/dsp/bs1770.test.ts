import test from 'node:test';import assert from 'node:assert/strict';
import {BS1770LoudnessMeter,calculateIntegratedLufs,measureTruePeakDb} from './bs1770';
test('BS.1770-style meter provides momentary, short-term and gated integrated loudness',()=>{
 const sr=48000,n=sr*4,l=new Float32Array(n),r=new Float32Array(n);
 for(let i=0;i<n;i++){const s=.5*Math.sin(2*Math.PI*1000*i/sr);l[i]=s;r[i]=s;}
 const m=new BS1770LoudnessMeter(sr);for(let i=0;i<n;i+=2048){const e=Math.min(n,i+2048);m.push(l.subarray(i,e),r.subarray(i,e));}
 const v=m.getMetrics();assert.ok(v.momentary>-8&&v.momentary<-5);assert.ok(v.shortTerm>-8&&v.shortTerm<-5);
 assert.ok(Math.abs(v.integrated-v.shortTerm)<.2);assert.ok(Math.abs(calculateIntegratedLufs(l,r,sr)-v.integrated)<.01);
});
test('absolute gate rejects silence',()=>{const s=new Float32Array(48000*4);assert.equal(calculateIntegratedLufs(s,s,48000),-70);});
test('4x windowed-sinc true peak detects inter-sample overshoot',()=>{
 const x=new Float32Array(4096);
 const tones=[[.2688074686,.4633723396,.3327405484],[.303386876,.9435988594,.2109545881],[.3127606822,1.7387861174,.3338779529],[.3626436614,6.2567961484,.1114663937],[.3206738837,5.5373150603,.2193159108]];
 for(let i=0;i<x.length;i++){let value=0;for(const [frequency,phase,amplitude] of tones)value+=amplitude*Math.sin(2*Math.PI*frequency*i+phase);x[i]=value*.9/1.543140765;}
 let sp=0;for(let i=128;i<x.length-128;i++)sp=Math.max(sp,Math.abs(x[i]));
 const tp=Math.pow(10,measureTruePeakDb(x)/20);assert.ok(tp>=sp-1e-5);assert.ok(tp-sp>.01, 'Inter-sample peak should exceed the highest sample peak for this multi-tone signal');
});
