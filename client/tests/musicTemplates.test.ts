import { describe, expect, it } from 'vitest';

import {
  MAX_MUSIC_TEMPLATES,
  MAX_TEMPLATE_NAME_LENGTH,
  MUSIC_TEMPLATES_STORAGE_KEY,
  TEMPLATE_NAME_REQUIRED_ERROR,
  createMusicTemplate,
  deleteMusicTemplate,
  loadMusicTemplates,
  normalizeTemplateName,
  parseMusicTemplates,
  renameMusicTemplate,
  saveMusicTemplates,
  serializeMusicTemplates,
  setMusicTemplateAnchor,
  suggestTemplateName,
} from '@/utils/music/musicTemplates';
import { ANCHOR_OPTIONS, buildTilePlan } from '@/utils/music/tileMapping';
import { buildRhythmTilePlan } from '@/utils/music/rhythmAnalysis';
import type { NoteEvent, RhythmAnalysis } from '@/utils/music/types';

function note(midi: number, start: number, duration = 0.25): NoteEvent {
  return {
    start,
    end: start + duration,
    midi,
    frequency: 440 * 2 ** ((midi - 69) / 12),
    confidence: 0.92,
  };
}

const melody: NoteEvent[] = [note(60, 0), note(64, 0.25), note(60, 0.5), note(64, 0.5), note(67, 0.75)];

