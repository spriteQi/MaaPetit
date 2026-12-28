import type { NoteEvent } from './types';

/**
 * Offline two-voice analysis. A spectral peak can belong to only one
 * harmonic family. Track pitch before rounding to avoid vibrato chatter.
 */
export interface MelodyAnalysisOptions {
  /** Lowest accepted MIDI note (default 36 = C2). */
  minMidi?: number;
  /** Highest accepted MIDI note (default 96 = C7). */
  maxMidi?: number;
  /** Discard shorter blips (default 0.08 s). */
  minNoteSeconds?: number;
  /** Pitch-contour hop (default 0.01 s). */
  hopSeconds?: number;
  /** Maximum simultaneous pitches per frame (1 or 2, default 2). */
  maxPolyphony?: number;
  /** Time-domain periodicity gate, 0..1 (default 0.3). */
  minPeriodicity?: number;
}

const TARGET_RATE = 12000;
const ANALYSIS_WINDOW = 1024;
const FFT_SIZE = 2048;
const MAX_HARMONICS = 8;
const PEAK_THRESHOLD = 0.035;
const MAX_SPECTRAL_CEILING = 5200;
interface SpectrumPeak {
  freq: number;
  /** Magnitude relative to the strongest bin in this frame. */
  amp: number;
}

interface SpectrumScratch {
  re: Float64Array;
  im: Float64Array;
  mag: Float64Array;
  window: Float32Array;
  windowSum: number;
}

interface PickedPitch {
  midi: number;
  frequency: number;
  score: number;
  e1: number;
}

interface FrameSound {
  level: number;
  score: number;
}

function fft(re: Float64Array, im: Float64Array): void {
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

function midiToFrequency(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

function frequencyToMidi(frequency: number): number {
  return 69 + 12 * Math.log2(frequency / 440);
}

function decimateMono(input: Float32Array, sampleRate: number): { samples: Float32Array; rate: number } {
  const factor = Math.max(1, Math.round(sampleRate / TARGET_RATE));
  if (factor === 1) return { samples: new Float32Array(input), rate: sampleRate };
  const outLength = Math.floor(input.length / factor);
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    let sum = 0;
    const base = i * factor;
    for (let j = 0; j < factor; j++) sum += input[base + j];
    out[i] = sum / factor;
  }
  return { samples: out, rate: sampleRate / factor };
}

function removeDc(samples: Float32Array): void {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i];
  const mean = sum / Math.max(1, samples.length);
  for (let i = 0; i < samples.length; i++) samples[i] -= mean;
}

function frameRms(samples: Float32Array, offset: number, length: number): number {
  let sum = 0;
  for (let i = 0; i < length; i++) {
    const value = samples[offset + i];
    sum += value * value;
  }
  return Math.sqrt(sum / length);
}

function percentile(sorted: number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * fraction)))];
}

function createScratch(): SpectrumScratch {
  const window = new Float32Array(ANALYSIS_WINDOW);
  let windowSum = 0;
  for (let i = 0; i < ANALYSIS_WINDOW; i++) {
    window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / ANALYSIS_WINDOW);
    windowSum += window[i];
  }
  return {
    re: new Float64Array(FFT_SIZE),
    im: new Float64Array(FFT_SIZE),
    mag: new Float64Array(FFT_SIZE / 2),
    window,
    windowSum,
  };
}

/** Find interpolated local spectral maxima, normalised to the strongest bin. */
function analyzeSpectrum(
  samples: Float32Array,
  rate: number,
  offset: number,
  scratch: SpectrumScratch,
): { peaks: SpectrumPeak[]; globalMax: number } {
  const { re, im, mag, window } = scratch;
  for (let i = 0; i < ANALYSIS_WINDOW; i++) {
    re[i] = samples[offset + i] * window[i];
    im[i] = 0;
  }
  for (let i = ANALYSIS_WINDOW; i < FFT_SIZE; i++) {
    re[i] = 0;
    im[i] = 0;
  }
  fft(re, im);
  let globalMax = 0;
  for (let k = 1; k < FFT_SIZE / 2; k++) {
    const magnitude = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
    mag[k] = magnitude;
    if (magnitude > globalMax) globalMax = magnitude;
  }
  if (globalMax < 1e-6) return { peaks: [], globalMax };
  const peaks: SpectrumPeak[] = [];
  const threshold = globalMax * PEAK_THRESHOLD;
  for (let k = 2; k < FFT_SIZE / 2 - 1; k++) {
    const m1 = mag[k - 1];
    const m2 = mag[k];
    const m3 = mag[k + 1];
    if (m2 <= m1 || m2 < m3 || m2 < threshold) continue;
    const denominator = m1 - 2 * m2 + m3;
    const shift =
      Math.abs(denominator) > 1e-15 ? Math.max(-0.5, Math.min(0.5, (0.5 * (m1 - m3)) / denominator)) : 0;
    peaks.push({ freq: ((k + shift) * rate) / FFT_SIZE, amp: m2 / globalMax });
  }
  return { peaks, globalMax };
}

