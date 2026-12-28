import {
  MUSIC_TILES,
  type NoteEvent,
  type TileCombo,
  type TileCounts,
  type TileHit,
  type TileId,
  type TilePlan,
  type TileStep,
} from './types';

const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'] as const;
/** Manual Do choices offered by the workbench, from C3 through C6. */
export const ANCHOR_OPTIONS: readonly number[] = Array.from({ length: 37 }, (_, index) => 48 + index);
const FOLD_PENALTY = 0.45;
const MISSING_TONIC_PENALTY = 0.25;
/** Notes whose detected onsets are at most this far apart are one two-tile step. */
const ONSET_TOLERANCE_SECONDS = 0.09;
const TILE_INDEX: Record<TileId, number> = Object.fromEntries(
  MUSIC_TILES.map((tile) => [tile.id, tile.index]),
) as Record<TileId, number>;

interface CandidateMatch {
  tileId: TileId;
  targetMidi: number;
  pitchShift: number;
  deviation: number;
  folded: boolean;
  cost: number;
}

export function midiNoteName(midi: number): string {
  const rounded = Math.round(midi);
  return `${NOTE_NAMES[((rounded % 12) + 12) % 12]}${Math.floor(rounded / 12) - 1}`;
}

export function pitchClassName(pitchClass: number): string {
  return NOTE_NAMES[((pitchClass % 12) + 12) % 12];
}

