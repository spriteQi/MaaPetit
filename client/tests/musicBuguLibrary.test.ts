import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  apiGet: vi.fn(),
  isTauri: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));
vi.mock('@/utils/backendApi', () => ({ apiGet: mocks.apiGet }));
vi.mock('@/utils/paths', () => ({ isTauri: mocks.isTauri }));

import {
  BUGU_LIBRARY_SITE_URL,
  BuguLibraryError,
  BuguSheetError,
  buguKeyToMidi,
  loadBuguCatalog,
  parseBuguCatalog,
  parseBuguSheet,
} from '@/utils/music/buguLibrary';

const rawSong = {
  id: '  twinkle  ',
  title: '  小星星  ',
  bpm: 120,
  sheet: 'A S D F J K L',
  instrument: 'recorder',
  subtitle: '  Twinkle Twinkle  ',
  author: '  佚名  ',
  notes: '  入门曲  ',
  tags: [' 儿歌 ', '', 42, ' 练习 '],
  difficulty: 1,
};

const sheetError = (run: () => unknown): BuguSheetError => {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(BuguSheetError);
    return error as BuguSheetError;
  }
  throw new Error('Expected parseBuguSheet to throw');
};

const catalogError = (run: () => unknown): BuguLibraryError => {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(BuguLibraryError);
    return error as BuguLibraryError;
  }
  throw new Error('Expected parseBuguCatalog to throw');
};

beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.apiGet.mockReset();
  mocks.isTauri.mockReset();
  mocks.isTauri.mockReturnValue(true);
});

describe('Bugu library note names', () => {
  it('maps letter keys and numbered notation to the C-major recorder range', () => {
    expect(Array.from('ASDFJKL', buguKeyToMidi)).toEqual([60, 62, 64, 65, 67, 69, 71]);
    expect(Array.from('asdfjkl', buguKeyToMidi)).toEqual([60, 62, 64, 65, 67, 69, 71]);
    expect(Array.from('1234567', buguKeyToMidi)).toEqual([60, 62, 64, 65, 67, 69, 71]);
    expect(buguKeyToMidi('0')).toBeNull();
    expect(buguKeyToMidi('-')).toBeNull();
    expect(buguKeyToMidi('H')).toBeNull();
    expect(BUGU_LIBRARY_SITE_URL).toBe('https://bugu-tunes.yixiaojiu.top/');
  });
});

describe('Bugu ordered sheet parser', () => {
  it('expands beats, cross-beat sustain, rests and bracketed subdivisions', () => {
    const parsed = parseBuguSheet('A S | D - - 0 | [FJ] —', 120);
    expect(parsed.totalBeats).toBe(8);
    expect(parsed.durationSeconds).toBe(4);
    expect(parsed.notes.map(({ midi, start, end }) => ({ midi, start, end }))).toEqual([
      { midi: 60, start: 0, end: 0.5 },
      { midi: 62, start: 0.5, end: 1 },
      { midi: 64, start: 1, end: 2.5 },
      { midi: 65, start: 3, end: 3.25 },
      { midi: 67, start: 3.25, end: 4 },
    ]);
    for (const note of parsed.notes) {
      expect(note.confidence).toBe(1);
      expect(note.frequency).toBeCloseTo(440 * 2 ** ((note.midi - 69) / 12), 8);
    }
  });

  it('plays bracket contents in order and ignores a leading sustain before any note', () => {
    const parsed = parseBuguSheet('[-KAD] [S--L]', 60);
    expect(parsed.totalBeats).toBe(2);
    expect(parsed.notes.map(({ midi, start, end }) => ({ midi, start, end }))).toEqual([
      { midi: 69, start: 0.25, end: 0.5 },
      { midi: 60, start: 0.5, end: 0.75 },
      { midi: 64, start: 0.75, end: 1 },
      { midi: 62, start: 1, end: 1.75 },
      { midi: 71, start: 1.75, end: 2 },
    ]);
  });

  it('does not let sustain revive a note across a rest', () => {
    const parsed = parseBuguSheet('A 0 - S', 60);
    expect(parsed.totalBeats).toBe(4);
    expect(parsed.notes.map(({ midi, start, end }) => ({ midi, start, end }))).toEqual([
      { midi: 60, start: 0, end: 1 },
      { midi: 62, start: 3, end: 4 },
    ]);
  });

  it('supports multi-beat sustain and single note brackets', () => {
    const parsed = parseBuguSheet('A - | - [S]', 60);
    expect(parsed.totalBeats).toBe(4);
    expect(parsed.notes.map(({ midi, start, end }) => ({ midi, start, end }))).toEqual([
      { midi: 60, start: 0, end: 3 },
      { midi: 62, start: 3, end: 4 },
    ]);
  });

  it.each([
    ['', 'empty'],
    ['   |  | ', 'empty'],
    ['0 - —', 'empty'],
    ['[AS', 'invalid'],
    ['AS]', 'invalid'],
    ['[]', 'invalid'],
    ['A H', 'invalid'],
    ['[A1?]', 'invalid'],
  ] as const)('rejects unusable or malformed sheet %j', (sheet, code) => {
    expect(sheetError(() => parseBuguSheet(sheet, 120)).code).toBe(code);
  });

  it.each([0, -1, 400.01, Infinity, NaN])('rejects invalid tempo %s', (bpm) => {
    expect(sheetError(() => parseBuguSheet('A', bpm)).code).toBe('invalid');
  });

  it('accepts the tempo boundary and rejects oversized sheets and note runs', () => {
    expect(parseBuguSheet('A', 400).durationSeconds).toBeCloseTo(0.15, 10);
    expect(sheetError(() => parseBuguSheet('A'.repeat(100_001), 120)).code).toBe('tooLong');
    expect(sheetError(() => parseBuguSheet('A '.repeat(30_001), 120)).code).toBe('tooLong');
  });
});