// In a breathy or reed-like tone, the second partial may be much louder
// than the fundamental. Compare entire harmonic families on one scale;
// normalising by the number of bins below Nyquist favours high overtones.
function pickFramePitches(
  input: SpectrumPeak[], minMidi: number, maxMidi: number, maxVoices: number, ceiling: number, previousMidi?: number,
): PickedPitch[] {
  let peaks = input.filter(p => p.freq < ceiling && p.freq > 45)
    .sort((a, b) => b.amp - a.amp).slice(0, 28);
  const picked: PickedPitch[] = [];
  const minHz = midiToFrequency(minMidi - 0.5);
  const maxHz = midiToFrequency(maxMidi + 0.5);
  for (let voice = 0; voice < maxVoices && peaks.length; voice++) {
    let winner: PickedPitch | undefined;
    let maxScore = 0;
    const candidates = peaks.slice(0, 16).map(p => p.freq);
    for (const p of peaks.slice(0, 5)) candidates.push(p.freq / 2, p.freq / 3);
    for (const base of candidates) {
      if (base < minHz || base > maxHz) continue;
      const family: (SpectrumPeak | undefined)[] = [];
      for (const p of peaks) {
        const h = Math.round(p.freq / base);
        if (h < 1 || h > MAX_HARMONICS || family[h]) continue;
        if (Math.abs(p.freq - h * base) <= Math.max(2.2, 0.019 * h * base)) family[h] = p;
      }
      const root = family[1]?.amp ?? 0;
      const second = family[2]?.amp ?? 0;
      const third = family[3]?.amp ?? 0;
      // Do not invent a bass from a pair a fifth apart. A missing root
      // requires the two neighbouring partials and independent odd partials.
      if (root < 0.085 && !(second > 0.23 && third > 0.19 && (family[4]?.amp ?? 0) > 0.1 && (family[5]?.amp ?? 0) > 0.08)) continue;
      let strength = root, weight = 0, sum = 0;
      for (let h = 1; h <= MAX_HARMONICS; h++) {
        const p = family[h];
        if (!p) continue;
        const w = p.amp / Math.sqrt(h);
        weight += w;
        sum += w * (p.freq / h);
        if (h > 1) strength += w;
      }
      // Extra evidence when odd and even partials agree about the root.
      strength += 0.85 * Math.min(second, third);
      if (strength < (voice ? 0.33 : 0.42)) continue;
      const frequency = sum / weight;
      const midi = frequencyToMidi(frequency);
      if (picked.some(prev => Math.abs(prev.midi - midi) < 0.78)) continue;
      const rank = previousMidi !== undefined && Math.abs(midi - previousMidi) < 0.65
        ? strength * 1.15 : strength;
      if (rank <= maxScore) continue;
      maxScore = rank;
      winner = { frequency, midi, score: Math.min(1, strength / 1.8), e1: weight };
    }
    if (!winner) break;
    picked.push(winner);
    const fundamental = winner.frequency;
    peaks = peaks.filter(peak => {
      const h = Math.round(peak.freq / fundamental);
      return h < 1 || h > 12 || Math.abs(peak.freq - h * fundamental) > Math.max(3, peak.freq * 0.023);
    });
  }
  return picked;
}

/** A short RMS window catches re-articulations hidden by the long FFT. */
function attackEnvelope(samples: Float32Array, offset: number, rate: number): number {
  const width = Math.round(0.006 * rate);
  return frameRms(samples, offset + ANALYSIS_WINDOW / 2 - width, width * 2);
}

/**
 * Maximum normalised time-domain autocorrelation at multiples of one period.
 * A genuine pitch (even part of a two-note chord) repeats with high correlation
 * at some multiple of its period; broadband noise stays near zero.
 */
function maxPeriodicCorrelation(
  samples: Float32Array,
  offset: number,
  windowSize: number,
  rate: number,
  frequency: number,
): number {
  const period = rate / frequency;
  let best = 0;
  for (let multiple = 1; multiple <= 8; multiple++) {
    const lag = multiple * period;
    if (lag > windowSize * 0.48) break;
    const lagInt = Math.floor(lag);
    const fraction = lag - lagInt;
    let numerator = 0;
    let energyA = 0;
    let energyB = 0;
    for (let i = 0; i + lagInt + 1 < windowSize; i++) {
      const a = samples[offset + i];
      const b = samples[offset + i + lagInt] * (1 - fraction) + samples[offset + i + lagInt + 1] * fraction;
      numerator += a * b;
      energyA += a * a;
      energyB += b * b;
    }
    const energy = energyA * energyB;
    if (energy <= 1e-16) continue;
    const correlation = numerator / Math.sqrt(energy);
    if (correlation > best) best = correlation;
  }
  return best;
}

