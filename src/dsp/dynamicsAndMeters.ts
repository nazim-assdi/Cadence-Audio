import {BS1770LoudnessMeter,calculateIntegratedLufs,measureTruePeakDb} from './bs1770';
export function calculateTruePeakDb(left:Float32Array,right?:Float32Array):number{return measureTruePeakDb(left,right);}
export function calculateMomentaryLufs(left:Float32Array,right?:Float32Array,sampleRate=48000):number{
 const meter=new BS1770LoudnessMeter(sampleRate);meter.push(left,right);return meter.getMetrics().momentary;
}
export {calculateIntegratedLufs};

/**
 * Evaluates soft-knee compressor transfer function (input dB -> output dB).
 */
export function evaluateCompressorTransfer(
  inputDb: number,
  thresholdDb: number,
  ratio: number,
  kneeDb: number,
  makeupDb = 0
): { outputDb: number; gainReductionDb: number } {
  const safeRatio = Math.max(1, ratio);
  const halfKnee = Math.max(0, kneeDb) / 2;
  let compressedDb = inputDb;

  if (halfKnee > 0 && Math.abs(inputDb - thresholdDb) < halfKnee) {
    const delta = inputDb - thresholdDb + halfKnee;
    compressedDb =
      inputDb + ((1 / safeRatio - 1) * delta * delta) / (2 * kneeDb);
  } else if (inputDb > thresholdDb) {
    compressedDb = thresholdDb + (inputDb - thresholdDb) / safeRatio;
  }

  const gainReductionDb = Math.max(0, inputDb - compressedDb);
  return {
    outputDb: compressedDb + makeupDb,
    gainReductionDb,
  };
}

export type DitherMode = 'tpdf' | 'rpdf' | 'none';

/**
 * Applies Triangular Probability Density Function (TPDF) dithering before quantization.
 * Eliminates harmonic distortion and noise-floor modulation across 24-bit -> 16-bit reductions.
 */
export function applyTpdfDither(
  sample: number,
  bitDepth: 16 | 24,
  rand: () => number = Math.random
): number {
  const lsb = 1 / (bitDepth === 16 ? 32767 : 8388607);
  const r1 = rand() - 0.5;
  const r2 = rand() - 0.5;
  return sample + (r1 + r2) * lsb;
}

/**
 * Applies Rectangular Probability Density Function (RPDF) dithering before quantization.
 * Uniform +/-0.5 LSB white noise PDF with lower RMS noise floor (~-96.3 dBFS at 16-bit).
 */
export function applyRpdfDither(
  sample: number,
  bitDepth: 16 | 24,
  rand: () => number = Math.random
): number {
  const lsb = 1 / (bitDepth === 16 ? 32767 : 8388607);
  return sample + (rand() - 0.5) * lsb;
}

export function getDitherSpecs(
  bitDepth: 16 | 24 | 32,
  dither: DitherMode,
  noiseShaping = false
): {
  noiseFloorDbfs: string;
  label: string;
} {
  if (bitDepth === 32) {
    return { noiseFloorDbfs: 'Lossless 32f', label: '32-bit IEEE Float (Bypassed)' };
  }
  const baseFloor = bitDepth === 16 ? -96.3 : -144.5;
  if (dither === 'tpdf') {
    const floor = (baseFloor + 3.0 - (noiseShaping ? 2.4 : 0)).toFixed(1);
    return {
      noiseFloorDbfs: `${floor} dBFS`,
      label: `${bitDepth}-bit TPDF${noiseShaping ? ' + Shaper' : ''}`,
    };
  }
  if (dither === 'rpdf') {
    const floor = (baseFloor - (noiseShaping ? 2.0 : 0)).toFixed(1);
    return {
      noiseFloorDbfs: `${floor} dBFS`,
      label: `${bitDepth}-bit RPDF${noiseShaping ? ' + Shaper' : ''}`,
    };
  }
  return {
    noiseFloorDbfs: `${baseFloor.toFixed(1)} dBFS (Truncated)`,
    label: `${bitDepth}-bit Truncate (No Dither)`,
  };
}

/**
 * High-quality mastering pass: optional integrated LUFS loudness normalization
 * followed by True-Peak ceiling safety protection.
 */
