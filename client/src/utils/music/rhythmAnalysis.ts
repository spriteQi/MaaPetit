import type {
  RhythmAnalysis,
  RhythmHit,
  TileCounts,
  TileHit,
  TilePlan,
  TileStep,
} from './types';
import { midiNoteName } from './tileMapping';

/** Length of a tile tap used for one rhythm hit. */
export const RHYTHM_TAP_DURATION_MS = 90;
/** Leave a small release gap so the next hit can re-trigger the same key. */
export const RHYTHM_RETRIGGER_GAP_MS = 20;
export const RHYTHM_MIN_EVENT_MS = 60;

const TARGET_RATE = 16000;
const FRAME_SIZE = 512;
const HOP_SECONDS = 0.01;
const PEAK_RADIUS_SECONDS = 0.045;
const BACKGROUND_RADIUS_SECONDS = 0.35;
const MIN_ONSET_INTERVAL_SECONDS = 0.09;
/** Below about -50 dBFS a track is treated as empty room/hiss, not rhythm. */
const MIN_SIGNAL_PEAK = 0.003;

/**
 * In-place radix-2 FFT. The input arrays must both have a power-of-two length.
 * Kept local to this module so the mature pitch detector stays untouched.
 */
function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    const wr0 = Math.cos(angle);
    const wi0 = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let wr = 1;
      let wi = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const vr = re[b] * wr - im[b] * wi;
        const vi = re[b] * wi + im[b] * wr;
        const ur = re[a];
        const ui = im[a];
        re[a] = ur + vr;
        im[a] = ui + vi;
        re[b] = ur - vr;
        im[b] = ui - vi;
        const nextWr = wr * wr0 - wi * wi0;
        wi = wr * wi0 + wi * wr0;
        wr = nextWr;
      }
    }
  }
}

/**
 * Box-filter and decimate to around 16 kHz. The exact rate is the original
 * rate divided by an integer, which keeps the sample positions deterministic.
 */
function decimate(samples: Float32Array, sampleRate: number): { data: Float32Array; rate: number } {
  const factor = Math.max(1, Math.floor(sampleRate / TARGET_RATE));
  if (factor === 1) return { data: samples, rate: sampleRate };
  const length = Math.floor(samples.length / factor);
  const data = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    let sum = 0;
    const offset = i * factor;
    for (let j = 0; j < factor; j++) sum += samples[offset + j];
    data[i] = sum / factor;
  }
  return { data, rate: sampleRate / factor };
}

/**
 * Positive log-magnitude spectral flux. Onsets appear as local peaks while a
 * sustained note (even a loud one) soon flattens out and contributes almost
 * nothing to the flux afterwards.
 */
function onsetStrength(
  samples: Float32Array,
  sampleRate: number,
): { flux: Float32Array; frameRate: number; frameCenterFrames: number } {
  const { data, rate } = decimate(samples, sampleRate);
  const hop = Math.max(1, Math.round(rate * HOP_SECONDS));
  const frameRate = rate / hop;
  if (data.length < FRAME_SIZE) return { flux: new Float32Array(0), frameRate, frameCenterFrames: 0 };

  const window = new Float32Array(FRAME_SIZE);
  for (let i = 0; i < FRAME_SIZE; i++) {
    window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FRAME_SIZE - 1));
  }
  const frames = Math.floor((data.length - FRAME_SIZE) / hop) + 1;
  const flux = new Float32Array(frames);
  const re = new Float32Array(FRAME_SIZE);
  const im = new Float32Array(FRAME_SIZE);
  const previous = new Float32Array(FRAME_SIZE / 2);
  const bins = FRAME_SIZE / 2;

  for (let frame = 0; frame < frames; frame++) {
    const offset = frame * hop;
    for (let i = 0; i < FRAME_SIZE; i++) {
      re[i] = data[offset + i] * window[i];
      im[i] = 0;
    }
    fft(re, im);
    let sum = 0;
    for (let k = 1; k < bins; k++) {
      const magnitude = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      const logMagnitude = Math.log1p(magnitude);
      const delta = logMagnitude - previous[k];
      if (delta > 0) sum += delta;
      previous[k] = logMagnitude;
    }
    flux[frame] = sum;
  }
  return { flux, frameRate, frameCenterFrames: FRAME_SIZE / 2 / hop };
}

