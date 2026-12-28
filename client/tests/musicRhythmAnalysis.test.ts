import { describe, expect, it } from 'vitest';

import {
  RHYTHM_MIN_EVENT_MS,
  buildRhythmTilePlan,
  detectRhythmAnalysis,
} from '@/utils/music/rhythmAnalysis';
import type { RhythmAnalysis } from '@/utils/music/types';

const SR = 16000;

function clickTrack(times: number[], seconds: number, sampleRate = SR, gains?: number[]): Float32Array {
  const samples = new Float32Array(Math.ceil(seconds * sampleRate));
  for (const [hitIndex, time] of times.entries()) {
    const start = Math.round(time * sampleRate);
    const gain = gains?.[hitIndex] ?? 1;
    // A short decaying noise burst is spectrally broad and behaves like a
    // drum/clap onset, while still being deterministic for the tests.
    let seed = Math.round(time * 10000) + 17;
    for (let i = 0; i < sampleRate * 0.035 && start + i < samples.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const noise = (seed / 0xffffffff) * 2 - 1;
      const envelope = Math.exp(-i / (sampleRate * 0.008));
      samples[start + i] += noise * envelope * 0.55 * gain;
    }
  }
  return samples;
}

function toneTrack(frequencies: number[], seconds = 0.22, sampleRate = SR): Float32Array {
  const samples = new Float32Array(Math.round(seconds * sampleRate));
  for (let i = 0; i < samples.length; i++) {
    const t = i / sampleRate;
    let value = 0;
    for (const frequency of frequencies) value += Math.sin(2 * Math.PI * frequency * t);
    const attack = Math.min(1, t / 0.006);
    const release = Math.min(1, (seconds - t) / 0.012);
    samples[i] = (value / Math.max(1, frequencies.length)) * 0.45 * attack * release;
  }
  return samples;
}

function concat(parts: Float32Array[], gapSeconds: number, sampleRate = SR): Float32Array {
  const gap = new Float32Array(Math.round(gapSeconds * sampleRate));
  const total = parts.reduce((sum, part) => sum + part.length + gap.length, 0);
  const result = new Float32Array(total);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length + gap.length;
  }
  return result;
}

describe('rhythm onset analysis', () => {
  it('returns an empty result and no plan for silence or unusably short clips', () => {
    expect(detectRhythmAnalysis(new Float32Array(0), SR)).toEqual({ hits: [], bpm: null });
    expect(detectRhythmAnalysis(new Float32Array(SR * 3), SR)).toEqual({ hits: [], bpm: null });
    expect(detectRhythmAnalysis(new Float32Array(300), SR)).toEqual({ hits: [], bpm: null });
    const noiseOnly = clickTrack([], 1);
    const short = detectRhythmAnalysis(new Float32Array(100), SR);
    expect(buildRhythmTilePlan({ hits: [], bpm: null })).toBeNull();
    expect(buildRhythmTilePlan(detectRhythmAnalysis(noiseOnly, SR))).toBeNull();
    expect(buildRhythmTilePlan(short)).toBeNull();
  });

  it('detects evenly spaced drum-like attacks and estimates a 120 BPM pulse', () => {
    const times = [0.20, 0.70, 1.20, 1.70, 2.20, 2.70];
    const analysis = detectRhythmAnalysis(
      clickTrack(times, 3.3, SR, [1, 0.45, 1, 0.45, 1, 0.45]),
      SR,
    );

    expect(analysis.hits).toHaveLength(times.length);
    analysis.hits.forEach((hit, index) => {
      expect(Math.abs(hit.start - times[index])).toBeLessThan(0.065);
      expect(hit.confidence).toBeGreaterThan(0);
      expect(hit.confidence).toBeLessThanOrEqual(1);
    });
    expect(analysis.bpm).toBe(120);
    expect(analysis.hits.map((hit) => hit.accent)).toEqual([true, false, true, false, true, false]);
  });

  it('detects repeated attacks of the same sustained pitch rather than only pitch changes', () => {
    // Four identical C4 notes: the pitch never changes, only the energy dips
    // between notes. Rhythm mode should treat each new attack as a Do tap.
    const c4 = 440 * 2 ** ((60 - 69) / 12);
    const note = toneTrack([c4, c4 * 2, c4 * 3]);
    const samples = concat([note, note, note, note], 0.035);
    const analysis = detectRhythmAnalysis(samples, SR);

    expect(analysis.hits).toHaveLength(4);
    for (let index = 0; index < 4; index++) {
      const expected = index * (0.22 + 0.035);
      expect(Math.abs(analysis.hits[index].start - expected)).toBeLessThan(0.08);
    }
    const plan = buildRhythmTilePlan(analysis)!;
    expect(plan.steps).toHaveLength(4);
    expect(plan.counts).toEqual({ do: 4, re: 0, mi: 0, fa: 0, sol: 0, la: 0, ti: 0, doHigh: 0 });
  });

  it('does not keep firing on one long sustained tone or quiet background', () => {
    const note = toneTrack([261.63, 329.63, 392], 2.4, SR);
    const analysis = detectRhythmAnalysis(note, SR);
    expect(analysis.hits.length).toBeLessThanOrEqual(2);
    const quiet = new Float32Array(SR * 2);
    for (let i = 0; i < quiet.length; i++) quiet[i] = Math.sin((2 * Math.PI * 220 * i) / SR) * 0.0002;
    expect(detectRhythmAnalysis(quiet, SR).hits).toHaveLength(0);
  });

  it('accepts 44.1 kHz and 48 kHz recordings used by the rest of the pipeline', () => {
    const times = [0.25, 0.75, 1.25, 1.75, 2.25, 2.75];
    for (const rate of [44100, 48000]) {
      const analysis = detectRhythmAnalysis(clickTrack(times, 3.3, rate), rate);
      expect(analysis.hits).toHaveLength(times.length);
      expect(analysis.bpm).toBe(120);
      analysis.hits.forEach((hit, index) => {
        expect(Math.abs(hit.start - times[index])).toBeLessThan(0.065);
      });
    }
  });

  it('reports no reliable tempo when there is no repeating pulse', () => {
    const analysis = detectRhythmAnalysis(clickTrack([0.16, 0.33, 0.71], 1.2), SR);
    expect(analysis.hits).toHaveLength(3);
    expect(analysis.bpm).toBeNull();
  });
});

