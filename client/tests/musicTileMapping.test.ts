import { describe, expect, it } from 'vitest';

import { buildTilePlan, midiNoteName } from '@/utils/music/tileMapping';
import type { NoteEvent, TilePlan } from '@/utils/music/types';

function note(midi: number, start: number, duration = 0.2, confidence = 0.95): NoteEvent {
  return {
    start,
    end: start + duration,
    midi,
    frequency: 440 * 2 ** ((midi - 69) / 12),
    confidence,
  };
}

function notes(midis: number[]): NoteEvent[] {
  return midis.map((midi, index) => note(midi, index * 0.25));
}

function tilesOf(plan: TilePlan): string[][] {
  return plan.steps.map((step) => step.tiles.map((tile) => tile.tileId));
}

describe('buildTilePlan', () => {
  it('maps a C major scale across the full eight-tile bank', () => {
    const plan = buildTilePlan(notes([60, 62, 64, 65, 67, 69, 71, 72]));
    expect(plan).not.toBeNull();
    expect(plan!.anchorMidi).toBe(60);
    expect(plan!.anchorName).toBe('C4');
    expect(tilesOf(plan!)).toEqual([['do'], ['re'], ['mi'], ['fa'], ['sol'], ['la'], ['ti'], ['doHigh']]);
    expect(plan!.counts).toEqual({
      do: 1,
      re: 1,
      mi: 1,
      fa: 1,
      sol: 1,
      la: 1,
      ti: 1,
      doHigh: 1,
    });
    expect(plan!.foldedCount).toBe(0);
    expect(plan!.snappedCount).toBe(0);
    for (const step of plan!.steps) {
      expect(step.tiles).toHaveLength(1);
      expect(step.tiles[0].folded).toBe(false);
      expect(step.tiles[0].pitchShift).toBe(0);
    }
  });

  it('auto-picks a movable tonic for a G major phrase', () => {
    const plan = buildTilePlan(notes([67, 69, 71, 72, 74]));
    expect(plan!.anchorMidi).toBe(67);
    expect(plan!.anchorName).toBe('G4');
    expect(tilesOf(plan!)).toEqual([['do'], ['re'], ['mi'], ['fa'], ['sol']]);
  });

  it('honours a fixed tonic pitch class', () => {
    const auto = buildTilePlan(notes([67, 69, 71, 72, 74]));
    const forced = buildTilePlan(notes([67, 69, 71, 72, 74]), { tonicPitchClass: 0 });
    expect(forced!.anchorMidi % 12).toBe(0);
    expect(tilesOf(forced!)).toEqual([['sol'], ['la'], ['ti'], ['doHigh'], ['re']]);
    expect(forced!.foldedCount).toBeGreaterThan(0);
    expect(auto!.foldedCount).toBe(0);
  });

  it('counts tiles and preserves note order', () => {
    const plan = buildTilePlan(notes([60, 62, 60, 64, 60, 62, 60]));
    expect(plan!.anchorMidi).toBe(60);
    expect(tilesOf(plan!)).toEqual([['do'], ['re'], ['do'], ['mi'], ['do'], ['re'], ['do']]);
    expect(plan!.counts.do).toBe(4);
    expect(plan!.counts.re).toBe(2);
    expect(plan!.counts.mi).toBe(1);
    expect(plan!.totalNotes).toBe(7);
    expect(plan!.totalSteps).toBe(7);
    expect(plan!.steps.map((step) => step.index)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('folds notes beyond the base octave into the matching tile', () => {
    const plan = buildTilePlan(notes([60, 62, 64, 65, 67, 69, 71, 72, 74, 76]));
    expect(plan!.anchorMidi).toBe(60);
    expect(tilesOf(plan!)).toEqual([
      ['do'],
      ['re'],
      ['mi'],
      ['fa'],
      ['sol'],
      ['la'],
      ['ti'],
      ['doHigh'],
      ['re'],
      ['mi'],
    ]);
    expect(plan!.foldedCount).toBe(2);
    expect(plan!.steps[8].tiles[0].targetMidi).toBe(74 - 12);
    expect(plan!.steps[8].tiles[0].pitchShift).toBe(-12);
  });

  it('handles out-of-tune notes and reports snapping', () => {
    const plan = buildTilePlan(notes([60, 62.3, 64]));
    expect(tilesOf(plan!)).toEqual([['do'], ['re'], ['mi']]);
    expect(plan!.snappedCount).toBe(1);
    expect(plan!.steps[1].tiles[0].deviation).toBeCloseTo(0.3, 5);
  });

  it('returns null for an empty melody', () => {
    expect(buildTilePlan([])).toBeNull();
  });

  it('turns two simultaneous notes into one two-tile step', () => {
    const plan = buildTilePlan([note(64, 0, 0.4, 0.9), note(60, 0, 0.4, 0.95)])!;
    expect(plan.anchorMidi).toBe(60);
    expect(plan.steps).toHaveLength(1);
    expect(tilesOf(plan)).toEqual([['do', 'mi']]);
    expect(plan.steps[0].tiles.map((tile) => tile.sourceMidi)).toEqual([60, 64]);
    expect(plan.steps[0].tiles[0]).toMatchObject({
      targetMidi: 60,
      pitchShift: 0,
      folded: false,
      deviation: 0,
      confidence: 0.95,
    });
    expect(plan.counts.do).toBe(1);
    expect(plan.counts.mi).toBe(1);
    expect(plan.totalSteps).toBe(1);
    expect(plan.totalNotes).toBe(2);
    expect(plan.combos).toEqual([{ key: 'do+mi', tileIds: ['do', 'mi'], count: 1 }]);
  });

  it('groups slightly different detected onsets into the same step', () => {
    const plan = buildTilePlan([note(60, 0, 0.3), note(64, 0.045, 0.3), note(62, 0.35, 0.3)])!;
    expect(tilesOf(plan)).toEqual([['do', 'mi'], ['re']]);
    expect(plan.totalSteps).toBe(2);
    expect(plan.totalNotes).toBe(3);
    expect(plan.combos).toHaveLength(1);
    expect(plan.counts.do).toBe(1);
    expect(plan.counts.mi).toBe(1);
    expect(plan.counts.re).toBe(1);
  });

  it('aggregates simultaneous tile pairs while counting each tile press', () => {
    const plan = buildTilePlan([
      note(60, 0),
      note(64, 0.01),
      note(60, 0.5),
      note(64, 0.5),
      note(67, 1.0),
      note(60, 1.5),
      note(67, 1.5),
      note(60, 2.0),
      note(64, 2.0),
    ])!;
    expect(plan.anchorMidi).toBe(60);
    expect(tilesOf(plan)).toEqual([
      ['do', 'mi'],
      ['do', 'mi'],
      ['sol'],
      ['do', 'sol'],
      ['do', 'mi'],
    ]);
    expect(plan.totalSteps).toBe(5);
    expect(plan.totalNotes).toBe(9);
    expect(plan.counts.do).toBe(4);
    expect(plan.counts.mi).toBe(3);
    expect(plan.counts.sol).toBe(2);
    expect(plan.combos).toEqual([
      { key: 'do+mi', tileIds: ['do', 'mi'], count: 3 },
      { key: 'do+sol', tileIds: ['do', 'sol'], count: 1 },
    ]);
  });

  it('collapses two notes that map to the same physical tile', () => {
    const plan = buildTilePlan([note(64, 0, 0.4, 0.8), note(76, 0.005, 0.4, 0.95)], { anchorMidi: 60 })!;
    expect(plan.totalSteps).toBe(1);
    expect(plan.steps[0].tiles).toHaveLength(1);
    expect(plan.steps[0].tiles[0]).toMatchObject({
      tileId: 'mi',
      sourceMidi: 76,
      targetMidi: 64,
      pitchShift: -12,
      folded: true,
      confidence: 0.95,
    });
    expect(plan.steps[0].folded).toBe(true);
    expect(plan.steps[0].collapsedCount).toBe(1);
    expect(plan.collapsedCount).toBe(1);
    expect(plan.foldedCount).toBe(1);
    expect(plan.counts.mi).toBe(1);
    expect(plan.totalNotes).toBe(1);
    expect(plan.combos).toEqual([]);
  });

  it('keeps the two most confident notes when more than two share an onset', () => {
    const plan = buildTilePlan([note(60, 0, 0.4, 0.95), note(64, 0, 0.4, 0.9), note(67, 0.01, 0.4, 0.8)])!;
    expect(plan.anchorMidi).toBe(60);
    expect(tilesOf(plan)).toEqual([['do', 'mi']]);
    expect(plan.steps).toHaveLength(1);
    expect(plan.totalNotes).toBe(2);
    expect(plan.counts.sol).toBe(0);
    expect(plan.droppedCount).toBe(1);
    expect(plan.collapsedCount).toBe(0);
  });
});

describe('midiNoteName', () => {
  it('uses scientific pitch notation', () => {
    expect(midiNoteName(60)).toBe('C4');
    expect(midiNoteName(69)).toBe('A4');
    expect(midiNoteName(72)).toBe('C5');
  });
});