function memoryStorage(seed: Record<string, string> = {}) {
  const map = new Map(Object.entries(seed));
  return {
    map,
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe('music template model', () => {
  it('offers every semitone from C3 through C6 as manual Do choices', () => {
    expect(ANCHOR_OPTIONS[0]).toBe(48);
    expect(ANCHOR_OPTIONS[ANCHOR_OPTIONS.length - 1]).toBe(84);
    expect(ANCHOR_OPTIONS).toHaveLength(37);
    expect(ANCHOR_OPTIONS).toContain(60);
    expect(ANCHOR_OPTIONS).toContain(61);
  });

  it('normalizes names and caps their length', () => {
    expect(normalizeTemplateName('  星空\t  melody   ')).toBe('星空 melody');
    expect(Array.from(normalizeTemplateName('a'.repeat(100)))).toHaveLength(MAX_TEMPLATE_NAME_LENGTH);
    expect(normalizeTemplateName('   ')).toBe('');
  });

  it('suggests unique names from a filename and avoids collisions', () => {
    expect(suggestTemplateName('C:\\music\\Twinkle.mp3', [], 'Untitled')).toBe('Twinkle');
    expect(suggestTemplateName('Twinkle.mp3', ['Twinkle'], 'Untitled')).toBe('Twinkle (2)');
    expect(suggestTemplateName('Twinkle.wav', ['Twinkle', 'Twinkle (2)'], 'Untitled')).toBe('Twinkle (3)');
    expect(suggestTemplateName('', [], '未命名旋律')).toBe('未命名旋律');
    const longStem = 'x'.repeat(MAX_TEMPLATE_NAME_LENGTH);
    const numbered = suggestTemplateName(`${longStem}.wav`, [longStem], 'Untitled');
    expect(Array.from(numbered).length).toBeLessThanOrEqual(MAX_TEMPLATE_NAME_LENGTH);
    expect(numbered.endsWith(' (2)')).toBe(true);
  });

  it('creates an immutable snapshot and round-trips the tile order', () => {
    const template = createMusicTemplate(
      { name: '  夜曲  ', notes: melody, anchorMidi: 60 },
      { now: 1000, id: 'tpl-1' },
    );
    expect(template).toMatchObject({ id: 'tpl-1', name: '夜曲', createdAt: 1000, updatedAt: 1000, anchorMidi: 60 });
    expect(template.notes).toEqual(melody);
    expect(template.notes).not.toBe(melody);
    expect(template.notes[0]).not.toBe(melody[0]);

    // Mutating the live recognition must not alter an already saved snapshot.
    melody[0].midi = 61;
    expect(template.notes[0].midi).toBe(60);

    const restored = parseMusicTemplates(serializeMusicTemplates([template]))[0];
    const originalPlan = buildTilePlan(template.notes, { anchorMidi: template.anchorMidi! });
    const restoredPlan = buildTilePlan(restored.notes, { anchorMidi: restored.anchorMidi! });
    expect(restored).toEqual(template);
    expect(restoredPlan!.steps.map((step) => step.tiles.map((hit) => hit.tileId))).toEqual(
      originalPlan!.steps.map((step) => step.tiles.map((hit) => hit.tileId)),
    );
    expect(restoredPlan!.counts).toEqual(originalPlan!.counts);
    expect(restoredPlan!.combos).toEqual(originalPlan!.combos);
  });

  it('rejects blank template names and note-less templates', () => {
    expect(() => createMusicTemplate({ name: '   ', notes: melody, anchorMidi: null })).toThrow(TEMPLATE_NAME_REQUIRED_ERROR);
    expect(() => createMusicTemplate({ name: 'Empty', notes: [], anchorMidi: null })).toThrow(/at least one valid note/i);
    expect(() => createMusicTemplate({ name: 'Empty', notes: [note(60, 1, 0)], anchorMidi: null })).toThrow(
      /at least one valid note/i,
    );
  });

  it('renames, updates a saved tonic and deletes templates immutably', () => {
    const first = createMusicTemplate({ name: 'Song', notes: melody, anchorMidi: null }, { now: 10, id: 'a' });
    const second = createMusicTemplate({ name: 'Other', notes: melody, anchorMidi: null }, { now: 10, id: 'b' });
    const list = [first, second];

    const renamed = renameMusicTemplate(list, 'a', '  New   Name ', 20);
    expect(renamed[0]).toMatchObject({ name: 'New Name', updatedAt: 20 });
    expect(renamed[1]).toBe(second);
    expect(list[0].name).toBe('Song');
    expect(() => renameMusicTemplate(list, 'a', '   ')).toThrow(TEMPLATE_NAME_REQUIRED_ERROR);
    expect(renameMusicTemplate(list, 'missing', 'Nope')).toBe(list);

    const anchored = setMusicTemplateAnchor(list, 'a', 72, 30);
    expect(anchored[0]).toMatchObject({ anchorMidi: 72, updatedAt: 30 });
    expect(setMusicTemplateAnchor(anchored, 'a', 72)).toBe(anchored);
    expect(setMusicTemplateAnchor(list, 'a', 85)[0].anchorMidi).toBeNull();
    expect(setMusicTemplateAnchor(list, 'a', 61)[0].anchorMidi).toBe(61);

    const removed = deleteMusicTemplate(list, 'a');
    expect(removed).toEqual([second]);
    expect(deleteMusicTemplate(list, 'missing')).toBe(list);
  });

  it('tolerantly parses legacy arrays, bad notes, duplicate ids and invalid anchors', () => {
    const valid = createMusicTemplate({ name: 'Good', notes: melody, anchorMidi: 60 }, { now: 5, id: 'good' });
    const raw = JSON.stringify([
      valid,
      { ...valid, name: 'Duplicate id' },
      { ...valid, id: 'bad-anchor', anchorMidi: 85 },
      { ...valid, id: 'no-notes', notes: 'nope' },
      { ...valid, id: 7 },
      null,
      { ...valid, id: 'bad-name', name: '  ' },
      { ...valid, id: 'partial', notes: [note(60, 0), { start: 2, end: 1 }, 'junk'] },
      { ...valid, id: 'no-valid-notes', notes: [{ start: -1, end: 1, midi: 60, frequency: 261, confidence: 1 }] },
    ]);
    const parsed = parseMusicTemplates(raw);
    expect(parsed.map((template) => template.id)).toEqual(['good', 'bad-anchor', 'partial']);
    expect(parsed[1].anchorMidi).toBeNull();
    expect(parsed[2].notes).toHaveLength(1);
    expect(parsed[2].notes[0].midi).toBe(60);
    expect(parseMusicTemplates('{not json')).toEqual([]);
    expect(parseMusicTemplates(JSON.stringify({ version: 1, templates: [valid] }))).toEqual([valid]);
    expect(parseMusicTemplates('null')).toEqual([]);
  });

  it(`caps hydrated templates at ${MAX_MUSIC_TEMPLATES}`, () => {
    const many = Array.from({ length: MAX_MUSIC_TEMPLATES + 12 }, (_, index) =>
      createMusicTemplate({ name: `Song ${index}`, notes: [note(60, 0)], anchorMidi: null }, { now: index, id: `id-${index}` }),
    );
    const parsed = parseMusicTemplates(JSON.stringify(many));
    expect(parsed).toHaveLength(MAX_MUSIC_TEMPLATES);
    expect(parsed[0].id).toBe('id-0');
    expect(parsed[parsed.length - 1].id).toBe(`id-${MAX_MUSIC_TEMPLATES - 1}`);
  });

  it('loads and saves through local storage, including unavailable or full storage', () => {
    expect(loadMusicTemplates(null)).toEqual([]);
    expect(saveMusicTemplates([], null)).toBe(false);

    const storage = memoryStorage();
    const template = createMusicTemplate({ name: 'Saved', notes: melody, anchorMidi: null }, { now: 7, id: 'saved' });
    expect(saveMusicTemplates([template], storage)).toBe(true);
    expect(storage.map.has(MUSIC_TEMPLATES_STORAGE_KEY)).toBe(true);
    expect(loadMusicTemplates(storage)).toEqual([template]);

    const corrupt = memoryStorage({ [MUSIC_TEMPLATES_STORAGE_KEY]: '{broken' });
    expect(loadMusicTemplates(corrupt)).toEqual([]);
    const throwingRead = { getItem: () => { throw new Error('denied'); } };
    expect(loadMusicTemplates(throwingRead)).toEqual([]);
    const full = { setItem: () => { throw new Error('QuotaExceededError'); } };
    expect(saveMusicTemplates([template], full)).toBe(false);
  });

  it('stores rhythm recognitions as a deep-copied, round-trippable template', () => {
    const rhythm: RhythmAnalysis = {
      bpm: 120,
      hits: [
        { start: 0.2, confidence: 0.94, accent: true },
        { start: 0.7, confidence: 0.45, accent: false },
        { start: 1.2, confidence: 0.88, accent: true },
        { start: 1.7, confidence: 0.42, accent: false },
      ],
    };
    const template = createMusicTemplate({ name: '  律动练习  ', mode: 'rhythm', rhythm }, { now: 55, id: 'rhythm-1' });
    expect(template).toMatchObject({
      id: 'rhythm-1',
      name: '律动练习',
      mode: 'rhythm',
      notes: [],
      anchorMidi: null,
      rhythm,
    });
    expect(template.rhythm).not.toBe(rhythm);
    expect(template.rhythm!.hits[0]).not.toBe(rhythm.hits[0]);

    rhythm.hits[0].start = 99;
    expect(template.rhythm!.hits[0].start).toBe(0.2);

    const restored = parseMusicTemplates(serializeMusicTemplates([template]))[0];
    expect(restored).toEqual(template);
    expect(restored.mode).toBe('rhythm');
    expect(restored.rhythm!.hits).toHaveLength(4);
    expect(restored.rhythm!.bpm).toBe(120);
    const plan = buildRhythmTilePlan(restored.rhythm!)!;
    expect(plan.totalSteps).toBe(4);
    expect(plan.counts.do).toBe(4);
    expect(plan.steps.map((step) => step.start)).toEqual([0.2, 0.7, 1.2, 1.7]);
  });

  it('rejects empty rhythm templates and ignores anchors for rhythm snapshots', () => {
    expect(() => createMusicTemplate({ name: 'Empty beat', mode: 'rhythm', rhythm: { bpm: 120, hits: [] } })).toThrow(
      /rhythm hit/i,
    );
    expect(() => createMusicTemplate({ name: 'Missing beat', mode: 'rhythm' })).toThrow(/rhythm hit/i);

    const rhythm: RhythmAnalysis = { bpm: null, hits: [{ start: 0.1, confidence: 0.8, accent: false }] };
    const list = [
      createMusicTemplate({ name: 'Beat', mode: 'rhythm', rhythm, anchorMidi: 60 }, { now: 1, id: 'beat' }),
    ];
    const anchored = setMusicTemplateAnchor(list, 'beat', 72);
    expect(anchored).toBe(list);
    const renamed = renameMusicTemplate(list, 'beat', '  New Beat ', 10);
    expect(renamed[0].name).toBe('New Beat');
    expect(renamed[0].updatedAt).toBe(10);
    expect(renamed[0].rhythm).toEqual(rhythm);
    expect(renamed[0].notes).toEqual([]);
  });

  it('sanitizes stored rhythm hits and drops damaged rhythm templates without leaking them into melody mode', () => {
    const valid = createMusicTemplate(
      {
        name: 'Beat',
        mode: 'rhythm',
        rhythm: {
          bpm: 90,
          hits: [
            { start: 0.6, confidence: 0.8, accent: true },
            { start: 0.2, confidence: 0.4, accent: false },
          ],
        },
      },
      { now: 5, id: 'beat' },
    );
    const raw = JSON.stringify([
      valid,
      { ...valid, id: 'no-rhythm', rhythm: null },
      { ...valid, id: 'bad-mode-rhythm', mode: 'melody' },
      {
        ...valid,
        id: 'partial-rhythm',
        mode: 'rhythm',
        notes: [note(60, 0)],
        rhythm: {
          bpm: 999,
          hits: [
            { start: 0.7, confidence: 2, accent: 1 },
            { start: -1, confidence: 0.5 },
            { start: 0.25, confidence: -0.3, accent: false },
            { start: '0.3', confidence: 0.4 },
            'junk',
            null,
          ],
        },
      },
      { ...valid, id: 'empty-rhythm', rhythm: { hits: [] } },
    ]);
    const parsed = parseMusicTemplates(raw);
    // Rhythm entries with missing/empty hits and a rhythm entry relabelled as
    // melody (and therefore missing notes) are all discarded.
    expect(parsed.map((template) => template.id)).toEqual(['beat', 'partial-rhythm']);
    expect(parsed[0].rhythm!.hits.map((hit) => hit.start)).toEqual([0.2, 0.6]);
    expect(parsed[1].mode).toBe('rhythm');
    expect(parsed[1].notes).toEqual([]);
    expect(parsed[1].anchorMidi).toBeNull();
    expect(parsed[1].rhythm!.hits.map((hit) => hit.start)).toEqual([0.25, 0.7]);
    expect(parsed[1].rhythm!.hits[0].confidence).toBe(0);
    expect(parsed[1].rhythm!.hits[1].confidence).toBe(1);
    expect(parsed[1].rhythm!.hits[1].accent).toBe(true);
    expect(parsed[1].rhythm!.bpm).toBeNull();
  });
});
