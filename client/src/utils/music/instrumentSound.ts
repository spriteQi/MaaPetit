import { INSTRUMENT_KEYS, type InstrumentPlayback } from './instrumentPlayback';
import { midiFrequency } from './tileMapping';
import type { NoteEvent } from './types';

// Nominal scale from the reference MIDI. Actual key frequencies are user-measurable.
export const REFERENCE_PITCHES = [72, 74, 76, 77, 79, 81, 83] as const;
export const PREVIEW_RATE = 22050;
export const MAX_SCALE_FILE_BYTES = 12 * 1024 * 1024;
export interface RecorderBank {
  pitches: number[];
  samples: Float32Array[];
}

export function recorderBank(notes: NoteEvent[], pcm: Float32Array): RecorderBank {
  const tones = notes.filter(n => n.end - n.start >= 0.25);
  if (tones.length !== 7 || new Set(tones.map(n => n.midi)).size !== 7 ||
      tones.some((n, i) => n.confidence < 0.25 || n.midi < 36 || n.midi > 96 ||
        (i > 0 && n.start - tones[i - 1].end < 0.05))) throw new Error('Invalid scale');
  const samples = tones.map(n => {
    const start = Math.max(0, Math.round(n.start * PREVIEW_RATE));
    const audio = pcm.slice(start, Math.round(n.end * PREVIEW_RATE));
    let max = 0;
    for (const sample of audio) max = Math.max(max, Math.abs(sample));
    if (max < 0.001 || !Number.isFinite(max)) throw new Error('Silent key');
    for (let i = 0; i < audio.length; i++) audio[i] *= 0.64 / max;
    return audio;
  });
  return { pitches: tones.map(n => n.midi), samples };
}

// A short cross-fade joins sustained samples without repeating their attacks.
function heldSample(audio: Float32Array, index: number, frequency: number): number {
  const period = PREVIEW_RATE / frequency;
  const length = Math.max(1, Math.round(Math.floor(0.46 * audio.length / period) * period));
  const start = Math.floor(0.29 * audio.length);
  const fade = Math.min(Math.floor(length / 3), 480);
  if (index < start) return audio[index];
  const p = (index - start) % length;
  if (index < start + length || p >= fade) return audio[start + p];
  const mix = p / fade;
  return (1 - mix) * audio[start + length + p] + mix * audio[start + p];
}

const CHORDS = [[48, 55, 60, 64], [50, 57, 62, 65], [52, 59, 64, 67],
  [53, 57, 60, 65], [43, 50, 59, 67], [45, 52, 60, 69], [43, 53, 59, 62]];
const TAU = 2 * Math.PI;

/** Render from the final press/release schedule, omitting the game lead-in. */
export function renderInstrument(playback: InstrumentPlayback, bank?: RecorderBank): Float32Array {
  if (playback.tooLong || playback.tooManySteps || !playback.events.length) return new Float32Array();
  const rate = PREVIEW_RATE;
  const pcm = new Float32Array(Math.ceil(playback.songMs * rate / 1000));
  let seed = 4721;
  for (const event of playback.events) {
    const start = Math.round(event.atMs * rate / 1000);
    const key = INSTRUMENT_KEYS.indexOf(event.keys[0]);
    const flute = playback.instrument === 'recorder';
    const guitar = playback.instrument === 'guitar';
    const sustain = flute ? event.durationMs : guitar ? 640 : 175;
    const end = Math.min(pcm.length, Math.round((event.atMs + sustain) * rate / 1000));
    const f = midiFrequency((bank?.pitches ?? REFERENCE_PITCHES)[key]);
    const chord = CHORDS[key].map(midiFrequency);
    const sample = bank?.samples[key];
    for (let i = start; i < end; i++) {
      const t = (i - start) / rate;
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = seed / 2147483648 - 1;
      let value = 0;
      if (flute) {
        const phase = TAU * f * t + 0.15 * Math.sin(33 * t);
        value = sample ? heldSample(sample, i - start, f) :
          0.38 * Math.sin(phase) + 0.055 * Math.sin(2 * phase) + 0.021 * Math.sin(3 * phase) + 0.005 * noise;
      } else if (guitar) {
        for (let j = 0; j < chord.length; j++) {
          const time = t - j * 0.007;
          if (time >= 0) value += 0.146 * Math.sin(TAU * chord[j] * time) * Math.exp(-6 * time);
        }
      } else {
        const strong = event.keys[0] === 'J';
        const body = playback.instrument === 'snare'
          ? 0.4 * Math.sin(TAU * (strong ? 260 : 172) * t) : 0;
        value = (body + 0.42 * noise) * (strong ? 1 : 0.66) * Math.exp(-25 * t);
      }
      pcm[i] += value * Math.min(1, t * (flute ? 78 : 850), (end - i) / (rate * 0.012));
    }
  }
  for (let i = 0; i < pcm.length; i++) pcm[i] = Math.max(-1, Math.min(1, pcm[i]));
  return pcm;
}
