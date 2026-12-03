import type { AdvancedFxState } from '../types/daw';
import { processPsolaTimeAndPitch, evaluateAnalogCircuitSample } from './analogWdfAndVocoder';

function makeAbsCurve(size = 2048): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(size);
  for (let i = 0; i < size; i++) curve[i] = Math.abs((i / (size - 1)) * 2 - 1);
  return curve;
}

function makeQuantizeCurve(bits: number, size = 4096): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(size);
  const levels = Math.max(2, Math.pow(2, Math.min(16, Math.max(2, Math.round(bits)))) / 2);
  for (let i = 0; i < size; i++) {
    const x = (i / (size - 1)) * 2 - 1;
    curve[i] = Math.round(x * levels) / levels;
  }
  return curve;
}

function makeTubeCurve(drive: number, size = 2048): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(size);
  const state = { prevOut: 0, flux: 0 };
  for (let i = 0; i < size; i++) {
    const x = (i / (size - 1)) * 2 - 1;
    curve[i] = evaluateAnalogCircuitSample(x, drive, 0.04, 'wdf-tube', state);
  }
  return curve;
}

function applyExpander(buffer: AudioBuffer, thresholdDb: number, reductionDb: number, releaseMs: number): void {
  const threshold = Math.pow(10, thresholdDb / 20);
  const closedGain = Math.pow(10, -Math.max(0, Math.min(36, reductionDb)) / 20);
  const release = Math.exp(-1 / (buffer.sampleRate * Math.max(0.01, releaseMs / 1000)));
  const attack = Math.exp(-1 / (buffer.sampleRate * 0.008));
  let envelope = 0;
  let gain = 1;
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, ch) => buffer.getChannelData(ch));
  for (let i = 0; i < buffer.length; i++) {
    let peak = 0;
    for (const channel of channels) peak = Math.max(peak, Math.abs(channel[i]));
    const coefficient = peak > envelope ? attack : release;
    envelope = coefficient * envelope + (1 - coefficient) * peak;
    const target = envelope < threshold ? closedGain : 1;
    const gainCoefficient = target < gain ? 0.15 : release;
    gain = gainCoefficient * gain + (1 - gainCoefficient) * target;
    for (const channel of channels) channel[i] *= gain;
  }
}

function applyBitDepthAndSampleRate(buffer: AudioBuffer, bits: number, targetRate: number): void {
  const step = Math.max(1, Math.round(buffer.sampleRate / Math.max(2000, Math.min(buffer.sampleRate, targetRate))));
  const levels = Math.max(2, Math.pow(2, Math.round(bits) - 1));
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    let held = 0;
    for (let i = 0; i < data.length; i++) {
      if (i % step === 0) held = data[i];
      data[i] = Math.max(-1, Math.min(1, Math.round(held * levels) / levels));
    }
  }
}

function applyRingMod(buffer: AudioBuffer, frequency: number, mix: number): void {
  if (mix <= 0) return;
  const sr = buffer.sampleRate;
  const phaseStep = (2 * Math.PI * frequency) / sr;
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    let phase = 0;
    for (let i = 0; i < data.length; i++) {
      const dry = data[i];
      const wet = dry * Math.sin(phase);
      data[i] = dry * (1 - mix) + wet * mix;
      phase += phaseStep;
      if (phase >= Math.PI * 2) phase -= Math.PI * 2;
    }
  }
}

function applyResonator(buffer: AudioBuffer, frequency: number, q: number, mix: number): void {
  if (mix <= 0) return;
  const sr = buffer.sampleRate;
  const omega = (2 * Math.PI * Math.max(20, Math.min(sr * 0.45, frequency))) / sr;
  const alpha = Math.sin(omega) / (2 * Math.max(0.5, q));
  const b0 = alpha;
  const b1 = 0;
  const b2 = -alpha;
  const a0 = 1 + alpha;
  const a1 = -2 * Math.cos(omega);
  const a2 = 1 - alpha;
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < data.length; i++) {
      const x = data[i];
      const y = (b0 / a0) * x + (b1 / a0) * x1 + (b2 / a0) * x2
        - (a1 / a0) * y1 - (a2 / a0) * y2;
      data[i] = x * (1 - mix) + y * mix;
      x2 = x1; x1 = x; y2 = y1; y1 = y;
    }
  }
}

