import type { BuguSheet, BuguSong } from '@/utils/music/buguLibrary';
import type { MidiImport } from '@/utils/music/midiImport';
import { midiNoteName } from '@/utils/music/tileMapping';
import {
  MUSIC_TILES,
  type TileDefinition,
  type TileId,
  type TileStep,
} from '@/utils/music/types';

export type ClipOrigin = 'file' | 'mic' | 'system';
export type CaptureMode = 'mic' | 'system';
export type KeySelection = 'auto' | number;
export type CopyState = 'idle' | 'copied' | 'failed';

export interface Clip {
  name: string;
  buffer: AudioBuffer;
  origin: ClipOrigin;
}

export interface MidiImportInfo extends MidiImport {
  name: string;
  selected: number;
}

export interface BuguImportInfo {
  song: BuguSong;
  sheet: BuguSheet;
}

export const MIN_TRIM_SECONDS = 0.2;
export const MAX_RECORDING_SECONDS = 300;
export const MAX_FILE_BYTES = 250 * 1024 * 1024;
export const MAX_MIDI_BYTES = 10 * 1024 * 1024;
export const WAVE_HEIGHT = 132;
export const WAVE_BUCKETS = 520;
export const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5] as const;
export const BUGU_DEFAULT_ANCHOR_MIDI = 60; // C4

export const TILE_BY_ID = Object.fromEntries(MUSIC_TILES.map((tile) => [tile.id, tile])) as Record<
  TileId,
  TileDefinition
>;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function formatSeconds(value: number, withTenths = true): string {
  const safe = Math.max(0, Number.isFinite(value) ? value : 0);
  const minutes = Math.floor(safe / 60);
  const seconds = safe - minutes * 60;
  return withTenths
    ? `${minutes}:${seconds.toFixed(1).padStart(4, '0')}`
    : `${minutes}:${String(Math.floor(seconds)).padStart(2, '0')}`;
}

export function formatRate(rate: number): string {
  return rate >= 1000 ? `${(rate / 1000).toFixed(rate % 1000 === 0 ? 0 : 1)} kHz` : `${rate} Hz`;
}

export function tileText(tile: TileDefinition): string {
  return tile.high ? `${tile.label}↑` : tile.label;
}

export function stepTooltip(
  t: (key: string, options?: Record<string, unknown>) => string,
  step: TileStep,
): string {
  return t('music.stepTooltip', {
    index: step.index + 1,
    from: step.tiles.map((hit) => midiNoteName(hit.sourceMidi)).join(' + '),
    tile: step.tiles.map((hit) => tileText(TILE_BY_ID[hit.tileId])).join(' + '),
    to: step.tiles.map((hit) => midiNoteName(hit.targetMidi)).join(' + '),
  });
}

/** Mix down to mono; all downstream pitch detection works on this one signal. */
export function downmixToMono(buffer: AudioBuffer): Float32Array {
  const length = buffer.length;
  const channelCount = buffer.numberOfChannels;
  const mono = new Float32Array(length);
  if (channelCount === 0) return mono;
  const first = buffer.getChannelData(0);
  mono.set(first);
  for (let channel = 1; channel < channelCount; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < length; i++) mono[i] += data[i];
  }
  if (channelCount > 1) {
    const scale = 1 / channelCount;
    for (let i = 0; i < length; i++) mono[i] *= scale;
  }
  return mono;
}

/** Decimate to a fixed number of max-amplitude buckets for a compact waveform. */
export function computePeaks(samples: Float32Array, bucketCount: number): Float32Array {
  const peaks = new Float32Array(bucketCount);
  if (samples.length === 0) return peaks;
  for (let bucket = 0; bucket < bucketCount; bucket++) {
    const start = Math.floor((bucket * samples.length) / bucketCount);
    const end = Math.max(start + 1, Math.floor(((bucket + 1) * samples.length) / bucketCount));
    let peak = 0;
    for (let i = start; i < end && i < samples.length; i++) {
      const value = Math.abs(samples[i]);
      if (value > peak) peak = value;
    }
    peaks[bucket] = peak;
  }
  return peaks;
}

export function readableError(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  return 'unknown';
}