export function applyHighQualityMasterPass(
  left: Float32Array,
  right: Float32Array,
  options: {
    normalizeToLufs: number | null;
    truePeakCeilingDb: number; // e.g., -1.0, -0.5, or 0 (off)
  },
  sampleRate = 48000
): {
  left: Float32Array;
  right: Float32Array;
  integratedLufs: number;
  truePeakDb: number;
  gainAppliedDb: number;
} {
  const len = left.length;
  const outL = new Float32Array(len);
  const outR = new Float32Array(len);

  let gainDb = 0;
  if (options.normalizeToLufs !== null) {
    const currentLufs = calculateIntegratedLufs(left,right,sampleRate);
    if (currentLufs > -65) {
      gainDb = Math.max(-18, Math.min(18, options.normalizeToLufs - currentLufs));
    }
  }

  const normGain = Math.pow(10, gainDb / 20);
  for (let i = 0; i < len; i++) {
    outL[i] = left[i] * normGain;
    outR[i] = (right[i] ?? left[i]) * normGain;
  }

  let peakDb = calculateTruePeakDb(outL, outR);
  let ceilingScale = 1;
  if (options.truePeakCeilingDb < 0 && peakDb > options.truePeakCeilingDb) {
    const overDb = peakDb - options.truePeakCeilingDb;
    ceilingScale = Math.pow(10, -overDb / 20);
    gainDb -= overDb;
    const ceilingLin = Math.pow(10, options.truePeakCeilingDb / 20);
    for (let i = 0; i < len; i++) {
      outL[i] = Math.max(-ceilingLin, Math.min(ceilingLin, outL[i] * ceilingScale));
      outR[i] = Math.max(-ceilingLin, Math.min(ceilingLin, outR[i] * ceilingScale));
    }
    peakDb = calculateTruePeakDb(outL, outR);
  }

  const integratedLufs = calculateIntegratedLufs(outL,outR,sampleRate);
  return {
    left: outL,
    right: outR,
    integratedLufs: Number(integratedLufs.toFixed(1)),
    truePeakDb: Number(peakDb.toFixed(2)),
    gainAppliedDb: Number(gainDb.toFixed(2)),
  };
}

/**
 * Encodes stereo Float32 PCM channels into a standard RIFF WAVE ArrayBuffer
 * supporting 16-bit PCM, 24-bit PCM, and 32-bit IEEE Float with TPDF/RPDF dithering
 * and optional 1st-order error-feedback noise shaping.
 */
export function encodeWavBuffer(
  channels: Float32Array[],
  sampleRate: number,
  bitDepth: 16 | 24 | 32,
  dither: DitherMode = 'tpdf',
  noiseShaping = false
): ArrayBuffer {
  const numChannels = channels.length;
  const numFrames = channels[0]?.length ?? 0;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, bitDepth === 32 ? 3 : 1, true); // 3 = IEEE float, 1 = PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  const maxInt = bitDepth === 16 ? 32767 : 8388607;
  const lsb = 1 / maxInt;
  const prevError = new Float64Array(numChannels);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const raw = channels[ch][i] ?? 0;
      if (bitDepth === 32) {
        view.setFloat32(offset, raw, true);
        offset += 4;
      } else {
        const shaped =
          noiseShaping && dither !== 'none' ? raw - 0.65 * prevError[ch] : raw;
        let s = shaped;
        if (dither === 'tpdf') s = applyTpdfDither(shaped, bitDepth);
        else if (dither === 'rpdf') s = applyRpdfDither(shaped, bitDepth);

        const clamped = Math.max(-1, Math.min(1, s));
        const intVal = Math.round(clamped * maxInt);
        const quantized = intVal / maxInt;
        prevError[ch] = Math.max(-2 * lsb, Math.min(2 * lsb, quantized - shaped));

        if (bitDepth === 24) {
          view.setUint8(offset, intVal & 0xff);
          view.setUint8(offset + 1, (intVal >> 8) & 0xff);
          view.setUint8(offset + 2, (intVal >> 16) & 0xff);
          offset += 3;
        } else {
          view.setInt16(offset, intVal, true);
          offset += 2;
        }
      }
    }
  }

  return buffer;
}