/**
 * Detect up to two simultaneous note events from mono PCM samples.
 * Times in the returned events are relative to the provided buffer.
 */
export function detectMelodyNotes(
  input: Float32Array,
  sampleRate: number,
  options: MelodyAnalysisOptions = {},
): NoteEvent[] {
  if (!(sampleRate > 0) || input.length < 1) return [];
  const minMidi = options.minMidi ?? 36;
  const maxMidi = options.maxMidi ?? 96;
  if (maxMidi < minMidi) return [];
  const minNoteSeconds = options.minNoteSeconds ?? 0.08;
  const maxVoices = Math.min(2, Math.max(1, Math.round(options.maxPolyphony ?? 2)));
  const minPeriodicity = options.minPeriodicity ?? 0.3;

  const decimated = decimateMono(input, sampleRate);
  const rate = decimated.rate;
  if (decimated.samples.length < rate * minNoteSeconds) return [];
  removeDc(decimated.samples);
  // Centre the first and last frames on the clip boundaries. Without this
  // padding short pickups and the final ~45 ms of a held note disappear.
  const samples = new Float32Array(decimated.samples.length + ANALYSIS_WINDOW);
  samples.set(decimated.samples, ANALYSIS_WINDOW / 2);
  const duration = input.length / sampleRate;
  const hop = Math.max(1, Math.round(rate * (options.hopSeconds ?? 0.01)));
  const hopSeconds = hop / rate;
  const frameCount = Math.ceil(decimated.samples.length / hop);

  const rmsValues = new Float32Array(frameCount);
  for (let i = 0; i < frameCount; i++) {
    rmsValues[i] = frameRms(samples, i * hop, ANALYSIS_WINDOW);
  }
  const sortedRms = Array.from(rmsValues).sort((a, b) => a - b);
  const gate = Math.max(0.0002, percentile(sortedRms, 0.9) * 0.045);
  const minFrames = Math.max(2, Math.ceil(minNoteSeconds / hopSeconds));
  const gapFrames = Math.max(1, Math.round(0.03 / hopSeconds));
  const ceiling = Math.min(MAX_SPECTRAL_CEILING, rate * 0.48);
  const scratch = createScratch();

  // perPitch: rounded MIDI → (frame index → sound evidence)
  let prevLead: number | undefined;
  const lastPitch = new Map<number, number>();
  const perPitch = new Map<number, Map<number, FrameSound>>();
  for (let i = 0; i < frameCount; i++) {
    if (rmsValues[i] < gate) { prevLead = undefined; continue; }
    const offset = i * hop;
    const spectrum = analyzeSpectrum(samples, rate, offset, scratch);
    if (spectrum.globalMax < 1e-6) continue;
    const picks = pickFramePitches(spectrum.peaks, minMidi, maxMidi, maxVoices, ceiling, prevLead);
    prevLead = maxVoices === 1 ? picks[0]?.midi : undefined;
    for (const pick of picks) {
      if (maxPeriodicCorrelation(samples, offset, ANALYSIS_WINDOW, rate, pick.frequency) < minPeriodicity) continue;
      let midi = Math.round(pick.midi);
      // A Schmitt trigger holds the current note through moderate vibrato.
      // Release it on a clear semitone change or after a silent gap.
      for (const neighbour of [midi - 1, midi + 1]) {
        if (Math.abs(pick.midi - neighbour) <= 0.68 && lastPitch.get(neighbour) === i - 1) {
          midi = neighbour;
          break;
        }
      }
      lastPitch.set(midi, i);
      if (midi < minMidi || midi > maxMidi) continue;
      let entries = perPitch.get(midi);
      if (!entries) {
        entries = new Map<number, FrameSound>();
        perPitch.set(midi, entries);
      }
      entries.set(i, {
        level: picks.length === 1 && maxVoices > 1
          ? attackEnvelope(samples, offset, rate)
          : (pick.e1 * spectrum.globalMax * 2) / scratch.windowSum,
        score: pick.score,
      });
    }
  }

  const centerTime = (index: number) => (index * hop) / rate;
  const notes: NoteEvent[] = [];
  const lookAhead = Math.max(4, Math.round(0.12 / hopSeconds));
  const minRise = Math.max(gate * 0.6, 0.00025);

  for (const [midi, entries] of perPitch) {
    const indices = Array.from(entries.keys()).sort((a, b) => a - b);
    if (indices.length === 0) continue;
    const groups: Array<[number, number]> = [];
    let first = indices[0];
    let previous = indices[0];
    for (let k = 1; k < indices.length; k++) {
      if (indices[k] - previous > gapFrames + 1) {
        groups.push([first, previous]);
        first = indices[k];
      }
      previous = indices[k];
    }
    groups.push([first, previous]);

    for (const [startFrame, endFrame] of groups) {
      const length = endFrame - startFrame + 1;
      if (length < minFrames) continue;
      const levels = new Float32Array(length);
      let confidenceSum = 0;
      let confidenceCount = 0;
      for (let j = 0; j < length; j++) {
        const entry = entries.get(startFrame + j);
        if (entry) {
          levels[j] = entry.level;
          confidenceSum += entry.score;
          confidenceCount++;
        }
      }

      // Interpolate over short detection gaps instead of mistaking them for a valley.
      let lastPresent = -1;
      for (let j = 0; j <= length; j++) {
        if (j < length && entries.has(startFrame + j)) {
          if (lastPresent < 0) {
            for (let k = 0; k < j; k++) levels[k] = levels[j];
          } else if (j - lastPresent > 1) {
            const left = levels[lastPresent];
            const right = levels[j];
            for (let k = lastPresent + 1; k < j; k++) {
              levels[k] = left + ((right - left) * (k - lastPresent)) / (j - lastPresent);
            }
          }
          lastPresent = j;
        } else if (j === length && lastPresent >= 0 && lastPresent < length - 1) {
          for (let k = lastPresent + 1; k < length; k++) levels[k] = levels[lastPresent];
        }
      }

      const envelope = new Float32Array(length);
      for (let j = 0; j < length; j++) {
        let sum = 0;
        let count = 0;
        for (let k = Math.max(0, j - 1); k <= Math.min(length - 1, j + 1); k++) {
          sum += levels[k];
          count++;
        }
        envelope[j] = sum / count;
      }

      let segmentStart = 0;
      const segments: Array<[number, number]> = [];
      let cursor = minFrames;
      while (cursor <= length - minFrames - 1) {
        if (cursor - segmentStart < minFrames) {
          cursor = segmentStart + minFrames;
          continue;
        }
        const current = envelope[cursor];
        const isValley = current <= envelope[cursor - 1] && current < envelope[cursor + 1];
        if (!isValley) {
          cursor++;
          continue;
        }
        let peak = current;
        const peakEnd = Math.min(length - 1, cursor + lookAhead);
        for (let k = cursor + 1; k <= peakEnd; k++) {
          if (envelope[k] > peak) peak = envelope[k];
        }
        let before = current;
        for (let k = Math.max(segmentStart, cursor - lookAhead); k < cursor; k++) {
          before = Math.max(before, envelope[k]);
        }
        const rises = peak >= current * 1.55 && before >= current * 1.45 && peak - current >= minRise;
        if (!rises) {
          cursor++;
          continue;
        }
        let onset = cursor + 1;
        while (onset < peakEnd && envelope[onset] < current + (peak - current) * 0.2) onset++;
        if (onset - segmentStart >= minFrames && length - onset >= minFrames) {
          segments.push([segmentStart, onset - 1]);
          segmentStart = onset;
          cursor = onset + minFrames;
        } else {
          cursor++;
        }
      }
      segments.push([segmentStart, length - 1]);

      for (const [segStart, segEnd] of segments) {
        const segmentLength = segEnd - segStart + 1;
        if (segmentLength < minFrames) continue;
        const start = Math.max(0, centerTime(startFrame + segStart) - hopSeconds / 2);
        const end = startFrame + segEnd === frameCount - 1
          ? duration : Math.min(duration, centerTime(startFrame + segEnd) + hopSeconds / 2);
        if (end - start < minNoteSeconds * 0.9) continue;
        notes.push({
          start,
          end,
          midi,
          frequency: midiToFrequency(midi),
          confidence: confidenceCount > 0 ? confidenceSum / confidenceCount : 0,
        });
      }
    }
  }

  notes.sort((left, right) => left.start - right.start || left.midi - right.midi);
  // Resolve narrow FFT crossovers at the midpoint. This only affects
  // successive attacks and leaves sustained two-voice intervals intact.
  for (let i = 1; i < notes.length; i++) {
    const left = notes[i - 1], right = notes[i];
    const overlap = left.end - right.start;
    if (overlap > 0 && right.start - left.start >= 0.055 && left.end < right.end &&
        (overlap <= 0.045 || maxVoices === 1)) {
      left.end = right.start = (left.end + right.start) / 2;
    }
  }
  return notes;
}

/**
 * Backwards-compatible export. Despite the historical name this now returns up
 * to two simultaneous notes per time (use `maxPolyphony: 1` to force monophony).
 */
export function detectNotesFromMono(
  input: Float32Array,
  sampleRate: number,
  options: MelodyAnalysisOptions = {},
): NoteEvent[] {
  return detectMelodyNotes(input, sampleRate, options);
}