describe('Bugu catalog validation', () => {
  it('normalizes metadata, keeps optional fields and drops malformed songs individually', () => {
    const catalog = parseBuguCatalog({
      songs: [
        rawSong,
        { ...rawSong, id: 'guitar', instrument: 'guitar', difficulty: undefined, tags: undefined },
        { ...rawSong, id: 'bad-bpm-low', bpm: 19.9 },
        { ...rawSong, id: 'bad-bpm-high', bpm: 400.1 },
        { ...rawSong, id: 'bad-bpm-type', bpm: '120' },
        { ...rawSong, id: 'bad-instrument', instrument: 'piano' },
        { ...rawSong, id: ' ', title: 'missing id' },
        { ...rawSong, id: 'missing-title', title: '   ' },
        { ...rawSong, id: 'missing-sheet', sheet: '   ' },
        null,
        'not a song',
      ],
      generated_at: '  2026-12-22T05:16:39.483Z  ',
    });
    expect(catalog.generatedAt).toBe('2026-12-22T05:16:39.483Z');
    expect(catalog.songs).toEqual([
      {
        id: 'twinkle',
        title: '小星星',
        bpm: 120,
        sheet: 'A S D F J K L',
        instrument: 'recorder',
        subtitle: 'Twinkle Twinkle',
        author: '佚名',
        notes: '入门曲',
        tags: ['儿歌', '练习'],
        difficulty: 1,
      },
      {
        id: 'guitar',
        title: '小星星',
        bpm: 120,
        sheet: 'A S D F J K L',
        instrument: 'guitar',
        subtitle: 'Twinkle Twinkle',
        author: '佚名',
        notes: '入门曲',
        tags: [],
      },
    ]);
  });

  it('omits optional fields that are blank or have an unrecognized difficulty', () => {
    const [{ difficulty, subtitle, author, notes, ...song }] = parseBuguCatalog({
      songs: [{ ...rawSong, difficulty: 4, subtitle: ' ', author: '', notes: 42 }],
    }).songs;
    expect({ difficulty, subtitle, author, notes }).toEqual({
      difficulty: undefined, subtitle: undefined, author: undefined, notes: undefined,
    });
    expect(Object.hasOwn(song, 'difficulty')).toBe(false);
  });

  it('treats an invalid timestamp as absent and preserves a raw sheet verbatim', () => {
    const parsed = parseBuguCatalog({ songs: [rawSong], generated_at: 123 });
    expect(parsed.generatedAt).toBeNull();
    expect(parsed.songs[0].sheet).toBe(rawSong.sheet);
    expect(Object.hasOwn(parsed.songs[0], 'score')).toBe(false);
  });

  it.each([null, [], {}, { songs: 'twinkle' }, 'songs'])('rejects invalid catalog payload %j', (payload) => {
    expect(catalogError(() => parseBuguCatalog(payload)).code).toBe('invalidCatalog');
  });

  it('reports empty and entirely invalid catalogs as empty', () => {
    expect(catalogError(() => parseBuguCatalog({ songs: [] })).code).toBe('emptyCatalog');
    expect(catalogError(() => parseBuguCatalog({ songs: [{ ...rawSong, bpm: 500 }] })).code)
      .toBe('emptyCatalog');
  });
});

describe('Bugu catalog loading', () => {
  it('uses the Tauri command on desktop', async () => {
    mocks.invoke.mockResolvedValue({ songs: [rawSong] });
    const catalog = await loadBuguCatalog();
    expect(mocks.invoke).toHaveBeenCalledWith('get_bugu_tunes_songs');
    expect(mocks.apiGet).not.toHaveBeenCalled();
    expect(catalog.songs[0].title).toBe('小星星');
  });

  it('uses the same-origin API in the browser', async () => {
    mocks.isTauri.mockReturnValue(false);
    mocks.apiGet.mockResolvedValue({ songs: [rawSong] });
    await loadBuguCatalog();
    expect(mocks.apiGet).toHaveBeenCalledWith('/music/bugu-tunes/songs');
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('wraps transport errors and lets catalog validation errors through', async () => {
    mocks.invoke.mockRejectedValueOnce(new Error('offline'));
    await expect(loadBuguCatalog()).rejects.toMatchObject({
      name: 'BuguLibraryError', code: 'requestFailed', message: 'offline',
    });
    mocks.invoke.mockRejectedValueOnce('network unavailable');
    await expect(loadBuguCatalog()).rejects.toMatchObject({
      code: 'requestFailed', message: 'network unavailable',
    });
    mocks.invoke.mockResolvedValueOnce({ songs: [] });
    await expect(loadBuguCatalog()).rejects.toMatchObject({ code: 'emptyCatalog' });
  });
});

describe('Bugu sheet C4 anchor lock (no-A-key regression)', () => {
  it('preserves exact S/D/F/J keys without transposition when anchored at C4 (60)', async () => {
    const { buildTilePlan } = await import('@/utils/music/tileMapping');
    const { buildInstrumentPlayback } = await import('@/utils/music/instrumentPlayback');
    const sheet = parseBuguSheet('S D F J', 120);
    // Locking anchorMidi = 60 (C4) keeps S/D/F/J un-transposed even when A (Do) never appears.
    const plan = buildTilePlan(sheet.notes, { anchorMidi: 60 });
    expect(plan).not.toBeNull();
    expect(plan!.anchorMidi).toBe(60);
    const playback = buildInstrumentPlayback(plan!, { instrument: 'recorder' });
    expect(playback.events.map((e) => e.keys)).toEqual([['S'], ['D'], ['F'], ['J']]);
  });
});