describe('rhythm tile plan', () => {
  it('maps every attack to one Do tile and keeps relative timing', () => {
    const rhythm: RhythmAnalysis = {
      bpm: 100,
      hits: [
        { start: 0.1, confidence: 0.9, accent: true },
        { start: 0.19, confidence: 0.5, accent: false },
        { start: 0.45, confidence: 0.8, accent: false },
      ],
    };
    const plan = buildRhythmTilePlan(rhythm)!;
    expect(plan.anchorMidi).toBe(60);
    expect(plan.anchorName).toBe('C4');
    expect(plan.steps.map((step) => step.start)).toEqual([0.1, 0.19, 0.45]);
    expect(plan.steps.every((step) => step.tiles.length === 1 && step.tiles[0].tileId === 'do')).toBe(true);
    expect(plan.steps.every((step) => step.tiles[0].sourceMidi === 60 && !step.folded)).toBe(true);
    expect(plan.totalSteps).toBe(3);
    expect(plan.totalNotes).toBe(3);
    expect(plan.combos).toEqual([]);
    expect(plan.counts.do).toBe(3);
    expect(plan.counts.doHigh).toBe(0);
    // A 90 ms tap would overlap the next onset at 190 ms after only 70 ms of
    // space; allow at least 20 ms of key-up/retrigger time.
    expect(plan.steps[0].end - plan.steps[0].start).toBeLessThanOrEqual(0.07);
    expect(plan.steps[0].end).toBeLessThanOrEqual(plan.steps[1].start - 0.02);
    expect(plan.steps[1].end - plan.steps[1].start).toBeGreaterThanOrEqual(RHYTHM_MIN_EVENT_MS / 1000);
    expect(plan.steps[2].end - plan.steps[2].start).toBeCloseTo(0.09, 3);
  });

  it('is deterministic and does not mutate its input', () => {
    const rhythm: RhythmAnalysis = { bpm: null, hits: [{ start: 0.3, confidence: 1, accent: false }] };
    const snapshot = JSON.stringify(rhythm);
    const first = buildRhythmTilePlan(rhythm)!;
    const second = buildRhythmTilePlan(rhythm)!;
    expect(first).toEqual(second);
    expect(JSON.stringify(rhythm)).toBe(snapshot);
    expect(first.steps[0].tiles[0].confidence).toBe(1);
  });
});
