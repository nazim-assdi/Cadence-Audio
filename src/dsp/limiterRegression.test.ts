// Independent, test-only EBU Tech 3341 reference checks.
// The reference meter below deliberately does not call the production BS.1770 true-peak meter.
import test from 'node:test';
import assert from 'node:assert/strict';
import {applyHighQualityMasterPass} from './dynamicsAndMeters';

const REFERENCE_OVERSAMPLE = 16;
const REFERENCE_RADIUS = 16;

function sinc(x:number):number {
  if (Math.abs(x) < 1e-12) return 1;
  const p = Math.PI * x;
  return Math.sin(p) / p;
}

function buildReferenceKernels():Float64Array[] {
  return Array.from({length:REFERENCE_OVERSAMPLE},(_,phase)=>{
    const frac=phase/REFERENCE_OVERSAMPLE;
    const weights=new Float64Array(REFERENCE_RADIUS*2);
    let total=0;
    for(let tap=0;tap<weights.length;tap++){
      const offset=tap-REFERENCE_RADIUS+1;
      const distance=frac-offset;
      const normalized=Math.abs(distance)/REFERENCE_RADIUS;
      const window=normalized>=1?0:0.42+0.5*Math.cos(Math.PI*normalized)+0.08*Math.cos(2*Math.PI*normalized);
      const weight=sinc(distance)*window;
      weights[tap]=weight;
      total+=weight;
    }
    for(let tap=0;tap<weights.length;tap++)weights[tap]/=total;
    return weights;
  });
}

const REFERENCE_KERNELS=buildReferenceKernels();

/** 16x, 32-tap Blackman-windowed sinc true-peak reference, independent of production code. */
function independentTruePeakDb(left:Float32Array,right:Float32Array):number {
  const length=Math.min(left.length,right.length);
  let peak=0;
  const channels=[left,right];
  for(const channel of channels){
    for(let index=REFERENCE_RADIUS;index<length-REFERENCE_RADIUS;index++){
      for(const kernel of REFERENCE_KERNELS){
        let value=0;
        for(let tap=0;tap<kernel.length;tap++){
          const sampleIndex=index+tap-REFERENCE_RADIUS+1;
          value+=channel[sampleIndex]*kernel[tap];
        }
        peak=Math.max(peak,Math.abs(value));
      }
    }
  }
  return peak<=1e-12?-120:20*Math.log10(peak);
}

function ebuTestTone(sampleRate:number,divisor:number,amplitude:number,phaseDegrees:number):Float32Array {
  const length=Math.round(sampleRate*.25);
  const fadeFrames=Math.round(sampleRate*.01);
  const phase=phaseDegrees*Math.PI/180;
  const frequency=sampleRate/divisor;
  const signal=new Float32Array(length);
  for(let i=0;i<length;i++){
    const fade=Math.min(1,i/fadeFrames,(length-1-i)/fadeFrames);
    signal[i]=amplitude*Math.sin((2*Math.PI*frequency*i/sampleRate)+phase)*Math.max(0,fade);
  }
  return signal;
}

function assertIndependentCeiling(left:Float32Array,right:Float32Array,ceiling:number,label:string) {
  const measured=independentTruePeakDb(left,right);
  assert.ok(measured<=ceiling+0.03,`${label}: independent reference measured ${measured.toFixed(3)} dBTP, ceiling ${ceiling} dBTP`);
}

test('EBU Tech 3341 Table 1 test signals 15–19 are measured within the reference tolerance',()=>{
  const sr=48000;
  const cases=[
    {id:15,divisor:4,amplitude:.5,phase:0,expected:-6.0},
    {id:16,divisor:4,amplitude:.5,phase:45,expected:-6.0},
    {id:17,divisor:6,amplitude:.5,phase:60,expected:-6.0},
    {id:18,divisor:8,amplitude:.5,phase:67.5,expected:-6.0},
    {id:19,divisor:4,amplitude:1.41,phase:45,expected:3.0},
  ];
  for(const item of cases){
    const mono=ebuTestTone(sr,item.divisor,item.amplitude,item.phase);
    const measured=independentTruePeakDb(mono,mono);
    assert.ok(measured>=item.expected-.4&&measured<=item.expected+.2,
      `EBU #${item.id}: ${measured.toFixed(3)} dBTP outside [${item.expected-.4}, ${item.expected+.2}]`);
  }
});

test('look-ahead limiter keeps EBU 3341 signals 15–19 below a -1 dBTP ceiling on independent reference',()=>{
  const sr=48000;
  const cases=[
    {id:15,divisor:4,amplitude:.5,phase:0},
    {id:16,divisor:4,amplitude:.5,phase:45},
    {id:17,divisor:6,amplitude:.5,phase:60},
    {id:18,divisor:8,amplitude:.5,phase:67.5},
    {id:19,divisor:4,amplitude:1.41,phase:45},
  ];
  for(const item of cases){
    const left=ebuTestTone(sr,item.divisor,item.amplitude,item.phase);
    const right=ebuTestTone(sr,item.divisor,item.amplitude,item.phase+23);
    const result=applyHighQualityMasterPass(left,right,{normalizeToLufs:null,truePeakCeilingDb:-1},sr);
    assertIndependentCeiling(result.left,result.right,-1,`EBU #${item.id}`);
  }
});

test('independent reference ceiling remains bounded at 44.1 and 96 kHz with impulses and near-Nyquist content',()=>{
  for(const sr of [44100,96000]){
    const length=Math.round(sr*.25);
    const left=new Float32Array(length),right=new Float32Array(length);
    for(let i=0;i<length;i++){
      left[i]=1.28*Math.sin(2*Math.PI*(sr*.47)*i/sr+.72);
      right[i]=1.12*Math.sin(2*Math.PI*(sr*.43)*i/sr+1.19);
    }
    left[length-3]=1.9;
    right[length-2]=-1.65;
    const result=applyHighQualityMasterPass(left,right,{normalizeToLufs:null,truePeakCeilingDb:-1},sr);
    assertIndependentCeiling(result.left,result.right,-1,`sample rate ${sr}`);
  }
});