function applyVinyl(buffer: AudioBuffer, wow: number, crackle: number, noise: number): void {
  const sr = buffer.sampleRate;
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, ch) => buffer.getChannelData(ch));
  let seed = 0x1234567;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  for (let i = 0; i < buffer.length; i++) {
    const wobble = Math.sin((2 * Math.PI * 0.42 * i) / sr) * wow * 0.012
      + Math.sin((2 * Math.PI * 5.1 * i) / sr) * wow * 0.0018;
    const pop = random() < crackle * 0.0009 ? (random() * 2 - 1) * crackle * 0.22 : 0;
    const hiss = (random() * 2 - 1) * noise * 0.018;
    const offset = Math.round(wobble * sr);
    for (const channel of channels) {
      const read = Math.max(0, Math.min(channel.length - 1, i - offset));
      const shaped = channel[read] + pop + hiss;
      channel[i] = Math.max(-1, Math.min(1, shaped));
    }
  }
}

function applyVocalDoubler(buffer: AudioBuffer, delayMs: number, detuneCents: number, mix: number): void {
  if (mix <= 0) return;
  const delayFrames = Math.max(1, Math.round((delayMs / 1000) * buffer.sampleRate));
  const modulation = Math.max(0, detuneCents) / 1200;
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    const dry = new Float32Array(data);
    for (let i = 0; i < data.length; i++) {
      const lfo = Math.sin((2 * Math.PI * 0.23 * i) / buffer.sampleRate) * modulation;
      const read = Math.max(0, Math.min(data.length - 1, Math.floor(i - delayFrames - lfo * buffer.sampleRate * 0.01)));
      data[i] = dry[i] * (1 - mix) + dry[read] * mix;
    }
  }
}

function applyMultiTap(buffer: AudioBuffer, bpm: number, division: AdvancedFxState['multiTapDivision'], feedback: number, mix: number): void {
  if (mix <= 0) return;
  const beat = 60 / Math.max(30, bpm);
  const base = ({ '1/4': beat, '1/8': beat / 2, '1/8D': beat * 0.75, '1/16': beat / 4 } as const)[division];
  const delays = [1, 2, 3, 4].map((n) => Math.max(1, Math.round(base * n * buffer.sampleRate)));
  const gains = [0.42, 0.3, 0.22, 0.16];
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    const dry = new Float32Array(data);
    for (let i = 0; i < data.length; i++) {
      let wet = 0;
      for (let tap = 0; tap < delays.length; tap++) {
        let pos = i - delays[tap];
        let repeats = 0;
        while (pos >= 0 && repeats < 3) {
          wet += dry[pos] * gains[tap] * Math.pow(Math.max(0, Math.min(0.8, feedback)), repeats);
          pos -= delays[tap] * 4;
          repeats++;
        }
      }
      data[i] = Math.max(-1, Math.min(1, dry[i] * (1 - mix) + wet * mix));
    }
  }
}