export function midiFrequency(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

interface Match extends CandidateMatch {
  octaveShift: number;
}

/**
 * Choose the tile (across octave shifts) that minimises pitch distance first,
 * with a fixed extra cost for folding outside the base Do..high-Do octave.
 */
function bestTileForMidi(midi: number, anchorMidi: number): Match {
  let best: Match | null = null;
  let bestTileIndex = Infinity;
  for (const tile of MUSIC_TILES) {
    // The physical tile bank is one octave: anchor .. anchor + 12 (high Do).
    // If a melody note lies outside it, match the same tile one or more octaves
    // away, but report the pitch the in-bank tile will actually play.
    const targetMidi = anchorMidi + tile.offset;
    const octaveShift = Math.round((midi - targetMidi) / 12);
    const deviation = Math.abs(midi - (targetMidi + 12 * octaveShift));
    const folded = octaveShift !== 0;
    const cost = deviation + (folded ? FOLD_PENALTY : 0);
    if (
      !best ||
      cost < best.cost - 1e-9 ||
      (Math.abs(cost - best.cost) <= 1e-9 && tile.index < bestTileIndex)
    ) {
      best = {
        tileId: tile.id,
        targetMidi,
        pitchShift: targetMidi - midi,
        deviation,
        folded,
        cost,
        octaveShift,
      };
      bestTileIndex = tile.index;
    }
  }
  return best!;
}

export interface TilePlanOptions {
  /** Force the tonic pitch class (0 = C, 1 = C♯, ...). Omit to auto-pick. */
  tonicPitchClass?: number | null;
  /** Optional manual anchor MIDI note; wins over tonicPitchClass. */
  anchorMidi?: number | null;
}

interface KeptGroup {
  notes: NoteEvent[];
}

function noteOrder(left: NoteEvent, right: NoteEvent): number {
  return left.start - right.start || left.midi - right.midi || left.end - right.end;
}

/**
 * Gather detected notes into time steps. Up to two notes sounding at nearly the
 * same instant form one two-tile step; extras are dropped by confidence.
 */
function groupOnsets(sortedNotes: NoteEvent[]): { groups: KeptGroup[]; droppedCount: number } {
  const rawGroups: NoteEvent[][] = [];
  for (const note of sortedNotes) {
    const current = rawGroups[rawGroups.length - 1];
    // Adjacent short notes are not a chord. Require actual overlap
    // and keep distinct attacks on the same key.
    if (!current || note.start - current[0].start > ONSET_TOLERANCE_SECONDS ||
        note.start >= current[0].end - 0.012 ||
        (note.midi === current[0].midi && note.start - current[0].start > 0.015)) {
      rawGroups.push([note]);
    } else {
      current.push(note);
    }
  }
  let droppedCount = 0;
  const groups = rawGroups.map((group) => {
    let kept = group;
    if (group.length > 2) {
      droppedCount += group.length - 2;
      kept = [...group].sort((left, right) => right.confidence - left.confidence || noteOrder(left, right)).slice(0, 2);
    }
    kept = [...kept].sort(noteOrder);
    return { notes: kept };
  });
  return { groups, droppedCount };
}

/**
 * Turn detected notes into a Do-Re-Mi-Fa-Sol-La-Ti-high-Do tile plan.
 * Notes with nearly identical onsets become one step with two tiles. Every
 * possible tonic around the melody is evaluated and the one with the fewest
 * snapped / octave-folded notes wins.
 */
export function buildTilePlan(notes: NoteEvent[], options: TilePlanOptions = {}): TilePlan | null {
  if (notes.length === 0) return null;
  const sortedNotes = [...notes].sort(noteOrder);
  const { groups: keptGroups, droppedCount } = groupOnsets(sortedNotes);
  const keptNotes = keptGroups.flatMap((group) => group.notes);
  if (keptNotes.length === 0) return null;

  const midis = keptNotes.map((note) => note.midi);
  const minMidi = Math.max(0, Math.floor(midis.reduce((a,b) => Math.min(a,b))));
  const maxMidi = Math.min(127, Math.ceil(midis.reduce((a,b) => Math.max(a,b))));
  const sortedMidis = [...midis].sort((a, b) => a - b);
  const middle = Math.floor(sortedMidis.length / 2);
  const medianMidi =
    sortedMidis.length % 2 === 0 ? (sortedMidis[middle - 1] + sortedMidis[middle]) / 2 : sortedMidis[middle];

  let candidates: number[] = [];
  if (typeof options.anchorMidi === 'number' && Number.isFinite(options.anchorMidi)) {
    candidates = [Math.round(options.anchorMidi)];
  } else {
    const forcedClass =
      typeof options.tonicPitchClass === 'number' && Number.isFinite(options.tonicPitchClass)
        ? ((Math.round(options.tonicPitchClass) % 12) + 12) % 12
        : null;
    for (let anchor = minMidi - 12; anchor <= maxMidi + 12; anchor++) {
      if (forcedClass === null || ((anchor % 12) + 12) % 12 === forcedClass) candidates.push(anchor);
    }
  }
  if (candidates.length === 0) return null;

  let bestAnchor = candidates[0];
  let bestMatches: Match[][] = [];
  let bestCost = Infinity;
  let bestCenterDistance = Infinity;
  const presentPitchClasses = new Set(keptNotes.map((note) => ((note.midi % 12) + 12) % 12));
  for (const anchor of candidates) {
    const matchesByGroup: Match[][] = [];
    let cost = 0;
    for (const group of keptGroups) {
      const matches = group.notes.map((note) => bestTileForMidi(note.midi, anchor));
      matchesByGroup.push(matches);
      // Let stable sustained notes influence tuning more than a short,
      // low-confidence transient. Never alter an explicit Do selection.
      for (let j = 0; j < matches.length; j++) {
        const n = group.notes[j];
        const span = Math.max(0, n.end - n.start);
        const importance = (0.65 + 0.35 * n.confidence) * Math.min(1.5, Math.sqrt(span / 0.2));
        cost += matches[j].cost * importance;
      }
    }
    // A melody fragment can fit several relative major scales at equal cost
    // (e.g. C-D-E also being the top of an F scale). Prefer the reading whose
    // tonic is actually sounding in the melody.
    const tonicPresent = presentPitchClasses.has(((anchor % 12) + 12) % 12);
    if (!tonicPresent) cost += MISSING_TONIC_PENALTY;
    // Rounding guard for floating-point noise in equal-cost anchors.
    const roundedCost = Math.round(cost * 1e6) / 1e6;
    const centerDistance = Math.abs(anchor + 6 - medianMidi);
    if (
      roundedCost < bestCost - 1e-9 ||
      (Math.abs(roundedCost - bestCost) <= 1e-9 && centerDistance < bestCenterDistance)
    ) {
      bestAnchor = anchor;
      bestMatches = matchesByGroup;
      bestCost = roundedCost;
      bestCenterDistance = centerDistance;
    }
  }

  const counts: TileCounts = { do: 0, re: 0, mi: 0, fa: 0, sol: 0, la: 0, ti: 0, doHigh: 0 };
  const comboCounts = new Map<string, TileCombo>();
  const steps: TileStep[] = [];
  let foldedCount = 0;
  let snappedCount = 0;
  let collapsedCount = 0;

  keptGroups.forEach((group, groupIndex) => {
    const matches = bestMatches[groupIndex];
    // One physical tile can only be pressed once per step, so notes that map to
    // the same tile collapse into one hit; keep the more confident detection.
    const byTile = new Map<TileId, { match: Match; note: NoteEvent }>();
    let stepCollapsed = 0;
    group.notes.forEach((note, noteIndex) => {
      const match = matches[noteIndex];
      const existing = byTile.get(match.tileId);
      if (!existing) {
        byTile.set(match.tileId, { match, note });
        return;
      }
      stepCollapsed++;
      if (note.confidence > existing.note.confidence) byTile.set(match.tileId, { match, note });
    });

    const entries = Array.from(byTile.values()).sort((left, right) => TILE_INDEX[left.match.tileId] - TILE_INDEX[right.match.tileId]);
    const tiles: TileHit[] = entries.map(({ match, note }) => ({
      tileId: match.tileId,
      sourceMidi: note.midi,
      start: note.start,
      end: note.end,
      targetMidi: match.targetMidi,
      pitchShift: match.pitchShift,
      folded: match.folded,
      deviation: match.deviation,
      confidence: note.confidence,
    }));
    for (const tile of tiles) {
      counts[tile.tileId]++;
      if (tile.folded) foldedCount++;
      if (tile.deviation > 0.01) snappedCount++;
    }
    collapsedCount += stepCollapsed;

    if (tiles.length === 2) {
      const tileIds: [TileId, TileId] = [tiles[0].tileId, tiles[1].tileId];
      const key = tileIds.join('+');
      const existingCombo = comboCounts.get(key);
      if (existingCombo) existingCombo.count++;
      else comboCounts.set(key, { key, tileIds, count: 1 });
    }

    steps.push({
      index: steps.length,
      start: Math.min(...group.notes.map((note) => note.start)),
      end: Math.max(...group.notes.map((note) => note.end)),
      tiles,
      folded: tiles.some((tile) => tile.folded),
      collapsedCount: stepCollapsed,
    });
  });

  const combos = Array.from(comboCounts.values()).sort(
    (left, right) =>
      right.count - left.count ||
      TILE_INDEX[left.tileIds[0]] - TILE_INDEX[right.tileIds[0]] ||
      TILE_INDEX[left.tileIds[1]] - TILE_INDEX[right.tileIds[1]],
  );
  const totalNotes = steps.reduce((sum, step) => sum + step.tiles.length, 0);
  const tonicPresent = presentPitchClasses.has(((bestAnchor % 12) + 12) % 12);

  return {
    anchorMidi: bestAnchor,
    tonicPitchClass: ((bestAnchor % 12) + 12) % 12,
    anchorName: midiNoteName(bestAnchor),
    steps,
    counts,
    combos,
    totalSteps: steps.length,
    totalNotes,
    foldedCount,
    snappedCount,
    collapsedCount,
    droppedCount,
    cost: bestCost - (tonicPresent ? 0 : MISSING_TONIC_PENALTY),
  };
}
