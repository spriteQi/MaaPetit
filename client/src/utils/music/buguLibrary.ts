import { invoke } from '@tauri-apps/api/core';
import { apiGet } from '@/utils/backendApi';
import { isTauri } from '@/utils/paths';
import type { NoteEvent } from './types';

/** 公开曲库的网页入口，用于在导入面板中提供出处链接。 */
export const BUGU_LIBRARY_SITE_URL = 'https://bugu-tunes.yixiaojiu.top/';

export type BuguInstrument = 'recorder' | 'guitar';

export interface BuguSong {
  id: string;
  title: string;
  bpm: number;
  sheet: string;
  instrument: BuguInstrument;
  subtitle?: string;
  author?: string;
  notes?: string;
  tags: string[];
  difficulty?: 1 | 2 | 3;
}

export interface BuguCatalog {
  songs: BuguSong[];
  generatedAt: string | null;
}

export type BuguLibraryErrorCode = 'requestFailed' | 'invalidCatalog' | 'emptyCatalog';

export class BuguLibraryError extends Error {
  readonly code: BuguLibraryErrorCode;

  constructor(code: BuguLibraryErrorCode, message: string) {
    super(message);
    this.name = 'BuguLibraryError';
    this.code = code;
  }
}

export type BuguSheetErrorCode = 'empty' | 'invalid' | 'tooLong';

export class BuguSheetError extends Error {
  readonly code: BuguSheetErrorCode;

  constructor(code: BuguSheetErrorCode, message: string) {
    super(message);
    this.name = 'BuguSheetError';
    this.code = code;
  }
}

const KEY_TO_MIDI: Record<string, number> = {
  A: 60, S: 62, D: 64, F: 65, J: 67, K: 69, L: 71,
};

const DEGREE_TO_KEY: Record<string, string> = {
  '1': 'A', '2': 'S', '3': 'D', '4': 'F', '5': 'J', '6': 'K', '7': 'L',
};

const MAX_SHEET_LENGTH = 100_000;
const MAX_NOTES = 30_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function parseSong(raw: unknown): BuguSong | null {
  if (!isRecord(raw)) return null;
  const id = optionalText(raw.id);
  const title = optionalText(raw.title);
  const sheet = typeof raw.sheet === 'string' ? raw.sheet : '';
  const bpm = typeof raw.bpm === 'number' ? raw.bpm : Number.NaN;
  const instrument = raw.instrument;
  if (!id || !title || !sheet.trim() || !Number.isFinite(bpm) || bpm < 20 || bpm > 400) return null;
  if (instrument !== 'recorder' && instrument !== 'guitar') return null;

  const difficulty = raw.difficulty === 1 || raw.difficulty === 2 || raw.difficulty === 3
    ? raw.difficulty
    : undefined;
  const song: BuguSong = {
    id, title, sheet, bpm, instrument,
    tags: Array.isArray(raw.tags)
      ? raw.tags.filter((tag): tag is string => typeof tag === 'string' && Boolean(tag.trim())).map((tag) => tag.trim())
      : [],
  };
  const subtitle = optionalText(raw.subtitle);
  const author = optionalText(raw.author);
  const notes = optionalText(raw.notes);
  if (difficulty !== undefined) song.difficulty = difficulty;
  if (subtitle !== undefined) song.subtitle = subtitle;
  if (author !== undefined) song.author = author;
  if (notes !== undefined) song.notes = notes;
  return song;
}

/** 校验后端返回的目录。单条异常数据会被忽略，不影响其他曲目。 */
export function parseBuguCatalog(payload: unknown): BuguCatalog {
  if (!isRecord(payload) || !Array.isArray(payload.songs)) {
    throw new BuguLibraryError('invalidCatalog', '曲库返回的数据格式不正确');
  }
  const songs = payload.songs.map(parseSong).filter((song): song is BuguSong => song !== null);
  if (songs.length === 0) {
    throw new BuguLibraryError('emptyCatalog', '曲库没有可用的曲目');
  }
  return {
    songs,
    generatedAt: optionalText(payload.generated_at) ?? null,
  };
}