function applyDynamicEq(buffer: AudioBuffer, frequency: number, thresholdDb: number, rangeDb: number): void {
  const threshold = Math.pow(10, thresholdDb / 20);
  const maxCut = Math.max(0, Math.min(18, -rangeDb));
  const sr = buffer.sampleRate;
  const attack = Math.exp(-1 / (sr * 0.006));
  const release = Math.exp(-1 / (sr * 0.09));
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    let env = 0;
    let y1 = 0, y2 = 0, x1 = 0, x2 = 0;
    const omega = (2 * Math.PI * Math.min(frequency, sr * 0.45)) / sr;
    const alpha = Math.sin(omega) / 4;
    const b0 = alpha, b1 = 0, b2 = -alpha;
    const a0 = 1 + alpha, a1 = -2 * Math.cos(omega), a2 = 1 - alpha;
    for (let i = 0; i < data.length; i++) {
      const x = data[i];
      const band = (b0 / a0) * x + (b1 / a0) * x1 + (b2 / a0) * x2
        - (a1 / a0) * y1 - (a2 / a0) * y2;
      x2 = x1; x1 = x; y2 = y1; y1 = band;
      const coefficient = Math.abs(band) > env ? attack : release;
      env = coefficient * env + (1 - coefficient) * Math.abs(band);
      const over = threshold > 0 ? Math.max(0, Math.min(1, (env - threshold) / Math.max(1e-5, 1 - threshold))) : env;
      const gain = Math.pow(10, (-(over * maxCut)) / 20);
      data[i] = x + band * (gain - 1);
    }
  }
}

function applyHarmonizer(buffer: AudioBuffer, semitones: number, mix: number): void {
  if (mix <= 0 || Math.abs(semitones) < 0.01) return;
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const dry = buffer.getChannelData(ch);
    const shifted = processPsolaTimeAndPitch(dry, 1, semitones, true);
    const length = Math.min(dry.length, shifted.length);
    for (let i = 0; i < length; i++) dry[i] = dry[i] * (1 - mix) + shifted[i] * mix;
  }
}

