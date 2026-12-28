import { describe, expect, it } from 'vitest';
import {
  AUTOPLAY_LEAD_IN_MS,
  AUTOPLAY_MAX_EVENTS,
  AUTOPLAY_MAX_EVENT_MS,
  AUTOPLAY_MIN_EVENT_MS,
  AUTOPLAY_MIN_RETRIGGER_GAP_MS,
  AUTOPLAY_PULSE_MS,
  buildInstrumentPlayback,
  instrumentPlaybackParams,
} from '../src/utils/music/instrumentPlayback';
import type { RhythmAnalysis, TileHit, TileId, TilePlan } from '../src/utils/music/types';

function hit(tileId: TileId, overrides: Partial<TileHit> = {}): TileHit {
  return {
    tileId,
    sourceMidi: 60,
    targetMidi: 60,
    pitchShift: 0,
    folded: false,
    deviation: 0,
    confidence: 1,
    ...overrides,
  };
}

function plan(steps: Array<{ start: number; end: number; tiles: TileHit[] }>): Pick<TilePlan, 'steps'> {
  return {
    steps: steps.map((step, index) => ({
      index,
      ...step,
      folded: step.tiles.some((tile) => tile.folded),
      collapsedCount: 0,
    })),
  };
}

function rhythm(accents: boolean[]): RhythmAnalysis {
  return {
    bpm: 120,
    hits: accents.map((accent, index) => ({
      start: index * 0.5,
      accent,
      confidence: accent ? 0.9 : 0.5,
      deviation: 0,
    })),
  };
}