/**
 * Estimate the pulse from the periodicity of the onset envelope using
 * autocorrelation. The range is folded into a practical 70-180 BPM window;
 * it is a practice aid, not a definitive transcription of the time signature.
 */
function estimateBpm(flux: Float32Array, frameRate: number): number | null {
  if (flux.length < Math.ceil(frameRate * 1.2)) return null;
  let mean = 0;
  for (let i = 0; i < flux.length; i++) mean += flux[i];
  mean /= flux.length;
  const centered = new Float32Array(flux.length);
  for (let i = 0; i < flux.length; i++) centered[i] = flux[i] - mean;

  const minLag = Math.max(2, Math.round((60 / 180) * frameRate));
  const maxLag = Math.min(flux.length - 2, Math.round((60 / 55) * frameRate));
  if (maxLag <= minLag) return null;

  let bestLag = -1;
  let bestCorrelation = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let i = 0; i + lag < centered.length; i++) {
      const a = centered[i];
      const b = centered[i + lag];
      dot += a * b;
      normA += a * a;
      normB += b * b;
    }
    const denominator = Math.sqrt(normA * normB);
    const correlation = denominator > 1e-12 ? dot / denominator : 0;
    if (correlation > bestCorrelation + 1e-6) {
      bestCorrelation = correlation;
      bestLag = lag;
    }
  }
  if (bestLag < 0 || bestCorrelation < 0.18) return null;

  let bpm = (60 * frameRate) / bestLag;
  while (bpm < 70) bpm *= 2;
  while (bpm > 180) bpm /= 2;
  return Math.round(bpm);
}

/**
 * Detect note/percussion attacks without using pitch information. This works
 * for humming, clapping, drum tracks, and BGM (where vocals simply count as
 * another attack); it intentionally does not attempt source separation.
 */