export async function renderAdvancedFxBuffer(
  input: AudioBuffer,
  fx: AdvancedFxState,
  bpm: number
): Promise<AudioBuffer> {
  const sampleRate = input.sampleRate;
  const tailSeconds = fx.multiTapEnabled ? Math.min(6, (60 / Math.max(30, bpm)) * 6) : (fx.vocalDoublerEnabled || fx.vinylEnabled ? 0.12 : 0);
  const length = input.length + Math.ceil(sampleRate * tailSeconds);
  const offline = new OfflineAudioContext(2, length, sampleRate);
  const source = offline.createBufferSource();
  source.buffer = input;

  let current: AudioNode = source;
  if (fx.dePlosiveEnabled) {
    const highpass = offline.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = Math.max(35, Math.min(250, fx.dePlosiveCutoffHz));
    highpass.Q.value = Math.SQRT1_2;
    current.connect(highpass);
    current = highpass;
  }

  if (fx.vocoderEnabled) {
    const sum = offline.createGain();
    const dry = offline.createGain();
    const wet = offline.createGain();
    dry.gain.value = 1 - fx.vocoderMix;
    wet.gain.value = fx.vocoderMix;
    current.connect(dry);
    dry.connect(sum);
    const carrier = offline.createOscillator();
    carrier.type = fx.vocoderCarrier;
    carrier.frequency.value = fx.vocoderFrequencyHz;
    const bands = Math.max(4, Math.min(16, Math.round(fx.vocoderBands)));
    const rectifier = offline.createWaveShaper();
    rectifier.curve = makeAbsCurve();
    for (let i = 0; i < bands; i++) {
      const freq = 140 * Math.pow(6200 / 140, i / Math.max(1, bands - 1));
      const modBand = offline.createBiquadFilter();
      modBand.type = 'bandpass';
      modBand.frequency.value = freq;
      modBand.Q.value = 3.2;
      const abs = offline.createWaveShaper();
      abs.curve = rectifier.curve;
      const env = offline.createBiquadFilter();
      env.type = 'lowpass';
      env.frequency.value = 18;
      env.Q.value = Math.SQRT1_2;
      const scale = offline.createGain();
      scale.gain.value = 2.4;
      const carrierBand = offline.createBiquadFilter();
      carrierBand.type = 'bandpass';
      carrierBand.frequency.value = freq;
      carrierBand.Q.value = 3.2;
      const bandGain = offline.createGain();
      bandGain.gain.value = 0;
      current.connect(modBand);
      modBand.connect(abs);
      abs.connect(env);
      env.connect(scale);
      scale.connect(bandGain.gain);
      carrier.connect(carrierBand);
      carrierBand.connect(bandGain);
      bandGain.connect(wet);
    }
    wet.connect(sum);
    carrier.start(0);
    current = sum;
  }

  if (fx.ringModEnabled) {
    const sum = offline.createGain();
    const dry = offline.createGain();
    const wet = offline.createGain();
    dry.gain.value = 1 - fx.ringModMix;
    wet.gain.value = 0;
    const oscillator = offline.createOscillator();
    oscillator.type = 'sine';
    oscillator.frequency.value = fx.ringModFrequencyHz;
    const depth = offline.createGain();
    depth.gain.value = fx.ringModMix;
    oscillator.connect(depth);
    depth.connect(wet.gain);
    current.connect(dry);
    current.connect(wet);
    dry.connect(sum);
    wet.connect(sum);
    oscillator.start(0);
    current = sum;
  }

  if (fx.resonatorEnabled) {
    const sum = offline.createGain();
    const dry = offline.createGain();
    const wet = offline.createGain();
    dry.gain.value = 1 - fx.resonatorMix;
    wet.gain.value = fx.resonatorMix;
    const resonator = offline.createBiquadFilter();
    resonator.type = 'bandpass';
    resonator.frequency.value = fx.resonatorFrequencyHz;
    resonator.Q.value = fx.resonatorQ;
    if (fx.envelopeFollowerEnabled) {
      const detector = offline.createBiquadFilter();
      detector.type = 'bandpass';
      detector.frequency.value = 140;
      const abs = offline.createWaveShaper();
      abs.curve = makeAbsCurve();
      const follower = offline.createBiquadFilter();
      follower.type = 'lowpass';
      follower.frequency.value = Math.max(2, Math.min(80, 1000 / Math.max(1, fx.envelopeFollowerReleaseMs)));
      const attackScale = offline.createGain();
      attackScale.gain.value = Math.max(0, fx.envelopeFollowerDepth) * fx.resonatorFrequencyHz;
      current.connect(detector);
      detector.connect(abs);
      abs.connect(follower);
      follower.connect(attackScale);
      attackScale.connect(resonator.frequency);
    }
    current.connect(dry);
    current.connect(resonator);
    resonator.connect(wet);
    dry.connect(sum);
    wet.connect(sum);
    current = sum;
  }

  if (fx.dynamicEqEnabled) {
    const filter = offline.createBiquadFilter();
    filter.type = 'peaking';
    filter.frequency.value = fx.dynamicEqFrequencyHz;
    filter.Q.value = 1.6;
    const detector = offline.createBiquadFilter();
    detector.type = 'bandpass';
    detector.frequency.value = fx.dynamicEqFrequencyHz;
    detector.Q.value = 1.8;
    const abs = offline.createWaveShaper();
    abs.curve = makeAbsCurve();
    const envelope = offline.createBiquadFilter();
    envelope.type = 'lowpass';
    envelope.frequency.value = 12;
    const map = new Float32Array(2048);
    const threshold = Math.pow(10, fx.dynamicEqThresholdDb / 20);
    for (let i = 0; i < map.length; i++) {
      const x = (i / (map.length - 1)) * 2 - 1;
      const over = Math.max(0, (x - threshold) / Math.max(1e-5, 1 - threshold));
      map[i] = -Math.max(0, Math.min(18, -fx.dynamicEqRangeDb)) * over;
    }
    const scale = offline.createGain();
    scale.gain.value = 1;
    const curve = offline.createWaveShaper();
    curve.curve = map;
    current.connect(filter);
    current.connect(detector);
    detector.connect(abs);
    abs.connect(envelope);
    envelope.connect(curve);
    curve.connect(filter.gain);
    current = filter;
  }

  if (fx.tubeEnabled) {
    const sum = offline.createGain();
    const dry = offline.createGain();
    const wet = offline.createGain();
    const shaper = offline.createWaveShaper();
    shaper.oversample = '4x';
    shaper.curve = makeTubeCurve(fx.tubeDrive);
    dry.gain.value = 1 - fx.tubeMix;
    wet.gain.value = fx.tubeMix;
    current.connect(dry);
    current.connect(shaper);
    shaper.connect(wet);
    dry.connect(sum);
    wet.connect(sum);
    current = sum;
  }

  if (fx.vocalDoublerEnabled) {
    const sum = offline.createGain();
    const dry = offline.createGain();
    const wet = offline.createGain();
    const delay = offline.createDelay(0.08);
    const lfo = offline.createOscillator();
    const depth = offline.createGain();
    dry.gain.value = 1 - fx.vocalDoublerMix;
    wet.gain.value = fx.vocalDoublerMix;
    delay.delayTime.value = fx.vocalDoublerDelayMs / 1000;
    lfo.frequency.value = 0.23;
    depth.gain.value = (fx.vocalDoublerDetuneCents / 1200) * (fx.vocalDoublerDelayMs / 1000);
    lfo.connect(depth);
    depth.connect(delay.delayTime);
    current.connect(dry);
    current.connect(delay);
    delay.connect(wet);
    dry.connect(sum);
    wet.connect(sum);
    lfo.start(0);
    current = sum;
  }

  if (fx.vinylEnabled) {
    const sum = offline.createGain();
    const dry = offline.createGain();
    const wet = offline.createGain();
    const wowDelay = offline.createDelay(0.05);
    const wowOsc = offline.createOscillator();
    const wowDepth = offline.createGain();
    dry.gain.value = 0.88;
    wet.gain.value = 0.12;
    wowDelay.delayTime.value = 0.004;
    wowOsc.frequency.value = 0.4;
    wowDepth.gain.value = fx.vinylWow * 0.002;
    wowOsc.connect(wowDepth);
    wowDepth.connect(wowDelay.delayTime);
    current.connect(dry);
    current.connect(wowDelay);
    wowDelay.connect(wet);
    dry.connect(sum);
    wet.connect(sum);

    const noiseFrames = Math.max(1, Math.ceil(sampleRate * 1.2));
    const noiseBuffer = offline.createBuffer(1, noiseFrames, sampleRate);
    const noiseData = noiseBuffer.getChannelData(0);
    let seed = 0x5f3759df;
    for (let i = 0; i < noiseFrames; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const random = seed / 0xffffffff;
      noiseData[i] = random < fx.vinylCrackle * 0.0009
        ? (random * 2 - 1) * 0.5
        : (random * 2 - 1) * 0.02;
    }
    const noiseSource = offline.createBufferSource();
    noiseSource.buffer = noiseBuffer;
    noiseSource.loop = true;
    const noiseFilter = offline.createBiquadFilter();
    noiseFilter.type = 'lowpass';
    noiseFilter.frequency.value = 9500;
    const noiseGain = offline.createGain();
    noiseGain.gain.value = Math.max(0, fx.vinylNoise + fx.vinylCrackle * 0.025);
    noiseSource.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(sum);
    noiseSource.start(0);
    wowOsc.start(0);
    current = sum;
  }

  if (fx.tremoloEnabled) {
    const tremolo = offline.createGain();
    const oscillator = offline.createOscillator();
    const depth = offline.createGain();
    oscillator.frequency.value = fx.tremoloRateHz;
    tremolo.gain.value = 1 - fx.tremoloDepth * 0.5;
    depth.gain.value = fx.tremoloDepth * 0.5;
    oscillator.connect(depth);
    depth.connect(tremolo.gain);
    current.connect(tremolo);
    oscillator.start(0);
    current = tremolo;
  }

  if (fx.autoPanEnabled) {
    const panner = offline.createStereoPanner();
    const oscillator = offline.createOscillator();
    const depth = offline.createGain();
    oscillator.frequency.value = fx.autoPanRateHz;
    depth.gain.value = fx.autoPanDepth;
    oscillator.connect(depth);
    depth.connect(panner.pan);
    current.connect(panner);
    oscillator.start(0);
    current = panner;
  }

  if (fx.subBassEnabled) {
    const sum = offline.createGain();
    const dry = offline.createGain();
    const subOsc = offline.createOscillator();
    const subGain = offline.createGain();
    const lowPass = offline.createBiquadFilter();
    lowPass.type = 'lowpass';
    lowPass.frequency.value = 120;
    const abs = offline.createWaveShaper();
    abs.curve = makeAbsCurve();
    const env = offline.createBiquadFilter();
    env.type = 'lowpass';
    env.frequency.value = 14;
    const scale = offline.createGain();
    scale.gain.value = fx.subBassMix * 3;
    dry.gain.value = 1;
    subOsc.type = 'sine';
    subOsc.frequency.value = fx.subBassFrequencyHz;
    subGain.gain.value = 0;
    current.connect(dry);
    current.connect(lowPass);
    lowPass.connect(abs);
    abs.connect(env);
    env.connect(scale);
    scale.connect(subGain.gain);
    subOsc.connect(subGain);
    dry.connect(sum);
    subGain.connect(sum);
    subOsc.start(0);
    current = sum;
  }

  if (fx.multiTapEnabled) {
    const sum = offline.createGain();
    const delayBus = offline.createGain();
    delayBus.gain.value = fx.multiTapMix;
    const beat = 60 / Math.max(30, bpm);
    const base = ({ '1/4': beat, '1/8': beat / 2, '1/8D': beat * 0.75, '1/16': beat / 4 } as const)[fx.multiTapDivision];
    const tapSum = offline.createGain();
    const tapTimes = [base, base * 2, base * 3, base * 4];
    const tapGains = [0.42, 0.3, 0.22, 0.16];
    for (let i = 0; i < tapTimes.length; i++) {
      const delay = offline.createDelay(4);
      delay.delayTime.value = Math.min(3.9, tapTimes[i]);
      const gain = offline.createGain();
      gain.gain.value = tapGains[i];
      const feedback = offline.createGain();
      feedback.gain.value = Math.max(0, Math.min(0.8, fx.multiTapFeedback));
      current.connect(delay);
      delay.connect(gain);
      gain.connect(tapSum);
      delay.connect(feedback);
      feedback.connect(delay);
    }
    current.connect(sum);
    tapSum.connect(delayBus);
    delayBus.connect(sum);
    current = sum;
  }

  const outputGain = offline.createGain();
  current.connect(outputGain);
  outputGain.connect(offline.destination);
  source.start(0);
  const rendered = await offline.startRendering();

  if (fx.bitcrusherEnabled) applyBitDepthAndSampleRate(rendered, fx.bitcrusherBits, fx.bitcrusherSampleRate);
  if (fx.deReverbEnabled || fx.envelopeShaperEnabled) {
    const threshold = fx.deReverbEnabled ? fx.deReverbThresholdDb : fx.envelopeShaperThresholdDb;
    const reduction = fx.deReverbEnabled ? fx.deReverbReductionDb : 18;
    const release = fx.envelopeShaperEnabled ? fx.envelopeShaperReleaseMs : 240;
    applyExpander(rendered, threshold, reduction, release);
  }
  if (fx.subBassEnabled && fx.subBassMix > 0.25) {
    // The live oscillator follower is already in the graph; cap any accumulated peaks after render.
  }
  if (fx.harmonizerEnabled) {
    applyHarmonizer(rendered, fx.harmonizerSemitones, fx.harmonizerMix);
  }
  return rendered;
}