describe('recorder auto-play schedule', () => {
  it('maps the tile sequence to the seven recorder keys, including high Do', () => {
    const playback = buildInstrumentPlayback(plan([
      { start: 0.4, end: 0.9, tiles: [hit('do')] },
      { start: 0.9, end: 1.3, tiles: [hit('re')] },
      { start: 1.3, end: 1.8, tiles: [hit('mi')] },
      { start: 1.8, end: 2.3, tiles: [hit('fa')] },
      { start: 2.3, end: 2.8, tiles: [hit('sol')] },
      { start: 2.8, end: 3.3, tiles: [hit('la')] },
      { start: 3.3, end: 3.8, tiles: [hit('ti')] },
      { start: 3.8, end: 4.3, tiles: [hit('doHigh')] },
    ]));
    expect(playback.instrument).toBe('recorder');
    expect(playback.events.map((event) => event.keys)).toEqual([
      ['A'], ['S'], ['D'], ['F'], ['J'], ['K'], ['L'], ['A'],
    ]);
    expect(playback.events[0]).toEqual({ atMs: 400, durationMs: 500, keys: ['A'] });
    expect(playback.foldedHits).toBe(1);
    expect(playback.leadInMs).toBe(AUTOPLAY_LEAD_IN_MS);
    expect(playback.songMs).toBe(4300);
    expect(playback.durationMs).toBe(4300 + AUTOPLAY_LEAD_IN_MS);
    expect(playback.tooLong).toBe(false);
    expect(playback.tooManySteps).toBe(false);
  });

  it('plays only the primary hit when a melody result contains simultaneous tiles', () => {
    const playback = buildInstrumentPlayback(plan([
      { start: 0.2, end: 0.7, tiles: [hit('do', { confidence: 0.8 }), hit('mi', { confidence: 0.95 })] },
      { start: 0.9, end: 1.4, tiles: [hit('do', { confidence: 0.98 }), hit('sol', { confidence: 0.6 })] },
      { start: 1.6, end: 2.0, tiles: [hit('doHigh', { targetMidi: 72 }), hit('mi', { confidence: 0.8, targetMidi: 64 })] },
    ]), 500);
    expect(playback.events).toEqual([
      { atMs: 200, durationMs: 500, keys: ['D'] },
      { atMs: 900, durationMs: 500, keys: ['A'] },
      { atMs: 1600, durationMs: 400, keys: ['A'] },
    ]);
    expect(playback.mergedHits).toBe(3);
    expect(playback.foldedHits).toBe(1);
    expect([...instrumentPlaybackParams(playback).events[0].keys]).toEqual(['D']);
  });

  it('merges tiles sharing a recorder key and counts folded/merged details', () => {
    const playback = buildInstrumentPlayback(plan([
      { start: 0.1, end: 0.4, tiles: [hit('do'), hit('doHigh', { targetMidi: 72 })] },
    ]));
    expect(playback.events[0].keys).toEqual(['A']);
    expect(playback.mergedHits).toBe(1);
    expect(playback.foldedHits).toBe(1);
  });

  it('clamps very short and very long recorder notes to playable key holds', () => {
    const playback = buildInstrumentPlayback(plan([
      { start: 0, end: 0.001, tiles: [hit('do')] },
      { start: 1, end: 12, tiles: [hit('re')] },
    ]));
    expect(playback.events[0].durationMs).toBe(AUTOPLAY_MIN_EVENT_MS);
    expect(playback.events[1].durationMs).toBe(AUTOPLAY_MAX_EVENT_MS);
    expect(playback.songMs).toBe(11_000);
  });

  it('releases the recorder before changing to any different key', () => {
    const held = buildInstrumentPlayback(plan([
      { start: 0.05, end: 0.3, tiles: [hit('do')] },
      { start: 0.1, end: 0.6, tiles: [hit('re')] },
      { start: 0.3, end: 0.7, tiles: [hit('mi')] },
      { start: 0.42, end: 0.9, tiles: [hit('do')] },
    ]), 0);
    expect(held.events).toEqual([
      { atMs: 50, durationMs: 50, keys: ['A'] },
      { atMs: 100, durationMs: 200, keys: ['S'] },
      { atMs: 300, durationMs: 120, keys: ['D'] },
      { atMs: 420, durationMs: 480, keys: ['A'] },
    ]);
  });

  it('shortens a long note to leave the retrigger gap, and skips dense repeats', () => {
    const tightened = buildInstrumentPlayback(plan([
      { start: 0.05, end: 0.4, tiles: [hit('do')] },
      { start: 0.1, end: 0.5, tiles: [hit('re')] },
      { start: 0.119, end: 0.5, tiles: [hit('do')] },
    ]), 0);
    expect(tightened.events).toEqual([
      { atMs: 50, durationMs: 50, keys: ['A'] },
      { atMs: 100, durationMs: 400, keys: ['S'] },
    ]);
    expect(tightened.skippedHits).toBe(1);

    const dense = buildInstrumentPlayback(plan([
      { start: 0.05, end: 0.3, tiles: [hit('do')] },
      { start: 0.1, end: 0.3, tiles: [hit('do')] },
      { start: 0.119, end: 0.3, tiles: [hit('do')] },
    ]), 0);
    expect(dense.events).toEqual([
      { atMs: 50, durationMs: 45, keys: ['A'] },
      { atMs: 119, durationMs: 181, keys: ['A'] },
    ]);
  });
});

