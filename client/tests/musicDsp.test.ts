import { describe, expect, it } from 'vitest';

import { detectMelodyNotes } from '@/utils/music/dsp';
import { midiFrequency } from '@/utils/music/tileMapping';

const SAMPLE_RATE = 44100;

interface ToneOptions {
  midi: number;
  seconds: number;
  amplitude?: number;
  harmonics?: number;
  vibratoSemitones?: number;
  vibratoHz?: number;
  attack?: number;
  release?: number;
  dipAt?: number;
  dipAmount?: number;
  dipHalfWidth?: number;
}

function synthesizeTone(options: ToneOptions): Float32Array {
  const {
    midi,
    seconds,
    amplitude = 0.8,
    harmonics = 3,
    vibratoSemitones = 0,
    vibratoHz = 5.5,
    attack = 0.008,
    release = 0.02,
    dipAt,
    dipAmount = 0.25,
    dipHalfWidth = 0.025,
  } = options;
  const length = Math.round(options.seconds * SAMPLE_RATE);
  const out = new Float32Array(length);
  let phase = 0;
  const baseFrequency = midiFrequency(midi);
  for (let i = 0; i < length; i++) {
    const t = i / SAMPLE_RATE;
    const vibratoRatio = 2 ** ((vibratoSemitones * Math.sin(2 * Math.PI * vibratoHz * t)) / 12);
    phase += (2 * Math.PI * baseFrequency * vibratoRatio) / SAMPLE_RATE;
    let sample = 0;
    for (let h = 1; h <= harmonics; h++) {
      sample += Math.sin(phase * h) / h;
    }
    let envelope = 1;
    if (t < attack) envelope *= t / attack;
    if (t > seconds - release) envelope *= Math.max(0, (seconds - t) / release);
    if (dipAt !== undefined) {
      const distance = Math.abs(t - dipAt);
      if (distance < dipHalfWidth) {
        const dip = 0.5 * (1 + Math.cos((Math.PI * distance) / dipHalfWidth));
        envelope *= 1 - (1 - dipAmount) * dip;
      }
    }
    out[i] = sample * amplitude * envelope * 0.6;
  }
  return out;
}

function concatTones(parts: Float32Array[], gaps: number[] = []): Float32Array {
  const gapSamples = gaps.reduce((sum, gap) => sum + Math.round(gap * SAMPLE_RATE), 0);
  const total = parts.reduce((sum, part) => sum + part.length, 0) + gapSamples;
  const out = new Float32Array(total);
  let offset = 0;
  parts.forEach((part, index) => {
    out.set(part, offset);
    offset += part.length;
    if (index < gaps.length) offset += Math.round(gaps[index] * SAMPLE_RATE);
  });
  return out;
}

function mixTones(parts: Float32Array[]): Float32Array {
  const length = Math.max(...parts.map((part) => part.length));
  const out = new Float32Array(length);
  for (const part of parts) {
    for (let i = 0; i < part.length; i++) out[i] += part[i];
  }
  return out;
}

function chord(midis: number[], seconds: number, harmonics = 3): Float32Array {
  return mixTones(
    midis.map((midi) => synthesizeTone({ midi, seconds, amplitude: 0.5, harmonics })),
  );
}

