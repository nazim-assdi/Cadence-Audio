import { useState } from 'react';
import type { ReactNode } from 'react';
import type { AdvancedFxState } from '../types/daw';

interface AdvancedEffectsPanelProps {
  value: AdvancedFxState;
  onChange: (patch: Partial<AdvancedFxState>) => void;
  onRenderHarmonizer: () => void;
  onRenderAdvanced: () => Promise<void>;
}

function Toggle({ value, onChange }: { value: boolean; onChange: (next: boolean) => void }) {
  return (
    <button
      type="button"
      aria-pressed={value}
      onClick={() => onChange(!value)}
      className={`px-2.5 py-1 rounded border text-[11px] font-semibold ${value
        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
        : 'bg-[#0E1014] border-white/[0.1] text-[#9CA3AF]'}`}
    >
      {value ? 'ACTIVE' : 'BYPASS'}
    </button>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (next: number) => void;
}) {
  return (
    <label className="block space-y-1.5 text-[11px]">
      <span className="flex items-center justify-between gap-3 text-[#9CA3AF]">
        <span>{label}</span>
        <span className="font-mono tabular-nums text-[#D1D5DB]">{Number(value.toFixed(2))}{unit}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="studio-slider w-full"
      />
    </label>
  );
}

function Card({
  title,
  subtitle,
  enabled,
  onToggle,
  children,
}: {
  title: string;
  subtitle: string;
  enabled: boolean;
  onToggle: (next: boolean) => void;
  children: ReactNode;
}) {
  return (
    <section className="rounded-lg border border-white/[0.08] bg-[#13161D] p-4 space-y-3 min-w-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-[#F3F4F6]">{title}</h3>
          <p className="text-[10px] leading-relaxed text-[#7D8795] mt-1">{subtitle}</p>
        </div>
        <Toggle value={enabled} onChange={onToggle} />
      </div>
      {children}
    </section>
  );
}