export function detectRhythmAnalysis(samples: Float32Array, sampleRate: number): RhythmAnalysis {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || samples.length === 0) {
    return { hits: [], bpm: null };
  }
  let signalPeak = 0;
  for (let i = 0; i < samples.length; i++) {
    const magnitude = Math.abs(samples[i]);
    if (magnitude > signalPeak) signalPeak = magnitude;
  }
  if (signalPeak < MIN_SIGNAL_PEAK) return { hits: [], bpm: null };
  const { flux, frameRate, frameCenterFrames } = onsetStrength(samples, sampleRate);
  if (flux.length === 0) return { hits: [], bpm: null };

  let globalMax = 0;
  for (let i = 0; i < flux.length; i++) globalMax = Math.max(globalMax, flux[i]);
  if (!(globalMax > 1e-3)) return { hits: [], bpm: null };

  const prefix = new Float64Array(flux.length + 1);
  const prefixSquares = new Float64Array(flux.length + 1);
  for (let i = 0; i < flux.length; i++) {
    prefix[i + 1] = prefix[i] + flux[i];
    prefixSquares[i + 1] = prefixSquares[i] + flux[i] * flux[i];
  }
  const backgroundRadius = Math.max(2, Math.round(BACKGROUND_RADIUS_SECONDS * frameRate));
  const peakRadius = Math.max(1, Math.round(PEAK_RADIUS_SECONDS * frameRate));

  const strengths = new Float32Array(flux.length);
  for (let i = 0; i < flux.length; i++) {
    const from = Math.max(0, i - backgroundRadius);
    const to = Math.min(flux.length, i + backgroundRadius + 1);
    const count = to - from;
    const mean = (prefix[to] - prefix[from]) / count;
    const variance = Math.max(0, (prefixSquares[to] - prefixSquares[from]) / count - mean * mean);
    const threshold = Math.max(globalMax * 0.06, mean + Math.sqrt(variance) * 0.9);
    if (flux[i] <= threshold) continue;

    let isPeak = true;
    const peakFrom = Math.max(0, i - peakRadius);
    const peakTo = Math.min(flux.length, i + peakRadius + 1);
    for (let j = peakFrom; j < peakTo; j++) {
      if (j !== i && flux[j] > flux[i]) {
        isPeak = false;
        break;
      }
    }
    if (isPeak) strengths[i] = flux[i] - mean;
  }

  const minimumGap = Math.round(MIN_ONSET_INTERVAL_SECONDS * frameRate);
  const selected: Array<{ frame: number; strength: number }> = [];
  for (let i = 0; i < flux.length; i++) {
    if (strengths[i] <= 0) continue;
    const candidate = { frame: i, strength: strengths[i] };
    const previous = selected[selected.length - 1];
    if (previous && i - previous.frame < minimumGap) {
      if (candidate.strength > previous.strength) selected[selected.length - 1] = candidate;
      continue;
    }
    selected.push(candidate);
  }
  if (selected.length === 0) return { hits: [], bpm: null };

  // A sustained tone can leave tiny spectral-flux ripples from FFT leakage.
  // They are a few percent of a real attack, so ignore peaks far below the
  // strongest detected onset instead of turning them into phantom taps.
  let selectedLoudest = 0;
  for (const item of selected) {
    if (item.strength > selectedLoudest) selectedLoudest = item.strength;
  }
  const meaningful = selected.filter((item) => item.strength >= selectedLoudest * 0.14);
  if (meaningful.length === 0) return { hits: [], bpm: null };

  let loudest = -Infinity;
  let quietest = Infinity;
  for (const item of meaningful) {
    if (item.strength > loudest) loudest = item.strength;
    if (item.strength < quietest) quietest = item.strength;
  }
  const dynamic = loudest > 0 ? (loudest - quietest) / loudest : 0;
  const accentCutoff = loudest * 0.85;
  const hits: RhythmHit[] = meaningful.map((item) => {
    // Frame i covers [i*hop, i*hop+FRAME_SIZE) at the decimated rate. Its
    // center time is independent of both the original and decimated rates.
    const time = Math.max(0, (item.frame + frameCenterFrames) / frameRate);
    return {
      start: Number(time.toFixed(3)),
      confidence: Number(Math.min(1, Math.max(0, item.strength / loudest)).toFixed(3)),
      accent: meaningful.length >= 3 && dynamic > 0.1 && item.strength >= accentCutoff,
    };
  });

  return { hits, bpm: estimateBpm(flux, frameRate) };
}

/**
 * Turn rhythm hits into the same TilePlan shape used by templates and
 * auto-play. Every attack is a single Do tap: the player can use one physical
 * tile/key and vary only the timing. Pitch is not inferred in this mode.
 */
export function buildRhythmTilePlan(rhythm: RhythmAnalysis): TilePlan | null {
  const hits = rhythm.hits ?? [];
  if (hits.length === 0) return null;
  const counts: TileCounts = { do: hits.length, re: 0, mi: 0, fa: 0, sol: 0, la: 0, ti: 0, doHigh: 0 };
  const targetMidi = 60;
  const steps: TileStep[] = hits.map((hit, index) => {
    const next = hits[index + 1];
    const gapMs = next ? Math.round((next.start - hit.start) * 1000) : Number.POSITIVE_INFINITY;
    const durationMs = Math.max(
      RHYTHM_MIN_EVENT_MS,
      Math.min(RHYTHM_TAP_DURATION_MS, gapMs - RHYTHM_RETRIGGER_GAP_MS),
    );
    const tile: TileHit = {
      tileId: 'do',
      sourceMidi: targetMidi,
      targetMidi,
      pitchShift: 0,
      folded: false,
      deviation: 0,
      confidence: hit.confidence,
    };
    return {
      index,
      start: hit.start,
      end: Number((hit.start + durationMs / 1000).toFixed(3)),
      tiles: [tile],
      folded: false,
      collapsedCount: 0,
    };
  });
  return {
    anchorMidi: targetMidi,
    tonicPitchClass: 0,
    anchorName: midiNoteName(targetMidi),
    steps,
    counts,
    combos: [],
    totalSteps: steps.length,
    totalNotes: steps.length,
    foldedCount: 0,
    snappedCount: 0,
    collapsedCount: 0,
    droppedCount: 0,
    cost: 0,
  };
}
