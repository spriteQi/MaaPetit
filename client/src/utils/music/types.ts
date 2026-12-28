/** Solfège tile ids in ascending pitch order. */
export type TileId = 'do' | 're' | 'mi' | 'fa' | 'sol' | 'la' | 'ti' | 'doHigh';

/** How an audio clip should be turned into a tile sequence. */
export type MusicAnalysisMode = 'melody' | 'rhythm';

/** One detected attack in rhythm mode. Pitch is deliberately ignored. */
export interface RhythmHit {
  /** Seconds from the beginning of the analysed (trimmed) audio. */
  start: number;
  /** Relative onset strength, 0..1. */
  confidence: number;
  /** True for the stronger attacks in the clip. */
  accent: boolean;
}

export interface RhythmAnalysis {
  /** Detected attacks in ascending time order. */
  hits: RhythmHit[];
  /** Estimated pulse, or null when there are too few hits to tell. */
  bpm: number | null;
}

export interface NoteEvent {
  /** Seconds from the beginning of the analysed (trimmed) audio. */
  start: number;
  /** Seconds from the beginning of the analysed (trimmed) audio. */
  end: number;
  /** Rounded MIDI note number (69 = A4). */
  midi: number;
  /** Equal-temperament frequency of the rounded MIDI note. */
  frequency: number;
  /** Average harmonic-salience confidence, 0..1. */
  confidence: number;
}

export interface TileDefinition {
  id: TileId;
  /** Ascending index in the tile bank. */
  index: number;
  /** Semitones above the tonic ("Do"). */
  offset: number;
  /** Fixed solfège label (the game's tile names are not localized). */
  label: string;
  high: boolean;
}

export const MUSIC_TILES: readonly TileDefinition[] = [
  { id: 'do', index: 0, offset: 0, label: 'Do', high: false },
  { id: 're', index: 1, offset: 2, label: 'Re', high: false },
  { id: 'mi', index: 2, offset: 4, label: 'Mi', high: false },
  { id: 'fa', index: 3, offset: 5, label: 'Fa', high: false },
  { id: 'sol', index: 4, offset: 7, label: 'Sol', high: false },
  { id: 'la', index: 5, offset: 9, label: 'La', high: false },
  { id: 'ti', index: 6, offset: 11, label: 'Ti', high: false },
  { id: 'doHigh', index: 7, offset: 12, label: 'Do', high: true },
] as const;

export type TileCounts = Record<TileId, number>;

/** One physical tile to press for a note in a step. */
export interface TileHit {
  tileId: TileId;
  /** Detected source pitch assigned to this tile. */
  sourceMidi: number;
  /** Each voice keeps its own timing even if onsets are grouped for tiles. */
  start?: number;
  end?: number;
  /** Pitch of the mapped tile in the chosen octave. */
  targetMidi: number;
  /** Signed semitone shift from source pitch to the tile's pitch. */
  pitchShift: number;
  /** True when the tile sits outside the base one-octave bank (an octave fold). */
  folded: boolean;
  /** Semitone distance between the source pitch and the mapped tile. */
  deviation: number;
  confidence: number;
}

/**
 * One time step. `tiles` contains one tile for a single note or two distinct
 * tiles for notes that should be stepped on simultaneously, in pitch order.
 */
export interface TileStep {
  /** Position in the sequence, starting at 0. */
  index: number;
  /** Timing relative to the trimmed audio. */
  start: number;
  end: number;
  tiles: TileHit[];
  /** True when any tile in this step needs an octave fold. */
  folded: boolean;
  /** Notes dropped because this step already mapped two notes to the same tile. */
  collapsedCount: number;
}

/** Aggregated count for a two-tile simultaneous step. */
export interface TileCombo {
  /** Stable key such as `do+mi`, using ascending tile order. */
  key: string;
  /** The two distinct tiles, in ascending pitch order. */
  tileIds: [TileId, TileId];
  count: number;
}

export interface TilePlan {
  /** MIDI number of the chosen "Do" (tonic) in the lower register. */
  anchorMidi: number;
  tonicPitchClass: number;
  anchorName: string;
  steps: TileStep[];
  counts: TileCounts;
  /** Two-tile combinations that occur, most frequent first. */
  combos: TileCombo[];
  /** Number of time steps (simultaneous notes share one step). */
  totalSteps: number;
  /** Total tile presses (each tile in a two-tile step counts once). */
  totalNotes: number;
  /** Tile hits that need an octave fold. */
  foldedCount: number;
  /** Tile hits snapped away from exact equal-temperament pitch. */
  snappedCount: number;
  /** Detected notes merged because they landed on the same physical tile. */
  collapsedCount: number;
  /** Extra notes discarded when more than two notes shared one onset. */
  droppedCount: number;
  cost: number;
}

export interface MelodyAnalyzeRequest {
  type: 'analyze';
  id: number;
  samples: Float32Array;
  sampleRate: number;
  /** Omitted by older callers, which always mean melody analysis. */
  mode?: MusicAnalysisMode;
}

export interface MelodyAnalyzeDone {
  type: 'done';
  id: number;
  notes: NoteEvent[];
  mode?: MusicAnalysisMode;
  /** Present when mode is rhythm; notes is then an empty array. */
  rhythm?: RhythmAnalysis;
  /**
   * Pitch class of the major-scale tonic fitted by reference-style lead
   * tracking. Absent for MIDI, rhythm analyses and uncertain audio.
   */
  estimatedTonicPitchClass?: number;
}

export interface MelodyAnalyzeFailed {
  type: 'error';
  id: number;
  message: string;
}

export type MelodyAnalyzeResponse = MelodyAnalyzeDone | MelodyAnalyzeFailed;