describe('single-key guitar and percussion schedules', () => {
  it('maps every guitar degree onto one chord key and triggers short pulses', () => {
    const tiles: TileId[] = ['do', 're', 'mi', 'fa', 'sol', 'la', 'ti', 'doHigh'];
    const playback = buildInstrumentPlayback(
      plan(tiles.map((tileId, index) => ({ start: index * 0.2, end: index * 0.2 + 0.18, tiles: [hit(tileId)] }))),
      { instrument: 'guitar' },
    );
    expect(playback.instrument).toBe('guitar');
    expect(playback.events.map((event) => event.keys[0])).toEqual(['A', 'S', 'D', 'F', 'J', 'K', 'L', 'A']);
    expect(playback.events.every((event) => event.keys.length === 1)).toBe(true);
    expect(playback.events.every((event) => event.durationMs === AUTOPLAY_PULSE_MS)).toBe(true);
    expect(playback.foldedHits).toBe(1);
    expect(playback.accentHits).toBe(0);
  });

  it('uses the primary hit for a guitar chord step and keeps only one key', () => {
    const playback = buildInstrumentPlayback(plan([
      { start: 0, end: 0.5, tiles: [hit('do', { confidence: 0.7 }), hit('sol', { confidence: 0.9 })] },
    ]), { instrument: 'guitar' });
    expect(playback.events).toEqual([{ atMs: 0, durationMs: AUTOPLAY_PULSE_MS, keys: ['J'] }]);
    expect(playback.mergedHits).toBe(1);
  });

  it.each(['maracas', 'snare'] as const)('%s maps accented rhythm hits to J and others to F', (instrument) => {
    const accents = [true, false, false, true];
    const playback = buildInstrumentPlayback(
      plan(accents.map((_, index) => ({ start: index * 0.5, end: index * 0.5 + 0.1, tiles: [hit('do')] }))),
      { instrument, rhythm: rhythm(accents) },
    );
    expect(playback.instrument).toBe(instrument);
    expect(playback.events.map((event) => event.keys[0])).toEqual(['J', 'F', 'F', 'J']);
    expect(playback.events.every((event) => event.durationMs === AUTOPLAY_PULSE_MS)).toBe(true);
    expect(playback.accentHits).toBe(2);
  });

  it('drops drum hits that are too close for two playable gestures without losing the chain', () => {
    const playback = buildInstrumentPlayback(
      plan([0, 60, 120, 190].map((atMs) => ({ start: atMs / 1000, end: atMs / 1000 + 0.05, tiles: [hit('do')] }))),
      { instrument: 'snare' },
    );
    expect(playback.events.map((event) => event.atMs)).toEqual([0, 120, 190]);
    expect(playback.events.map((event) => event.durationMs)).toEqual([70, 46, 70]);
    expect(playback.events.every((event) => event.keys[0] === 'F')).toBe(true);
  });

  it('shortens a pulse to fit the retrigger gap when possible', () => {
    const playback = buildInstrumentPlayback(
      plan([0, 80].map((atMs) => ({ start: atMs / 1000, end: atMs / 1000 + 0.1, tiles: [hit('do')] }))),
      { instrument: 'guitar' },
    );
    expect(playback.events.map((event) => event.durationMs)).toEqual([80 - AUTOPLAY_MIN_RETRIGGER_GAP_MS, 70]);
  });
});

describe('schedule limits and desktop payload', () => {
  it('reports plans over the desktop action limits', () => {
    const cycle: TileId[] = ['do', 're', 'mi'];
    const tooMany = buildInstrumentPlayback(plan(
      Array.from({ length: AUTOPLAY_MAX_EVENTS + 1 }, (_, index) => ({
        // 30 ms spacing per key means each lane is retriggered every 90 ms.
        start: index * 0.03,
        end: index * 0.03 + 0.045,
        tiles: [hit(cycle[index % cycle.length])],
      })),
    ));
    expect(tooMany.events.length + tooMany.skippedHits).toBe(AUTOPLAY_MAX_EVENTS + 1);
    expect(tooMany.tooManySteps).toBe(true);

    const tooLong = buildInstrumentPlayback(plan([
      { start: 298_000, end: 298_500, tiles: [hit('do')] },
    ]));
    expect(tooLong.tooLong).toBe(true);
  });

  it('sends only the payload accepted by the desktop action, including the instrument', () => {
    const playback = buildInstrumentPlayback(plan([
      { start: 0.255, end: 0.755, tiles: [hit('do', { confidence: 0.95 }), hit('mi', { confidence: 0.5 })] },
    ]));
    expect(instrumentPlaybackParams(playback)).toEqual({
      leadInMs: AUTOPLAY_LEAD_IN_MS,
      instrument: 'recorder',
      events: [{ atMs: 255, durationMs: 500, keys: ['A'] }],
    });
    expect(Object.keys(instrumentPlaybackParams(playback)).sort()).toEqual(['events', 'instrument', 'leadInMs']);
  });
});
