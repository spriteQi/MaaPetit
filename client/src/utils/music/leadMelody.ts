import type { NoteEvent } from './types';

/**
 * Reference-style lead-sheet transcription for monophonic material.
 *
 * The pitch tracker is an independent TypeScript implementation of the ideas
 * used by xingbugudi-music-tool v2.1.0:
 *   1. a harmonic pitch-class profile for each 40 ms frame;
 *   2. a Viterbi path that chooses one sung/played lead note or silence;
 *   3. re-articulation detection for repeated notes of the same pitch;
 *   4. a seven-note major-scale fit used as the automatic Do.
 *
 * It is intentionally separate from the older two-voice `detectMelodyNotes`.
 * The older detector remains available for callers that explicitly want
 * simultaneous two-note chords.
 */

const TARGET_RATE = 16000;
const FFT_SIZE = 2048;
const HOP = 640;
const FRAME_SECONDS = HOP / TARGET_RATE;
const PITCH_BASE = 47;
const PITCH_COUNT = 43;
const QUIET = PITCH_COUNT;
const STATES = PITCH_COUNT + 1;
const SCALE_STEPS = [0, 2, 4, 5, 7, 9, 11] as const;
const MIN_NOTE_SECONDS = 0.06;

interface LeadFrame {
  volume: number;
  /** Harmonic salience per MIDI semitone, relative to total frame volume. */
  profile: Float32Array;
  /** Strength of the strongest non-harmonic competitor / strongest peak. */
  competition: number;
  /** Spectral purity of the strongest fundamental peak. */
  tone: number;
  /** High-band power / total power. */
  high: number;
  bands: Float32Array;
  periodic: boolean;
  attack: number;
  voice: number;
  level: number;
  support: number;
  crowded: boolean;
}

export interface ScaleEstimate {
  /** Pitch class 0..11 of Do (C=0). */
  tonicPitchClass: number;
  /** Fraction of voiced energy covered by the fitted major scale, 0..1. */
  confidence: number;
}

export interface LeadMelodyAnalysis {
  notes: NoteEvent[];
  /**
   * Detected major-scale tonic. Undefined means the clip did not carry enough
   * stable tonal evidence, in which case the UI keeps its previous auto fit.
   */
  estimatedTonicPitchClass?: number;
  /** Diagnostic: fraction of notes accepted directly by the tracked contour. */
  scoreConfidence?: number;
}

export interface PeriodicPitch {
  midi: number;
  confidence: number;
}

function resampleTo16k(samples: Float32Array, sampleRate: number): Float32Array {
  if (!Number.isFinite(sampleRate) || sampleRate < 1000) return new Float32Array();
  if (Math.abs(sampleRate - TARGET_RATE) < 0.5) return samples;
  const length = Math.floor((samples.length * TARGET_RATE) / sampleRate);
  const result = new Float32Array(length);
  const step = sampleRate / TARGET_RATE;
  for (let i = 0; i < length; i++) {
    const position = i * step;
    const left = Math.floor(position);
    const right = Math.min(samples.length - 1, left + 1);
    const fraction = position - left;
    result[i] = (samples[left] ?? 0) * (1 - fraction) + (samples[right] ?? 0) * fraction;
  }
  return result;
}

function hann(size: number): Float32Array {
  const result = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    result[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
  }
  return result;
}

