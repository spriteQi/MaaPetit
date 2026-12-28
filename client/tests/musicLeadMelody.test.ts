import { describe, expect, it } from 'vitest';

import { detectLeadMelody } from '@/utils/music/leadMelody';
import { buildTilePlan } from '@/utils/music/tileMapping';
import type { NoteEvent } from '@/utils/music/types';

const SR = 16000;
const midiToFrequency = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

/** A warm harmonic tone with a short envelope, closer to an instrument than a bare sine. */
function tone(
  midi: number,
  seconds: number,
  sampleRate = SR,
  amplitude = 0.35,
): Float32Array {
  const samples = new Float32Array(Math.round(seconds * sampleRate));
  const frequency = midiToFrequency(midi);
  for (let i = 0; i < samples.length; i++) {
    const t = i / sampleRate;
    const attack = Math.min(1, t / 0.012);
    const release = Math.min(1, (seconds - t) / 0.025);
    const value =
      Math.sin(2 * Math.PI * frequency * t) +
      0.4 * Math.sin(2 * Math.PI * frequency * 2 * t) +
      0.18 * Math.sin(2 * Math.PI * frequency * 3 * t);
    samples[i] = value * amplitude * attack * release * 0.62;
  }
  return samples;
}

function silence(seconds: number, sampleRate = SR): Float32Array {
  return new Float32Array(Math.round(seconds * sampleRate));
}

function concat(parts: Float32Array[]): Float32Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const result = new Float32Array(total);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function midiSequence(notes: NoteEvent[]): number[] {
  return notes.map((note) => note.midi);
}

describe('reference-style lead melody analysis', () => {
  it('returns no notes for empty audio or silence', () => {
    expect(detectLeadMelody(new Float32Array(0), SR).notes).toEqual([]);
    expect(detectLeadMelody(silence(3), SR).notes).toEqual([]);
    expect(detectLeadMelody(silence(0.02), SR).notes).toEqual([]);
    expect(detectLeadMelody(silence(1), 0).notes).toEqual([]);
  });

  it('tracks a clean melody in order and ignores breath gaps', () => {
    const expected = [60, 62, 64, 67, 69, 72];
    const samples = concat(
      expected.flatMap((midi) => [tone(midi, 0.29), silence(0.07)]),
    );
    const analysis = detectLeadMelody(samples, SR);
    expect(midiSequence(analysis.notes)).toEqual(expected);
    analysis.notes.forEach((note, index) => {
      expect(Math.abs(note.start - index * 0.36)).toBeLessThan(0.065);
      expect(note.end).toBeGreaterThan(note.start);
      expect(note.confidence).toBeGreaterThan(0);
      expect(note.confidence).toBeLessThanOrEqual(1);
      expect(note.frequency).toBeCloseTo(midiToFrequency(expected[index]), 4);
    });
    const plan = buildTilePlan(analysis.notes, {
      tonicPitchClass: analysis.estimatedTonicPitchClass,
    });
    expect(plan?.steps.map((step) => step.tiles[0].tileId)).toEqual([
      'do',
      're',
      'mi',
      'sol',
      'la',
      'doHigh',
    ]);
    expect(plan?.totalNotes).toBe(expected.length);
    expect(plan?.foldedCount).toBe(0);
  });

  it('uses the fitted major scale as the automatic Do for transposed material', () => {
    // D major phrase, played long enough to pass the key estimator's stability gate.
    const phrase = [62, 64, 66, 67, 69, 71, 73, 74, 76, 74, 73, 69];
    const samples = concat(
      phrase.flatMap((midi) => [tone(midi, 0.36), silence(0.05)]),
    );
    const analysis = detectLeadMelody(samples, SR);
    expect(midiSequence(analysis.notes)).toEqual(phrase);
    expect(analysis.estimatedTonicPitchClass).toBe(2);
    const plan = buildTilePlan(analysis.notes, {
      tonicPitchClass: analysis.estimatedTonicPitchClass,
    });
    expect(plan?.steps.map((step) => step.tiles[0].tileId)).toEqual([
      'do',
      're',
      'mi',
      'fa',
      'sol',
      'la',
      'ti',
      'doHigh',
      're',
      'doHigh',
      'ti',
      'sol',
    ]);
    // 高八度的 Re 不在八块地砖里，按地砖音级折回低八度 Re；音高检测本身不降级。
    expect(plan?.foldedCount).toBe(1);
  });

  it('splits repeated same-pitch articulations instead of collapsing them', () => {
    const first = tone(69, 0.3);
    const second = tone(69, 0.3);
    // No long rest: only a short low-energy notch between two A4 notes.
    const notch = new Float32Array(Math.round(0.05 * SR));
    for (let i = 0; i < notch.length; i++) {
      const weight = Math.min(1, Math.min(i, notch.length - i) / 120);
      notch[i] = (first[first.length - 1] ?? 0) * (1 - weight) * 0.25;
    }
    const analysis = detectLeadMelody(concat([first, notch, second]), SR);
    expect(midiSequence(analysis.notes)).toEqual([69, 69]);
    expect(analysis.notes[0].start).toBeLessThan(0.08);
    expect(analysis.notes[1].start).toBeGreaterThan(0.3);
    expect(analysis.notes[1].start).toBeLessThan(0.46);
  });

  it('handles 44.1 kHz and 48 kHz input as well as 16 kHz input', () => {
    const expected = [64, 65, 67, 69];
    for (const rate of [44100, 48000]) {
      const samples = concat(
        expected.flatMap((midi) => [tone(midi, 0.28, rate), silence(0.06, rate)]),
      );
      const analysis = detectLeadMelody(samples, rate);
      expect(midiSequence(analysis.notes)).toEqual(expected);
    }
  });

  it('tracks a lead above a lower sustained accompaniment instead of following the bass', () => {
    const lead = [76, 77, 79, 81].flatMap((midi) => [tone(midi, 0.3), silence(0.07)]);
    const samples = concat(lead);
    const bassFrequency = midiToFrequency(48);
    for (let i = 0; i < samples.length; i++) {
      const t = i / SR;
      samples[i] +=
        0.19 * Math.sin(2 * Math.PI * bassFrequency * t) +
        0.07 * Math.sin(2 * Math.PI * bassFrequency * 2 * t);
    }
    const analysis = detectLeadMelody(samples, SR);
    expect(midiSequence(analysis.notes)).toEqual([76, 77, 79, 81]);
  });
});