/** 经桌面后端（或浏览器同源 API）读取公开曲库。 */
export async function loadBuguCatalog(): Promise<BuguCatalog> {
  let payload: unknown;
  try {
    payload = isTauri()
      ? await invoke<unknown>('get_bugu_tunes_songs')
      : await apiGet<unknown>('/music/bugu-tunes/songs');
  } catch (error) {
    throw new BuguLibraryError('requestFailed', error instanceof Error ? error.message : String(error));
  }
  return parseBuguCatalog(payload);
}

export interface BuguSheet {
  notes: NoteEvent[];
  totalBeats: number;
  durationSeconds: number;
}

/** 把简谱 key 或数字唱名解析为 MIDI 音高；不是音符时返回 null。 */
export function buguKeyToMidi(token: string): number | null {
  const upper = token.toUpperCase();
  const key = DEGREE_TO_KEY[upper] ?? upper;
  return KEY_TO_MIDI[key] ?? null;
}

/**
 * 解析布谷小调顺序谱。
 *
 * 空格分隔的每个普通符号占一拍；`|` 只分小节，不占拍。
 * `[S--L]` 表示把一拍等分成四个时间片；括号内可以混用音符、延音 `-` 和休止 `0`。
 * `-` 只延长前一个仍在响的音符，因此可以跨小节；休止之后没有可延长的音符。
 * 顺序谱没有同时发声：多字符一律按时间顺序展开，不会当成和弦。
 */
export function parseBuguSheet(sheet: string, bpm: number): BuguSheet {
  if (!Number.isFinite(bpm) || bpm <= 0 || bpm > 400) {
    throw new BuguSheetError('invalid', '曲目速度无效');
  }
  if (sheet.length > MAX_SHEET_LENGTH) {
    throw new BuguSheetError('tooLong', '曲谱过长');
  }
  const tokens = sheet.replace(/\|/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) throw new BuguSheetError('empty', '曲谱为空');

  interface Draft { midi: number; startBeat: number; durationBeats: number }
  const drafts: Draft[] = [];
  let beat = 0;
  let heldIndex = -1;

  for (const token of tokens) {
    let symbols: string[];
    if (token.startsWith('[') || token.endsWith(']')) {
      if (!token.startsWith('[') || !token.endsWith(']') || token.length < 3) {
        throw new BuguSheetError('invalid', '方括号没有成对闭合');
      }
      symbols = Array.from(token.slice(1, -1));
    } else {
      symbols = Array.from(token);
    }
    const step = 1 / symbols.length;
    for (const symbol of symbols) {
      if (symbol === '0') {
        heldIndex = -1;
      } else if (symbol === '-' || symbol === '—') {
        if (heldIndex >= 0) drafts[heldIndex].durationBeats += step;
      } else {
        const midi = buguKeyToMidi(symbol);
        if (midi === null) {
          throw new BuguSheetError('invalid', `无法识别的记谱字符：${symbol}`);
        }
        drafts.push({ midi, startBeat: beat, durationBeats: step });
        heldIndex = drafts.length - 1;
        if (drafts.length > MAX_NOTES) throw new BuguSheetError('tooLong', '曲目音符过多');
      }
      beat += step;
    }
  }
  if (drafts.length === 0) throw new BuguSheetError('empty', '曲谱中没有音符');

  const secondsPerBeat = 60 / bpm;
  const notes: NoteEvent[] = drafts.map(({ midi, startBeat, durationBeats }) => ({
    start: startBeat * secondsPerBeat,
    end: (startBeat + durationBeats) * secondsPerBeat,
    midi,
    frequency: 440 * 2 ** ((midi - 69) / 12),
    confidence: 1,
  }));
  return { notes, totalBeats: beat, durationSeconds: beat * secondsPerBeat };
}