function fft(re: Float64Array, im: Float64Array): void {
  const size = re.length;
  let j = 0;
  for (let i = 1; i < size; i++) {
    let bit = size >> 1;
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
  for (let len = 2; len <= size; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    const wr0 = Math.cos(angle);
    const wi0 = Math.sin(angle);
    for (let base = 0; base < size; base += len) {
      let wr = 1;
      let wi = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = base + k;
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
 * Harmonic comb over MIDI 47..89. Only a local, interpolated fundamental
 * peak creates a candidate; upper partials add support but never create a
 * pitch on their own.
 */
function harmonicProfile(
  bins: Float64Array,
  volume: number,
): { profile: Float32Array; competition: number } {
  const profile = new Float32Array(PITCH_COUNT);
  let strongest = 0;
  let base = 0;
  for (let k = 15; k <= 185; k++) {
    const amp = bins[k];
    if (amp < volume * 0.042 || amp < bins[k - 1] || amp <= bins[k + 1]) continue;
    const denominator = bins[k - 1] - 2 * amp + bins[k + 1] || 1;
    const position = k + (0.5 * (bins[k - 1] - bins[k + 1])) / denominator;
    const pitch = 69 + 12 * Math.log2((position * TARGET_RATE) / FFT_SIZE / 440);
    const key = Math.round(pitch) - PITCH_BASE;
    if (key < 0 || key >= PITCH_COUNT) continue;
    const floor = (bins[k - 3] + bins[k + 3] + bins[k - 5] + bins[k + 5]) * 0.25;
    const direct = Math.max(0, amp - 0.78 * floor);
    let partials = 0;
    for (let harmonic = 2; harmonic <= 5; harmonic++) {
      const center = Math.round(position * harmonic);
      if (center < 3 || center + 3 >= FFT_SIZE) continue;
      const peak = Math.max(bins[center - 1], bins[center], bins[center + 1]);
      const background = (bins[center - 3] + bins[center + 3]) * 0.5;
      partials +=
        Math.min(direct, Math.max(0, peak - background)) / Math.sqrt(harmonic);
    }
    const strength = (direct + 1.12 * partials) / volume;
    if (strength > profile[key]) profile[key] = strength;
    if (strength > strongest) {
      strongest = strength;
      base = key;
    }
  }
  let other = 0;
  for (let j = 0; j < PITCH_COUNT; j++) {
    const distance = j - base;
    if (
      Math.abs(distance) <= 1 ||
      distance === 12 ||
      distance === 19 ||
      distance === 24 ||
      distance === 28 ||
      distance === 31
    ) {
      continue;
    }
    other = Math.max(other, profile[j]);
  }
  return { profile, competition: other / (strongest + 0.001) };
}

function middleOfThree(a: number, b: number, c: number): number {
  return a + b + c - Math.min(a, b, c) - Math.max(a, b, c);
}

/**
 * Estimate a time-domain period at a 10 ms grid. This is only used to keep
 * clearly periodic frames from being labelled crowded by transient noise.
 */
export function periodicPitchAt(data: Float32Array, center: number): PeriodicPitch | null {
  if (center < 256 || center + 416 >= data.length) return null;
  const differences = new Float64Array(161);
  let cumulative = 0;
  for (let lag = 1; lag <= 160; lag++) {
    let distance = 0;
    for (let j = center - 256; j < center + 256; j += 2) {
      const delta = data[j] - data[j + lag];
      distance += delta * delta;
    }
    cumulative += distance;
    differences[lag] = cumulative > 0 ? (distance * lag) / cumulative : 1;
    const previous = lag - 1;
    if (
      previous < 12 ||
      differences[previous] > 0.12 ||
      differences[previous] > differences[lag]
    ) {
      continue;
    }
    const left = differences[previous - 1];
    const right = differences[lag];
    const denominator = left + right - 2 * differences[previous] || 1;
    const period = previous + (0.5 * (left - right)) / denominator;
    if (!Number.isFinite(period) || period <= 0) return null;
    return {
      midi: Math.round(69 + 12 * Math.log2(TARGET_RATE / period / 440)),
      confidence: 1 - differences[previous],
    };
  }
  return null;
}

function buildFrames(data: Float32Array): LeadFrame[] {
  const count = Math.max(1, Math.floor(data.length / HOP));
  const padded = new Float32Array(data.length + 4096);
  padded.set(data, 1024);
  const window = hann(FFT_SIZE);
  const real = new Float64Array(FFT_SIZE);
  const imag = new Float64Array(FFT_SIZE);
  const bins = new Float64Array(FFT_SIZE);
  const frames: LeadFrame[] = [];
  let maxVolume = 0;
  for (let frameIndex = 0; frameIndex < count; frameIndex++) {
    const offset = frameIndex * HOP;
    for (let i = 0; i < FFT_SIZE; i++) {
      real[i] = padded[offset + i] * window[i];
      imag[i] = 0;
    }
    fft(real, imag);
    let energy = 0;
    let highPower = 0;
    let peakBin = 10;
    for (let k = 9; k < FFT_SIZE / 2; k++) {
      const power = real[k] * real[k] + imag[k] * imag[k];
      energy += power;
      if (k > 400) highPower += power;
      bins[k] = Math.sqrt(power);
      if (k < 150 && bins[k] > bins[peakBin]) peakBin = k;
    }
    const volume = Math.sqrt(energy) || 1e-12;
    const bands = new Float32Array(32);
    for (let k = 10; k < 1023; k++) {
      bands[Math.floor(k / 32)] += bins[k] * bins[k];
    }
    for (let band = 0; band < bands.length; band++) bands[band] = Math.sqrt(bands[band]);
    const { profile, competition } = harmonicProfile(bins, volume);
    frames.push({
      volume,
      profile,
      competition,
      tone: bins[peakBin] / volume,
      high: highPower / (energy || 1),
      bands,
      periodic: false,
      attack: 0,
      voice: -1,
      level: 0,
      support: 0,
      crowded: false,
    });
    maxVolume = Math.max(maxVolume, volume);
  }
  deriveAttacks(frames, maxVolume);
  refinePeriodic(frames, data, maxVolume);
  return frames;
}

function deriveAttacks(frames: LeadFrame[], maxVolume: number): void {
  const flux = new Float32Array(frames.length);
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    const previous = frames[i - 1];
    let change = 0;
    for (let band = 0; band < frame.bands.length; band++) {
      change += Math.max(0, frame.bands[band] - (previous?.bands[band] ?? 0));
    }
    flux[i] = change / (maxVolume * 0.12 + frame.volume + 1e-9);
  }
  const recent: number[] = [];
  for (let i = 0; i < frames.length; i++) {
    recent.length = 0;
    for (let j = Math.max(0, i - 10); j <= Math.min(frames.length - 1, i + 10); j++) {
      recent.push(flux[j]);
    }
    recent.sort((a, b) => a - b);
    const floor = recent[Math.floor(recent.length / 2)];
    const frame = frames[i];
    frame.attack =
      flux[i] > (flux[i - 1] ?? 0) &&
      flux[i] >= (flux[i + 1] ?? 0) &&
      frame.volume > maxVolume * 0.035
        ? flux[i] / (0.09 + floor)
        : 0;
  }
}

function refinePeriodic(frames: LeadFrame[], data: Float32Array, maxVolume: number): void {
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    const confused = frame.competition > 0.38 || frame.tone < 0.35 || frame.high > 0.19;
    if (!confused || frame.volume < maxVolume * 0.045 || frame.tone < 0.23) continue;
    const periodic = periodicPitchAt(data, i * HOP);
    if (!periodic) continue;
    const pitchClass = ((periodic.midi % 12) + 12) % 12;
    let supported = false;
    for (let j = 0; j < PITCH_COUNT; j++) {
      if ((PITCH_BASE + j) % 12 === pitchClass && frame.profile[j] > 0.09) {
        supported = true;
        break;
      }
    }
    if (supported) frame.periodic = true;
  }
}

/**
 * Track one lead pitch through a 44-state Viterbi path (43 semitones + rest).
 * Stable harmonics win, continuously occupied partials are discounted, and
 * changing state has a cost so vibrato does not become a stream of notes.
 */
function followLead(frames: LeadFrame[], maxVolume: number): void {
  const n = frames.length;
  const prefix = new Uint32Array(n + 1);
  const valid = new Uint32Array(n + 1);
  const evidence = new Float32Array(n * STATES);
  const parents = new Uint8Array(n * STATES);
  const sum = new Float64Array(PITCH_COUNT);
  const square = new Float64Array(PITCH_COUNT);
  const add = (index: number, sign: number): void => {
    if (index < 0 || index >= n) return;
    const profile = frames[index].profile;
    for (let j = 0; j < PITCH_COUNT; j++) {
      sum[j] += sign * profile[j];
      square[j] += sign * profile[j] * profile[j];
    }
  };
  for (let i = 0; i < n; i++) {
    const frame = frames[i];
    const live = frame.volume > maxVolume * 0.035;
    const confused = frame.competition > 0.38 || frame.tone < 0.35 || frame.high > 0.19;
    prefix[i + 1] = prefix[i] + (live && confused && !frame.periodic ? 1 : 0);
    valid[i + 1] = valid[i] + (live ? 1 : 0);
  }
  for (let j = 0; j < 24; j++) add(j, 1);
  let last = new Float64Array(STATES);
  let next = new Float64Array(STATES);
  for (let i = 0; i < n; i++) {
    const frame = frames[i];
    const left = Math.max(0, i - 11);
    const right = Math.min(n, i + 12);
    const ratio = (prefix[right] - prefix[left]) / Math.max(5, valid[right] - valid[left]);
    frame.crowded = ratio > 0.37;
    add(i - 25, -1);
    add(i + 24, 1);
    const span = Math.min(n, i + 25) - Math.max(0, i - 24);
    const offset = i * STATES;
    let best = 0;
    if (frame.volume >= maxVolume * 0.025) {
      for (let j = 0; j < PITCH_COUNT; j++) {
        const a = frame.profile[j];
        if (a <= 0) continue;
        const stable = middleOfThree(frames[i - 1]?.profile[j] ?? 0, a, frames[i + 1]?.profile[j] ?? 0);
        const mask = (stable * stable) / (stable * stable + 0.32 * (a - stable) ** 2 + 0.0005);
        const occupancy = (sum[j] * sum[j]) / (span * square[j] + 0.0001);
        const range =
          Math.min(1, 0.27 + 0.085 * j) * Math.max(0.45, 1 - 0.043 * Math.max(0, j - 31));
        const value = a * (0.32 + 0.68 * mask) * range * (1 - 0.76 * occupancy ** 2);
        evidence[offset + j] = value;
        if (value > best) best = value;
      }
    }
    const floor = best < 0.085 ? 0.12 : 0.055;
    const norm = Math.max(0.19, best);
    for (let j = 0; j < STATES; j++) {
      const e = j === QUIET ? floor : evidence[offset + j];
      if (j !== QUIET && e < 0.022) {
        next[j] = -1e8;
        parents[offset + j] = j;
        continue;
      }
      let parent = j;
      let score = last[j];
      for (let k = 0; k < STATES; k++) {
        if (last[k] <= score) continue;
        const distance = Math.abs(k - j);
        const cost =
          j === QUIET || k === QUIET
            ? 0.44
            : (0.37 + Math.min(1.1, distance * 0.089)) * (frame.attack > 2 ? 0.7 : 1);
        if (last[k] - cost > score) {
          score = last[k] - cost;
          parent = k;
        }
      }
      next[j] = score + e / norm;
      parents[offset + j] = parent;
    }
    const swap = last;
    last = next;
    next = swap;
  }
  let path = 0;
  for (let j = 1; j < STATES; j++) if (last[j] > last[path]) path = j;
  for (let i = n - 1; i >= 0; i--) {
    const frame = frames[i];
    frame.voice = path === QUIET ? -1 : path + PITCH_BASE;
    frame.level = path === QUIET ? 0 : frame.volume * frame.profile[path];
    frame.support = evidence[i * STATES + path];
    path = parents[i * STATES + path];
  }
}

/**
 * Fit a major scale to stable voiced frames. Both the coverage and the
 * margin over competing tonics are required; an uncertain clip returns
 * undefined so the tile mapper keeps its earlier auto-anchor search.
 */
function estimateScale(frames: LeadFrame[], maxVolume: number): ScaleEstimate | undefined {
  const counts = new Float64Array(12);
  let heard = 0;
  for (let i = 1; i + 1 < frames.length; i++) {
    const frame = frames[i];
    const voice = frame.voice;
    if (voice < 0 || frame.volume < maxVolume * 0.044 || frame.support < 0.065) continue;
    if (frames[i - 1].voice !== voice && frames[i + 1].voice !== voice) continue;
    counts[voice % 12] +=
      Math.sqrt(frame.support) * Math.min(1, Math.sqrt(frame.volume / (maxVolume * 0.24)));
    heard++;
  }
  if (heard < 85) return undefined;
  const total = counts.reduce((sum, value) => sum + value, 0);
  if (total <= 0 || counts.filter((value) => value > total * 0.022).length < 5) return undefined;
  const fits = Array.from(counts, (_, root) =>
    SCALE_STEPS.reduce<number>((sum, step) => sum + counts[(root + step) % 12], 0) / total,
  );
  let key = 0;
  for (let root = 1; root < 12; root++) if (fits[root] > fits[key]) key = root;
  const best = fits[key];
  // C is the reference key: fitting it is already encoded as key 0.
  if (best < 0.83) return undefined;
  if (key !== 0) {
    if (best - fits[0] < 0.082) return undefined;
    let runner = 0;
    for (let root = 1; root < 12; root++) {
      if (root !== key && fits[root] > fits[runner]) runner = root;
    }
    const margin = best - fits[runner];
    if (
      margin < 0.025 &&
      (heard < 400 ||
        best < 0.93 ||
        margin < 0.009 ||
        counts[key] < total * 0.16 ||
        counts[key] < 1.25 * counts[runner])
    ) {
      return undefined;
    }
  }
  return { tonicPitchClass: key, confidence: best };
}

/**
 * Convert the Viterbi contour into note events. A change of pitch or a return
 * from rest starts a note. A sustained same-pitch note is also split when the
 * tracked partial's level dips between two strong sides (a new articulation)
 * while the surrounding frames still support that same pitch.
 */
function segmentLead(frames: LeadFrame[]): NoteEvent[] {
  const n = frames.length;
  // Repair a one-frame drop-out inside an otherwise continuous tone. A true
  // staccato gap still produces a valley and is split by the restrike test.
  for (let i = 1; i + 1 < n; i++) {
    const previous = frames[i - 1].voice;
    if (previous >= 0 && frames[i].voice < 0 && frames[i + 1].voice === previous) {
      frames[i].voice = previous;
    }
  }
  const restrikes = new Set<number>();
  for (let i = 2; i + 2 < n; i++) {
    const frame = frames[i];
    const voice = frame.voice;
    if (voice < 0 || frames[i - 2].voice !== voice || frames[i + 2].voice !== voice) continue;
    if (!(frame.level <= frames[i - 1].level && frame.level < frames[i + 1].level)) continue;
    const sides = Math.min(frames[i - 2].level, frames[i + 2].level);
    if (sides <= 0 || frame.level >= sides * 0.72) continue;
    const rise = frames[i + 1].level - frame.level;
    const clearDip =
      !frame.crowded ||
      frame.level < sides * 0.5 ||
      (rise > 0.31 * sides && frames[i + 1].attack > 1.4);
    if (!clearDip) continue;
    let onset = i + 1;
    while (onset < n - 1 && frames[onset].voice === voice && frames[onset].level < sides * 0.45) {
      onset++;
    }
    if (onset > i && frames[onset].voice === voice) restrikes.add(onset);
  }
  const notes: NoteEvent[] = [];
  let start = -1;
  let midi = -1;
  const close = (end: number): void => {
    if (start < 0 || midi < 0) return;
    const duration = (end - start) * FRAME_SECONDS;
    if (duration+1e-6 >= MIN_NOTE_SECONDS) {
      let support = 0;
      for (let i = start; i < end; i++) support += frames[i].support;
      support /= Math.max(1, end - start);
      notes.push({
        start: Math.round(start * FRAME_SECONDS * 1000) / 1000,
        end: Math.round(end * FRAME_SECONDS * 1000) / 1000,
        midi,
        frequency: 440 * 2 ** ((midi - 69) / 12),
        confidence: Math.max(0.01, Math.min(1, Math.round(support * 1000) / 1000)),
      });
    }
    start = -1;
    midi = -1;
  };
  for (let i = 0; i < n; i++) {
    const voice = frames[i].voice;
    if (voice < 0) {
      close(i);
      continue;
    }
    if (start < 0) {
      start = i;
      midi = voice;
      continue;
    }
    if (voice !== midi || restrikes.has(i)) {
      close(i);
      start = i;
      midi = voice;
    }
  }
  close(n);
  return notes;
}

export function detectLeadMelody(samples: Float32Array, sampleRate: number): LeadMelodyAnalysis {
  if (samples.length < HOP * 2 || !Number.isFinite(sampleRate) || sampleRate <= 0) return { notes: [] };
  const audio = resampleTo16k(samples, sampleRate);
  const frames = buildFrames(audio);
  let maxVolume = 0;
  for (const frame of frames) maxVolume = Math.max(maxVolume, frame.volume);
  if (maxVolume < 0.0001) return { notes: [] };
  followLead(frames, maxVolume);
  const notes = segmentLead(frames);
  if (notes.length === 0) return { notes };
  const scale = estimateScale(frames, maxVolume);
  const scaleLabel = scale ? { estimatedTonicPitchClass: scale.tonicPitchClass } : {};
  const totalSeconds = Math.max(0.001, audio.length / TARGET_RATE);
  const voiced = notes.reduce((sum, note) => sum + Math.min(note.end, note.start + 0.16) - note.start, 0);
  return { notes, ...scaleLabel, scoreConfidence: Math.min(1, voiced / totalSeconds) };
}