export function AdvancedEffectsPanel({ value: fx, onChange, onRenderHarmonizer, onRenderAdvanced }: AdvancedEffectsPanelProps) {
  const [renderingHarmony, setRenderingHarmony] = useState(false);
  const [renderingAdvanced, setRenderingAdvanced] = useState(false);
  const [renderMessage, setRenderMessage] = useState<string | null>(null);

  const renderHarmony = async () => {
    setRenderingHarmony(true);
    try {
      onRenderHarmonizer();
    } finally {
      window.setTimeout(() => setRenderingHarmony(false), 500);
    }
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-4">
      <div className="max-w-7xl mx-auto space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#F3F4F6]">Advanced Creative FX · 32 Processors</h2>
            <p className="text-xs text-[#7D8795] mt-1">
              Expanded studio DSP suite · Track level · Settings are saved inside the project
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 rounded bg-[#0E1014] border border-white/[0.08] text-[10px] text-[#9CA3AF]">
              OFFLINE CLIP RENDER
            </span>
            <button
              type="button"
              disabled={renderingAdvanced}
              onClick={async () => {
                setRenderingAdvanced(true);
                setRenderMessage(null);
                try {
                  await onRenderAdvanced();
                  setRenderMessage('Advanced FX render completed.');
                } catch (error) {
                  setRenderMessage(error instanceof Error ? error.message : 'Render failed.');
                } finally {
                  setRenderingAdvanced(false);
                }
              }}
              className="px-3 py-2 rounded bg-amber-500 text-[#111318] text-xs font-semibold disabled:opacity-50"
            >
              {renderingAdvanced ? 'Rendering selected clip…' : 'Render enabled FX to selected clip'}
            </button>
          </div>
        </div>

        {renderMessage && <p role="status" className="text-xs text-emerald-300">{renderMessage}</p>}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
          <Card title="1 · De-Plosive" subtitle="Low-frequency air bursts from P/B consonants; a variable subsonic/high-pass stage." enabled={fx.dePlosiveEnabled} onToggle={(v) => onChange({ dePlosiveEnabled: v })}>
            <Slider label="High-pass cutoff" value={fx.dePlosiveCutoffHz} min={45} max={220} step={5} unit=" Hz" onChange={(v) => onChange({ dePlosiveCutoffHz: v })} />
          </Card>

          <Card title="2 · De-Reverb / Room Tail Reducer" subtitle="Adaptive downward expansion reduces low-level room tails. It does not perform blind source separation." enabled={fx.deReverbEnabled} onToggle={(v) => onChange({ deReverbEnabled: v })}>
            <Slider label="Gate threshold" value={fx.deReverbThresholdDb} min={-65} max={-12} unit=" dB" onChange={(v) => onChange({ deReverbThresholdDb: v })} />
            <Slider label="Tail reduction" value={fx.deReverbReductionDb} min={0} max={30} unit=" dB" onChange={(v) => onChange({ deReverbReductionDb: v })} />
          </Card>

          <Card title="4 · Vocoder & Talkbox" subtitle="Voice-controlled filterbank driven by an internal oscillator carrier." enabled={fx.vocoderEnabled} onToggle={(v) => onChange({ vocoderEnabled: v })}>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-[11px] text-[#9CA3AF] space-y-1">
                <span className="block">Carrier waveform</span>
                <select value={fx.vocoderCarrier} onChange={(e) => onChange({ vocoderCarrier: e.target.value as AdvancedFxState['vocoderCarrier'] })} className="w-full bg-[#0E1014] rounded border border-white/[0.1] px-2 py-1.5 text-[#E5E7EB]">
                  <option value="sawtooth">Sawtooth</option><option value="square">Square</option>
                </select>
              </label>
              <Slider label="Carrier frequency" value={fx.vocoderFrequencyHz} min={55} max={440} step={1} unit=" Hz" onChange={(v) => onChange({ vocoderFrequencyHz: v })} />
            </div>
            <Slider label="Vocoder wet mix" value={fx.vocoderMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ vocoderMix: v })} />
            <Slider label="Filter bands" value={fx.vocoderBands} min={4} max={16} step={1} onChange={(v) => onChange({ vocoderBands: v })} />
            <div className="flex items-center justify-between border-t border-white/[0.08] pt-3">
              <div>
                <span className="text-xs text-[#D1D5DB]">Talkbox formant layer</span>
                <p className="text-[10px] text-[#7D8795]">Formant emphasis over the carrier voice</p>
              </div>
              <Toggle value={fx.talkboxEnabled} onChange={(v) => onChange({ talkboxEnabled: v })} />
            </div>
            <Slider label="Mouth / vowel position" value={fx.talkboxFormant} min={0} max={1} step={0.01} onChange={(v) => onChange({ talkboxFormant: v })} />
            <Slider label="Talkbox mix" value={fx.talkboxMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ talkboxMix: v })} />
          </Card>

          <Card title="4 · Ring Modulator" subtitle="Multiplies the input by an oscillator for metallic and inharmonic tones." enabled={fx.ringModEnabled} onToggle={(v) => onChange({ ringModEnabled: v })}>
            <Slider label="Modulator frequency" value={fx.ringModFrequencyHz} min={20} max={2000} step={1} unit=" Hz" onChange={(v) => onChange({ ringModFrequencyHz: v })} />
            <Slider label="Wet mix" value={fx.ringModMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ ringModMix: v })} />
          </Card>

          <Card title="5 · Auto-Pan" subtitle="LFO-driven stereo position movement." enabled={fx.autoPanEnabled} onToggle={(v) => onChange({ autoPanEnabled: v })}>
            <Slider label="LFO rate" value={fx.autoPanRateHz} min={0.05} max={8} step={0.05} unit=" Hz" onChange={(v) => onChange({ autoPanRateHz: v })} />
            <Slider label="Pan depth" value={fx.autoPanDepth} min={0} max={1} step={0.01} onChange={(v) => onChange({ autoPanDepth: v })} />
          </Card>

          <Card title="5 · Tremolo" subtitle="LFO-driven amplitude movement, independent of Auto-Pan." enabled={fx.tremoloEnabled} onToggle={(v) => onChange({ tremoloEnabled: v })}>
            <Slider label="Rate" value={fx.tremoloRateHz} min={0.1} max={18} step={0.1} unit=" Hz" onChange={(v) => onChange({ tremoloRateHz: v })} />
            <Slider label="Depth" value={fx.tremoloDepth} min={0} max={1} step={0.01} onChange={(v) => onChange({ tremoloDepth: v })} />
          </Card>

          <Card title="6 · Bitcrusher / Downsampler" subtitle="Offline sample-hold reduction and bit-depth quantization are both applied when rendered." enabled={fx.bitcrusherEnabled} onToggle={(v) => onChange({ bitcrusherEnabled: v })}>
            <Slider label="Bit depth" value={fx.bitcrusherBits} min={2} max={16} step={1} unit=" bit" onChange={(v) => onChange({ bitcrusherBits: v })} />
            <Slider label="Target sample rate" value={fx.bitcrusherSampleRate} min={2000} max={48000} step={250} unit=" Hz" onChange={(v) => onChange({ bitcrusherSampleRate: v })} />
          </Card>

          <Card title="7 · Envelope Follower" subtitle="Tracks the input envelope and provides a smoothed control signal for modulation targets." enabled={fx.envelopeFollowerEnabled} onToggle={(v) => onChange({ envelopeFollowerEnabled: v })}>
            <Slider label="Attack" value={fx.envelopeFollowerAttackMs} min={1} max={150} step={1} unit=" ms" onChange={(v) => onChange({ envelopeFollowerAttackMs: v })} />
            <Slider label="Release" value={fx.envelopeFollowerReleaseMs} min={10} max={1000} step={5} unit=" ms" onChange={(v) => onChange({ envelopeFollowerReleaseMs: v })} />
            <Slider label="Modulation depth" value={fx.envelopeFollowerDepth} min={0} max={1} step={0.01} onChange={(v) => onChange({ envelopeFollowerDepth: v })} />
          </Card>

          <Card title="8 · Sub-Bass Enhancer" subtitle="Adds a controlled low-frequency sine layer, keyed by the track's low-band envelope; not a pitch-tracked octave divider." enabled={fx.subBassEnabled} onToggle={(v) => onChange({ subBassEnabled: v })}>
            <Slider label="Sub oscillator" value={fx.subBassFrequencyHz} min={25} max={90} step={1} unit=" Hz" onChange={(v) => onChange({ subBassFrequencyHz: v })} />
            <Slider label="Sub level" value={fx.subBassMix} min={0} max={0.5} step={0.005} onChange={(v) => onChange({ subBassMix: v })} />
          </Card>

          <Card title="9 · Vocal Doubler / Widener" subtitle="Short modulated delay for a double-tracked impression; does not synthesize a separate harmony line." enabled={fx.vocalDoublerEnabled} onToggle={(v) => onChange({ vocalDoublerEnabled: v })}>
            <Slider label="Delay time" value={fx.vocalDoublerDelayMs} min={8} max={45} step={1} unit=" ms" onChange={(v) => onChange({ vocalDoublerDelayMs: v })} />
            <Slider label="Detune / modulation" value={fx.vocalDoublerDetuneCents} min={0} max={25} step={0.5} unit=" cents" onChange={(v) => onChange({ vocalDoublerDetuneCents: v })} />
            <Slider label="Wet mix" value={fx.vocalDoublerMix} min={0} max={0.8} step={0.01} onChange={(v) => onChange({ vocalDoublerMix: v })} />
          </Card>

          <Card title="10 · Vinyl / Tape Simulation" subtitle="Adds controlled tape-style wow/flutter modulation and low-level record surface texture." enabled={fx.vinylEnabled} onToggle={(v) => onChange({ vinylEnabled: v })}>
            <Slider label="Crackle amount" value={fx.vinylCrackle} min={0} max={1} step={0.01} onChange={(v) => onChange({ vinylCrackle: v })} />
            <Slider label="Wow / flutter" value={fx.vinylWow} min={0} max={1} step={0.01} onChange={(v) => onChange({ vinylWow: v })} />
            <Slider label="Noise floor" value={fx.vinylNoise} min={0} max={0.2} step={0.005} onChange={(v) => onChange({ vinylNoise: v })} />
          </Card>

          <Card title="11 · Resonator" subtitle="Tuned band-pass resonance adds a pitched ring to the source." enabled={fx.resonatorEnabled} onToggle={(v) => onChange({ resonatorEnabled: v })}>
            <Slider label="Resonance frequency" value={fx.resonatorFrequencyHz} min={80} max={12000} step={10} unit=" Hz" onChange={(v) => onChange({ resonatorFrequencyHz: v })} />
            <Slider label="Q" value={fx.resonatorQ} min={0.5} max={24} step={0.1} onChange={(v) => onChange({ resonatorQ: v })} />
            <Slider label="Wet mix" value={fx.resonatorMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ resonatorMix: v })} />
          </Card>

          <Card title="12 · Envelope Shaper / Gate" subtitle="Adaptive downward expansion controls low-level tails; clip-level attack/sustain shaping remains available in Phase & Transients." enabled={fx.envelopeShaperEnabled} onToggle={(v) => onChange({ envelopeShaperEnabled: v })}>
            <Slider label="Gate threshold" value={fx.envelopeShaperThresholdDb} min={-70} max={-12} unit=" dB" onChange={(v) => onChange({ envelopeShaperThresholdDb: v })} />
            <Slider label="Release" value={fx.envelopeShaperReleaseMs} min={10} max={1000} step={5} unit=" ms" onChange={(v) => onChange({ envelopeShaperReleaseMs: v })} />
          </Card>

          <Card title="13 · Harmonizer / Pitch Quantizer" subtitle="Render a pitch-shifted harmony layer into the selected clip using the existing PSOLA-style offline processor." enabled={fx.harmonizerEnabled} onToggle={(v) => onChange({ harmonizerEnabled: v })}>
            <Slider label="Harmony interval" value={fx.harmonizerSemitones} min={-12} max={12} step={1} unit=" semitones" onChange={(v) => onChange({ harmonizerSemitones: v })} />
            <Slider label="Harmony mix" value={fx.harmonizerMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ harmonizerMix: v })} />
            <button type="button" disabled={!fx.harmonizerEnabled || renderingHarmony} onClick={() => void renderHarmony()} className="px-3 py-2 rounded bg-amber-500 text-[#111318] text-xs font-semibold disabled:opacity-40">
              {renderingHarmony ? 'Rendering…' : 'Render harmony to selected clip'}
            </button>
          </Card>

          <Card title="14 · Dynamic EQ" subtitle="A detector follows the selected band energy and dynamically reduces harsh resonances above a threshold." enabled={fx.dynamicEqEnabled} onToggle={(v) => onChange({ dynamicEqEnabled: v })}>
            <Slider label="Detector / EQ frequency" value={fx.dynamicEqFrequencyHz} min={100} max={12000} step={10} unit=" Hz" onChange={(v) => onChange({ dynamicEqFrequencyHz: v })} />
            <Slider label="Threshold" value={fx.dynamicEqThresholdDb} min={-50} max={0} unit=" dB" onChange={(v) => onChange({ dynamicEqThresholdDb: v })} />
            <Slider label="Maximum cut" value={fx.dynamicEqRangeDb} min={-18} max={0} step={0.5} unit=" dB" onChange={(v) => onChange({ dynamicEqRangeDb: v })} />
          </Card>

          <Card title="15 · Tube / Valve Simulator" subtitle="Uses the WDF-inspired asymmetric tube transfer curve already used by the analog stage." enabled={fx.tubeEnabled} onToggle={(v) => onChange({ tubeEnabled: v })}>
            <Slider label="Tube drive" value={fx.tubeDrive} min={0} max={1} step={0.01} onChange={(v) => onChange({ tubeDrive: v })} />
            <Slider label="Wet mix" value={fx.tubeMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ tubeMix: v })} />
          </Card>

          <Card title="16 · Multi-Tap Delay" subtitle="Four tempo-synced taps with shared feedback and return level." enabled={fx.multiTapEnabled} onToggle={(v) => onChange({ multiTapEnabled: v })}>
            <label className="block text-[11px] text-[#9CA3AF] space-y-1">
              <span className="block">Tap grid</span>
              <select value={fx.multiTapDivision} onChange={(e) => onChange({ multiTapDivision: e.target.value as AdvancedFxState['multiTapDivision'] })} className="w-full bg-[#0E1014] rounded border border-white/[0.1] px-2 py-1.5 text-[#E5E7EB]">
                <option value="1/4">Quarter</option><option value="1/8">Eighth</option><option value="1/8D">Dotted eighth</option><option value="1/16">Sixteenth</option>
              </select>
            </label>
            <Slider label="Feedback" value={fx.multiTapFeedback} min={0} max={0.8} step={0.01} onChange={(v) => onChange({ multiTapFeedback: v })} />
            <Slider label="Wet mix" value={fx.multiTapMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ multiTapMix: v })} />
          </Card>
        </div>
        <div className="border-t border-white/[0.08] pt-5 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-[#F3F4F6]">Expanded DSP Suite · 16 More Effects</h3>
            <p className="text-[10px] text-[#7D8795] mt-1">Offline clip processing. Monophonic pitch tracking works best on an isolated vocal, lead or bass source.</p>
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
          <Card title="1 · Comb Filter" subtitle="Short self-delay with positive or negative feedback creates hollow, metallic notches and resonances." enabled={fx.combFilterEnabled} onToggle={(v) => onChange({ combFilterEnabled: v })}>
            <Slider label="Delay time" value={fx.combFilterDelayMs} min={0.5} max={24} step={0.1} unit=" ms" onChange={(v) => onChange({ combFilterDelayMs: v })} />
            <Slider label="Feedback" value={fx.combFilterFeedback} min={-0.95} max={0.95} step={0.01} onChange={(v) => onChange({ combFilterFeedback: v })} />
            <Slider label="Mix" value={fx.combFilterMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ combFilterMix: v })} />
          </Card>

          <Card title="2 · Frequency Shifter" subtitle="Hilbert single-sideband shifting moves partials by a fixed number of hertz, unlike musical semitone pitch shifting." enabled={fx.frequencyShifterEnabled} onToggle={(v) => onChange({ frequencyShifterEnabled: v })}>
            <Slider label="Shift amount" value={fx.frequencyShiftHz} min={-1500} max={1500} step={1} unit=" Hz" onChange={(v) => onChange({ frequencyShiftHz: v })} />
            <Slider label="Mix" value={fx.frequencyShiftMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ frequencyShiftMix: v })} />
          </Card>

          <Card title="3 · Transient Modulator / Shaper" subtitle="Dedicated attack and sustain contour with adjustable release, separate from the standard track transient control." enabled={fx.transientModulatorEnabled} onToggle={(v) => onChange({ transientModulatorEnabled: v })}>
            <Slider label="Attack" value={fx.transientModAttack} min={-1} max={1} step={0.01} onChange={(v) => onChange({ transientModAttack: v })} />
            <Slider label="Sustain" value={fx.transientModSustain} min={-1} max={1} step={0.01} onChange={(v) => onChange({ transientModSustain: v })} />
            <Slider label="Release" value={fx.transientModReleaseMs} min={20} max={800} step={5} unit=" ms" onChange={(v) => onChange({ transientModReleaseMs: v })} />
            <Slider label="Mix" value={fx.transientModMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ transientModMix: v })} />
          </Card>

          <Card title="5 · Ensemble / Dimension Chorus" subtitle="Multiple phase-offset modulated delay voices create a broad, smooth chorus field." enabled={fx.ensembleEnabled} onToggle={(v) => onChange({ ensembleEnabled: v })}>
            <Slider label="Voices" value={fx.ensembleVoices} min={2} max={6} step={1} onChange={(v) => onChange({ ensembleVoices: v })} />
            <Slider label="Modulation rate" value={fx.ensembleRateHz} min={0.05} max={3} step={0.01} unit=" Hz" onChange={(v) => onChange({ ensembleRateHz: v })} />
            <Slider label="Delay depth" value={fx.ensembleDepthMs} min={1} max={18} step={0.1} unit=" ms" onChange={(v) => onChange({ ensembleDepthMs: v })} />
            <Slider label="Mix" value={fx.ensembleMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ ensembleMix: v })} />
          </Card>

          <Card title="6 · Sub-Bass Synthesizer" subtitle="Tracks upward zero-crossings of a monophonic source and generates a phase-continuous sub-octave layer." enabled={fx.subBassSynthEnabled} onToggle={(v) => onChange({ subBassSynthEnabled: v })}>
            <Slider label="Minimum tracked note" value={fx.subBassSynthMinHz} min={28} max={100} step={1} unit=" Hz" onChange={(v) => onChange({ subBassSynthMinHz: v })} />
            <Slider label="Tracking smoothness" value={fx.subBassSynthTracking} min={0} max={1} step={0.01} onChange={(v) => onChange({ subBassSynthTracking: v })} />
            <Slider label="Sub level" value={fx.subBassSynthMix} min={0} max={0.6} step={0.01} onChange={(v) => onChange({ subBassSynthMix: v })} />
          </Card>

          <Card title="7 · Transient Gate / Envelope Gate" subtitle="Fast attack detector, hold and release pass drum hits while attenuating the spaces between them." enabled={fx.transientGateEnabled} onToggle={(v) => onChange({ transientGateEnabled: v })}>
            <Slider label="Threshold" value={fx.transientGateThresholdDb} min={-65} max={-6} step={1} unit=" dB" onChange={(v) => onChange({ transientGateThresholdDb: v })} />
            <Slider label="Hold" value={fx.transientGateHoldMs} min={0} max={300} step={1} unit=" ms" onChange={(v) => onChange({ transientGateHoldMs: v })} />
            <Slider label="Release" value={fx.transientGateReleaseMs} min={10} max={800} step={5} unit=" ms" onChange={(v) => onChange({ transientGateReleaseMs: v })} />
          </Card>

          <Card title="8 · Feedback Delay Network" subtitle="Four interconnected delay lines with a Hadamard feedback matrix and damped high-frequency decay." enabled={fx.fdnEnabled} onToggle={(v) => onChange({ fdnEnabled: v })}>
            <Slider label="Room / delay size" value={fx.fdnSizeMs} min={15} max={120} step={1} unit=" ms" onChange={(v) => onChange({ fdnSizeMs: v })} />
            <Slider label="Feedback / decay" value={fx.fdnFeedback} min={0} max={0.88} step={0.01} onChange={(v) => onChange({ fdnFeedback: v })} />
            <Slider label="Damping" value={fx.fdnDampingHz} min={800} max={16000} step={100} unit=" Hz" onChange={(v) => onChange({ fdnDampingHz: v })} />
            <Slider label="Wet mix" value={fx.fdnMix} min={0} max={0.8} step={0.01} onChange={(v) => onChange({ fdnMix: v })} />
          </Card>

          <Card title="9 · Gate / Expander" subtitle="Downward expansion with a configurable ratio and attenuation range for noise-floor control." enabled={fx.gateExpanderEnabled} onToggle={(v) => onChange({ gateExpanderEnabled: v })}>
            <Slider label="Threshold" value={fx.gateExpanderThresholdDb} min={-70} max={-8} step={1} unit=" dB" onChange={(v) => onChange({ gateExpanderThresholdDb: v })} />
            <Slider label="Expansion ratio" value={fx.gateExpanderRatio} min={1} max={12} step={0.1} onChange={(v) => onChange({ gateExpanderRatio: v })} />
            <Slider label="Maximum reduction" value={fx.gateExpanderRangeDb} min={0} max={60} step={1} unit=" dB" onChange={(v) => onChange({ gateExpanderRangeDb: v })} />
            <Slider label="Attack" value={fx.gateExpanderAttackMs} min={0.5} max={80} step={0.5} unit=" ms" onChange={(v) => onChange({ gateExpanderAttackMs: v })} />
            <Slider label="Release" value={fx.gateExpanderReleaseMs} min={10} max={1000} step={5} unit=" ms" onChange={(v) => onChange({ gateExpanderReleaseMs: v })} />
          </Card>

          <Card title="10 · De-Bigger / Low-Frequency Resonator" subtitle="A tunable low-end bell cut tightens boom around the selected bass resonance." enabled={fx.deBiggerEnabled} onToggle={(v) => onChange({ deBiggerEnabled: v })}>
            <Slider label="Focus frequency" value={fx.deBiggerFrequencyHz} min={35} max={260} step={1} unit=" Hz" onChange={(v) => onChange({ deBiggerFrequencyHz: v })} />
            <Slider label="Q / bandwidth" value={fx.deBiggerQ} min={0.5} max={8} step={0.1} onChange={(v) => onChange({ deBiggerQ: v })} />
            <Slider label="Cut amount" value={fx.deBiggerCutDb} min={0} max={12} step={0.1} unit=" dB" onChange={(v) => onChange({ deBiggerCutDb: v })} />
          </Card>

          <Card title="11 · Envelope Filter / Auto-Wah" subtitle="An amplitude follower sweeps a resonant band-pass filter for funk guitar and animated sound design." enabled={fx.autoWahEnabled} onToggle={(v) => onChange({ autoWahEnabled: v })}>
            <Slider label="Sensitivity" value={fx.autoWahSensitivity} min={0.1} max={2} step={0.01} onChange={(v) => onChange({ autoWahSensitivity: v })} />
            <Slider label="Minimum frequency" value={fx.autoWahMinHz} min={100} max={1200} step={10} unit=" Hz" onChange={(v) => onChange({ autoWahMinHz: v })} />
            <Slider label="Maximum frequency" value={fx.autoWahMaxHz} min={800} max={6000} step={25} unit=" Hz" onChange={(v) => onChange({ autoWahMaxHz: v })} />
            <Slider label="Resonance Q" value={fx.autoWahQ} min={0.5} max={12} step={0.1} onChange={(v) => onChange({ autoWahQ: v })} />
            <Slider label="Mix" value={fx.autoWahMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ autoWahMix: v })} />
          </Card>

          <Card title="12 · Resonant Low-Pass / High-Pass" subtitle="Resonance and LFO cutoff movement create DJ sweeps and filter builds." enabled={fx.resonantFilterEnabled} onToggle={(v) => onChange({ resonantFilterEnabled: v })}>
            <label className="block text-[11px] text-[#9CA3AF] space-y-1">
              <span className="block">Filter topology</span>
              <select value={fx.resonantFilterType} onChange={(e) => onChange({ resonantFilterType: e.target.value as AdvancedFxState['resonantFilterType'] })} className="w-full bg-[#0E1014] rounded border border-white/[0.1] px-2 py-1.5 text-[#E5E7EB]">
                <option value="lowpass">Resonant low-pass</option><option value="highpass">Resonant high-pass</option>
              </select>
            </label>
            <Slider label="Cutoff frequency" value={fx.resonantFilterCutoffHz} min={40} max={18000} step={10} unit=" Hz" onChange={(v) => onChange({ resonantFilterCutoffHz: v })} />
            <Slider label="Resonance" value={fx.resonantFilterResonance} min={0.5} max={14} step={0.1} onChange={(v) => onChange({ resonantFilterResonance: v })} />
            <Slider label="Sweep range" value={fx.resonantFilterSweepHz} min={0} max={12000} step={25} unit=" Hz" onChange={(v) => onChange({ resonantFilterSweepHz: v })} />
            <Slider label="LFO rate" value={fx.resonantFilterRateHz} min={0.02} max={8} step={0.02} unit=" Hz" onChange={(v) => onChange({ resonantFilterRateHz: v })} />
            <Slider label="Mix" value={fx.resonantFilterMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ resonantFilterMix: v })} />
          </Card>

          <Card title="13 · Pitch Quantizer / Hard-Tune" subtitle="Monophonic autocorrelation pitch tracking snaps detected notes to the selected key and scale." enabled={fx.hardTuneEnabled} onToggle={(v) => onChange({ hardTuneEnabled: v })}>
            <label className="block text-[11px] text-[#9CA3AF] space-y-1">
              <span className="block">Root key</span>
              <select value={fx.hardTuneKey} onChange={(e) => onChange({ hardTuneKey: e.target.value })} className="w-full bg-[#0E1014] rounded border border-white/[0.1] px-2 py-1.5 text-[#E5E7EB]">
                {['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'].map((key) => <option key={key} value={key}>{key}</option>)}
              </select>
            </label>
            <label className="block text-[11px] text-[#9CA3AF] space-y-1">
              <span className="block">Scale</span>
              <select value={fx.hardTuneScale} onChange={(e) => onChange({ hardTuneScale: e.target.value as AdvancedFxState['hardTuneScale'] })} className="w-full bg-[#0E1014] rounded border border-white/[0.1] px-2 py-1.5 text-[#E5E7EB]">
                {['Major', 'Minor', 'Chromatic', 'Pentatonic'].map((scale) => <option key={scale} value={scale}>{scale}</option>)}
              </select>
            </label>
            <Slider label="Retune speed" value={fx.hardTuneSpeedMs} min={1} max={200} step={1} unit=" ms" onChange={(v) => onChange({ hardTuneSpeedMs: v })} />
            <Slider label="Correction mix" value={fx.hardTuneMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ hardTuneMix: v })} />
          </Card>

          <Card title="14 · Mid-Side Processor" subtitle="Independent mid and side gain controls with side-width management for stereo sources." enabled={fx.midSideProcessorEnabled} onToggle={(v) => onChange({ midSideProcessorEnabled: v })}>
            <Slider label="Mid level" value={fx.midSideMidGainDb} min={-24} max={12} step={0.1} unit=" dB" onChange={(v) => onChange({ midSideMidGainDb: v })} />
            <Slider label="Side level" value={fx.midSideSideGainDb} min={-24} max={12} step={0.1} unit=" dB" onChange={(v) => onChange({ midSideSideGainDb: v })} />
            <Slider label="Side width" value={fx.midSideWidth} min={0} max={2} step={0.01} onChange={(v) => onChange({ midSideWidth: v })} />
          </Card>

          <Card title="15 · Transient Shaper Pro" subtitle="Punch and tail shaping with an independent release contour and wet/dry control." enabled={fx.transientShaperProEnabled} onToggle={(v) => onChange({ transientShaperProEnabled: v })}>
            <Slider label="Attack punch" value={fx.transientShaperProAttack} min={-1} max={1} step={0.01} onChange={(v) => onChange({ transientShaperProAttack: v })} />
            <Slider label="Sustain / tail" value={fx.transientShaperProSustain} min={-1} max={1} step={0.01} onChange={(v) => onChange({ transientShaperProSustain: v })} />
            <Slider label="Release" value={fx.transientShaperProReleaseMs} min={15} max={1000} step={5} unit=" ms" onChange={(v) => onChange({ transientShaperProReleaseMs: v })} />
            <Slider label="Mix" value={fx.transientShaperProMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ transientShaperProMix: v })} />
          </Card>

          <Card title="16 · Tape Hysteresis & Flutter" subtitle="Tape-style magnetic hysteresis saturation combined with wow and flutter modulation." enabled={fx.tapeFlutterEnabled} onToggle={(v) => onChange({ tapeFlutterEnabled: v })}>
            <Slider label="Flutter amount" value={fx.tapeFlutterAmount} min={0} max={1} step={0.01} onChange={(v) => onChange({ tapeFlutterAmount: v })} />
            <Slider label="Flutter rate" value={fx.tapeFlutterRateHz} min={1} max={18} step={0.1} unit=" Hz" onChange={(v) => onChange({ tapeFlutterRateHz: v })} />
            <Slider label="Hysteresis drive" value={fx.tapeHysteresisDrive} min={0} max={0.8} step={0.01} onChange={(v) => onChange({ tapeHysteresisDrive: v })} />
            <Slider label="Mix" value={fx.tapeFlutterMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ tapeFlutterMix: v })} />
          </Card>
          </div>
        </div>
        <p className="text-[10px] text-[#768293] leading-relaxed">
          All Advanced FX toggles and values are processed together when you render. This creates a new processed audio source for the selected clip; Undo can restore the previous project state.
        </p>
      </div>
    </div>
  );
}