describe('detectMelodyNotes', () => {
  it('recognises a short natural melody with stable pitches', () => {
    const melody = concatTones([
      synthesizeTone({ midi: 60, seconds: 0.3 }),
      synthesizeTone({ midi: 62, seconds: 0.3 }),
      synthesizeTone({ midi: 64, seconds: 0.3 }),
      synthesizeTone({ midi: 67, seconds: 0.45 }),
    ]);
    const notes = detectMelodyNotes(melody, SAMPLE_RATE);
    expect(notes.map((note) => note.midi)).toEqual([60, 62, 64, 67]);
    expect(notes[0].start).toBeLessThan(0.05);
    expect(notes[3].end).toBeGreaterThan(1.25);
    for (const note of notes) {
      expect(note.confidence).toBeGreaterThan(0.3);
      expect(note.end).toBeGreaterThan(note.start);
      expect(note.frequency).toBeCloseTo(midiFrequency(note.midi), 5);
    }
  });

  it('keeps repeated notes separate across a quiet gap', () => {
    const melody = concatTones(
      [synthesizeTone({ midi: 67, seconds: 0.25 }), synthesizeTone({ midi: 67, seconds: 0.25 })],
      [0.12],
    );
    const notes = detectMelodyNotes(melody, SAMPLE_RATE);
    expect(notes.map((note) => note.midi)).toEqual([67, 67]);
    expect(notes[1].start - notes[0].start).toBeGreaterThan(0.2);
  });

  it('splits repeated notes joined by a clear energy dip', () => {
    // A single continuous pitch with a deep-but-audible amplitude valley at the
    // join (as when a note is re-articulated without any silence in between).
    const joined = synthesizeTone({
      midi: 64,
      seconds: 0.7,
      dipAt: 0.35,
      dipAmount: 0.2,
      dipHalfWidth: 0.055,
    });
    const notes = detectMelodyNotes(joined, SAMPLE_RATE);
    expect(notes.map((note) => note.midi)).toEqual([64, 64]);
    expect(notes[1].start).toBeGreaterThan(0.28);
    expect(notes[1].start).toBeLessThan(0.44);
  });

  it('tolerates modest vibrato without producing extra notes', () => {
    const melody = synthesizeTone({
      midi: 69,
      seconds: 0.8,
      vibratoSemitones: 0.3,
      vibratoHz: 5.5,
    });
    const notes = detectMelodyNotes(melody, SAMPLE_RATE);
    expect(notes).toHaveLength(1);
    expect(notes[0].midi).toBe(69);
  });

  it('returns nothing for silence or broadband noise', () => {
    expect(detectMelodyNotes(new Float32Array(SAMPLE_RATE), SAMPLE_RATE)).toEqual([]);
    const noise = new Float32Array(SAMPLE_RATE);
    let seed = 123456789;
    for (let i = 0; i < noise.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      noise[i] = ((seed / 0xffffffff) * 2 - 1) * 0.25;
    }
    expect(detectMelodyNotes(noise, SAMPLE_RATE)).toEqual([]);
  });

  it('handles audio that was decoded at a different sample rate', () => {
    const melody = synthesizeTone({ midi: 72, seconds: 0.3 });
    // Drop every other sample and halve the rate (crude 22.05 kHz decode stand-in).
    const shorter = new Float32Array(Math.floor(melody.length / 2));
    for (let i = 0; i < shorter.length; i++) shorter[i] = melody[i * 2];
    const notes = detectMelodyNotes(shorter, SAMPLE_RATE / 2);
    expect(notes).toHaveLength(1);
    expect(notes[0].midi).toBe(72);
  });

  it('detects both notes of a simultaneous major third', () => {
    const notes = detectMelodyNotes(chord([60, 64], 0.55), SAMPLE_RATE);
    expect(notes.map((note) => note.midi).sort((a, b) => a - b)).toEqual([60, 64]);
    const lower = notes.find((note) => note.midi === 60)!;
    const upper = notes.find((note) => note.midi === 64)!;
    expect(Math.abs(lower.start - upper.start)).toBeLessThanOrEqual(0.06);
    expect(Math.min(lower.end, upper.end)).toBeGreaterThan(0.42);
    expect(lower.confidence).toBeGreaterThan(0.25);
    expect(upper.confidence).toBeGreaterThan(0.25);
  });

  it.each([
    [60, 67, 1],
    [60, 69, 4],
    [64, 72, 4],
    [55, 64, 3],
    [69, 74, 3],
  ])('detects a two-note voicing %i + %i with %i harmonics', (low, high, harmonics) => {
    const notes = detectMelodyNotes(chord([low, high], 0.45, harmonics), SAMPLE_RATE);
    expect(notes.map((note) => note.midi).sort((a, b) => a - b)).toEqual([low, high]);
  });

  it('keeps the order of single notes and two-tile steps in one phrase', () => {
    const melody = concatTones(
      [
        synthesizeTone({ midi: 60, seconds: 0.3 }),
        chord([64, 67], 0.3),
        synthesizeTone({ midi: 62, seconds: 0.3 }),
        chord([60, 67], 0.3),
      ],
      [0.05, 0.05, 0.05],
    );
    const notes = detectMelodyNotes(melody, SAMPLE_RATE);
    expect(notes.map((note) => note.midi)).toEqual([60, 64, 67, 62, 60, 67]);
    const firstChord = notes.filter((note) => note.midi === 64 || (note.midi === 67 && note.start < 0.6));
    expect(firstChord).toHaveLength(2);
    expect(Math.abs(firstChord[0].start - firstChord[1].start)).toBeLessThanOrEqual(0.06);
    expect(notes[0].end).toBeLessThanOrEqual(firstChord[0].start + 0.001);
  });

  it('can still be forced to monophonic mode', () => {
    const notes = detectMelodyNotes(chord([60, 64], 0.45), SAMPLE_RATE, { maxPolyphony: 1 });
    expect(notes).toHaveLength(1);
  });
});
