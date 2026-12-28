import type { NoteEvent } from './types';

export type MidiImportErrorCode = 'invalid' | 'unsupported' | 'noNotes';

/** A user-correctable problem while importing a Standard MIDI File. */
export class MidiImportError extends Error {
  readonly code: MidiImportErrorCode;

  constructor(code: MidiImportErrorCode, message: string) {
    super(message);
    this.name = 'MidiImportError';
    this.code = code;
  }
}

export interface MidiPart {
  track: number;
  channel: number;
  name: string;
  program: number;
  notes: NoteEvent[];
}

export interface MidiImport {
  parts: MidiPart[];
  lead: number;
  /** Absolute note times in seconds, independent of the audio pipeline. */
  notes: NoteEvent[];
  durationSeconds: number;
  trackCount: number;
  /** Initial tempo of the first tempo segment, in BPM. */
  tempoBpm: number;
}

interface RawMidiNote {
  part: MidiPart;
  startTick: number;
  endTick: number;
  midi: number;
  velocity: number;
}

interface TempoEvent {
  tick: number;
  microsecondsPerQuarter: number;
}

const DEFAULT_TEMPO_US = 500_000;
/** Hard cap on parsed MIDI notes to prevent malformed/crafted files from freezing the UI thread. */
export const MAX_MIDI_NOTES = 50_000;
const NO_NOTE_TEXT = 'MIDI 文件里没有可用的音符。';
const UNSUPPORTED_TEXT = '暂不支持这个 MIDI 文件（仅支持格式 0/1 的 PPQ 节拍文件）。';
const INVALID_TEXT = '无法读取 MIDI 文件，可能文件已损坏或不是标准 MIDI。';

class MidiReader {
  private readonly view: DataView;
  offset = 0;

  constructor(private readonly buffer: ArrayBuffer) {
    this.view = new DataView(buffer);
  }

  get remaining(): number {
    return this.buffer.byteLength - this.offset;
  }

  private need(count: number): void {
    if (count < 0 || this.offset + count > this.buffer.byteLength) {
      throw new MidiImportError('invalid', INVALID_TEXT);
    }
  }

  readUint8(): number {
    this.need(1);
    return this.view.getUint8(this.offset++);
  }

  readUint16(): number {
    this.need(2);
    const value = this.view.getUint16(this.offset);
    this.offset += 2;
    return value;
  }

  readUint32(): number {
    this.need(4);
    const value = this.view.getUint32(this.offset);
    this.offset += 4;
    return value;
  }

  readTag(): string {
    this.need(4);
    let tag = '';
    for (let index = 0; index < 4; index++) tag += String.fromCharCode(this.view.getUint8(this.offset + index));
    this.offset += 4;
    return tag;
  }

  skip(count: number): void {
    this.need(count);
    this.offset += count;
  }

  readVarLen(): number {
    let value = 0;
    for (let index = 0; index < 4; index++) {
      const byte = this.readUint8();
      value = (value << 7) | (byte & 0x7f);
      if ((byte & 0x80) === 0) return value;
    }
    throw new MidiImportError('invalid', INVALID_TEXT);
  }
}

function buildSegments(ppq: number, tempoEvents: TempoEvent[]) {
  const sorted = [...tempoEvents].sort((left, right) => left.tick - right.tick);
  const segments: Array<{ tick: number; us: number; seconds: number }> = [
    { tick: 0, us: DEFAULT_TEMPO_US, seconds: 0 },
  ];
  for (const event of sorted) {
    if (event.tick < 0 || event.microsecondsPerQuarter <= 0) continue;
    const last = segments[segments.length - 1];
    if (event.tick === last.tick) {
      last.us = event.microsecondsPerQuarter;
      continue;
    }
    if (event.tick < last.tick) continue;
    segments.push({ tick: event.tick, us: event.microsecondsPerQuarter, seconds: 0 });
  }
  for (let index = 1; index < segments.length; index++) {
    const previous = segments[index - 1];
    const current = segments[index];
    current.seconds =
      previous.seconds + ((current.tick - previous.tick) / ppq) * (previous.us / 1_000_000);
  }
  const tickToSeconds = (tick: number): number => {
    let low = 0;
    let high = segments.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (segments[middle].tick <= tick) low = middle;
      else high = middle - 1;
    }
    const segment = segments[low];
    return segment.seconds + ((tick - segment.tick) / ppq) * (segment.us / 1_000_000);
  };
  return { segments, tickToSeconds };
}

/**
 * Parse a Standard MIDI File into absolute-time note events. Both formats 0 and
 * 1 are supported; tempo changes and running status are handled. Pitch-bend,
 * lyrics, controllers and channel 10 percussion remain plain note events here —
 * the tile mapper and instrument profiles decide what to play.
 */
export function parseMidiFile(input: ArrayBuffer): MidiImport {
  const reader = new MidiReader(input);
  const parts = new Map<number, MidiPart>();
  try {
    if (input.byteLength < 14 || reader.readTag() !== 'MThd') {
      throw new MidiImportError('invalid', INVALID_TEXT);
    }
    const headerLength = reader.readUint32();
    if (headerLength < 6) throw new MidiImportError('invalid', INVALID_TEXT);
    const headerEnd = reader.offset + headerLength;
    if (headerEnd > input.byteLength) throw new MidiImportError('invalid', INVALID_TEXT);
    const format = reader.readUint16();
    const trackCount = reader.readUint16();
    const division = reader.readUint16();
    reader.offset = headerEnd;
    if (format !== 0 && format !== 1) throw new MidiImportError('unsupported', UNSUPPORTED_TEXT);
    if ((division & 0x8000) !== 0 || division === 0) {
      throw new MidiImportError('unsupported', UNSUPPORTED_TEXT);
    }
    if (trackCount === 0 || (format === 0 && trackCount !== 1)) throw new MidiImportError('invalid', INVALID_TEXT);

    const notes: RawMidiNote[] = [];
    const pushNote = (note: RawMidiNote) => {
      if (notes.length >= MAX_MIDI_NOTES) {
        throw new MidiImportError('unsupported', UNSUPPORTED_TEXT);
      }
      notes.push(note);
    };
    const tempoEvents: TempoEvent[] = [];
    let parsedTracks = 0;
    while (parsedTracks < trackCount && reader.remaining >= 8) {
      const tag = reader.readTag();
      const length = reader.readUint32();
      if (reader.offset + length > input.byteLength) throw new MidiImportError('invalid', INVALID_TEXT);
      const end = reader.offset + length;
      if (tag !== 'MTrk') {
        // Unknown RIFF-style chunks are safe to skip.
        reader.offset = end;
        continue;
      }
      parsedTracks++;
      let tick = 0;
      let runningStatus = 0;
      let lastTick = 0;
      const active = new Map<number, Array<{ tick: number; velocity: number }>>();
      let name = '';
      const programs = new Uint8Array(16);
      const partFor = (channel: number) => {
        const key = parsedTracks * 16 + channel;
        let part = parts.get(key);
        if (!part) {
          part = { track: parsedTracks, channel: channel + 1, name, program: programs[channel], notes: [] };
          parts.set(key, part);
        }
        return part;
      };
      while (reader.offset < end) {
        // Some exporters omit the zero delta on an otherwise complete
        // end marker. Recognise only those final three bytes, inside MTrk.
        if (end - reader.offset === 3) {
          const tail = new Uint8Array(input, reader.offset, 3);
          if (tail[0] === 0xff && tail[1] === 0x2f && tail[2] === 0) break;
        }
        tick += reader.readVarLen();
        if (reader.offset >= end) throw new MidiImportError('invalid', INVALID_TEXT);
        lastTick = tick;
        let status = reader.readUint8();
        if (status < 0x80) {
          if (runningStatus === 0) throw new MidiImportError('invalid', INVALID_TEXT);
          status = runningStatus;
          reader.offset--;
        } else if (status < 0xf0) {
          runningStatus = status;
        }
        if (status === 0xff) {
          const metaType = reader.readUint8();
          const metaLength = reader.readVarLen();
          if (reader.offset + metaLength > end) throw new MidiImportError('invalid', INVALID_TEXT);
          const metaStart = reader.offset;
          if (metaType === 3 && metaLength <= 512) {
            name = new TextDecoder().decode(new Uint8Array(input, metaStart, metaLength))
              .replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 64);
          } else if (metaType === 0x51 && metaLength === 3) {
            const microsecondsPerQuarter =
              (reader.readUint8() << 16) | (reader.readUint8() << 8) | reader.readUint8();
            tempoEvents.push({ tick, microsecondsPerQuarter });
          } else {
            reader.offset += metaLength;
          }
          if (reader.offset !== metaStart + metaLength) reader.offset = metaStart + metaLength;
          runningStatus = 0;
          if (metaType === 0x2f) {
            break;
          }
          continue;
        }
        if (status === 0xf0 || status === 0xf7) {
          const length = reader.readVarLen();
          if (reader.offset + length > end) throw new MidiImportError('invalid', INVALID_TEXT);
          reader.skip(length);
          runningStatus = 0;
          continue;
        }
        if (status > 0xf0) throw new MidiImportError('invalid', INVALID_TEXT);
        const kind = status & 0xf0;
        const channel = status & 0x0f;
        const data1 = reader.readUint8();
        const data2 = kind === 0xc0 || kind === 0xd0 ? 0 : reader.readUint8();
        if (reader.offset > end || data1 >= 128 || data2 >= 128) throw new MidiImportError('invalid', INVALID_TEXT);
        if (kind === 0xc0) programs[channel] = data1;
        const key = channel * 128 + data1;
        if (kind === 0x90 && data2 > 0) {
          const stack = active.get(key) ?? [];
          stack.push({ tick, velocity: data2 });
          active.set(key, stack);
        } else if (kind === 0x80 || (kind === 0x90 && data2 === 0)) {
          // FIFO: MIDI allows the same pitch to be re-struck before its first
          // note-off. The first note-off closes the earlier note.
          const stack = active.get(key);
          const started = stack?.shift();
          if (started) pushNote({ part: partFor(channel), startTick: started.tick, endTick: tick, midi: data1, velocity: started.velocity });
          if (stack && stack.length === 0) active.delete(key);
        }
      }
      // Some exporters omit the final note-offs. Close held notes at the end of the track.
      const trackEndTick = Math.max(lastTick, tick);
      for (const [key, stack] of active) {
        const midi = key % 128;
        for (const started of stack) {
          if (trackEndTick > started.tick) {
            pushNote({ part: partFor(Math.floor(key / 128)), startTick: started.tick, endTick: trackEndTick, midi, velocity: started.velocity });
          }
        }
      }
      reader.offset = end;
    }
    if (parsedTracks !== trackCount) throw new MidiImportError('invalid', INVALID_TEXT);
    if (notes.length === 0) throw new MidiImportError('noNotes', NO_NOTE_TEXT);

    const { segments, tickToSeconds } = buildSegments(division, tempoEvents);
    const mapped: NoteEvent[] = notes
      .map((note) => {
        const start = tickToSeconds(note.startTick);
        const end = Math.max(start + 0.001, tickToSeconds(note.endTick));
        const event = {
          start,
          end,
          midi: note.midi,
          frequency: 440 * 2 ** ((note.midi - 69) / 12),
          confidence: Math.min(1, Math.max(0.25, note.velocity / 127)),
        };
        note.part.notes.push(event);
        return event;
      })
      .sort((left, right) => left.start - right.start || left.midi - right.midi || left.end - right.end);
    if (mapped.length === 0) throw new MidiImportError('noNotes', NO_NOTE_TEXT);
    const voices = [...parts.values()];
    for (const v of voices) v.notes.sort((a,b) => a.start - b.start || a.midi - b.midi);
    return {
      parts: voices,
      lead: recommendPart(voices),
      notes: mapped,
      durationSeconds: mapped.reduce((duration, note) => Math.max(duration, note.end), 0),
      trackCount: parsedTracks,
      tempoBpm: Math.round(60_000_000 / segments[0].us),
    };
  } catch (error) {
    if (error instanceof MidiImportError) throw error;
    throw new MidiImportError('invalid', INVALID_TEXT);
  }
}

// Track/channel separation also works for single-track SMF0. A melody tends
// to span the phrase, with distinct attacks and few simultaneous voices.
function recommendPart(parts: MidiPart[]): number {
  let best = -Infinity, index = 0;
  parts.forEach(({ name, notes, channel, program }, i) => {
    if (channel === 10) return;
    let end = 0, overlap = 0, coverage = 0, pitch = 0;
    const pitches = new Set<number>();
    for (const n of notes) {
      if (n.start < end - 0.035) overlap++;
      coverage += Math.max(0, n.end - Math.max(n.start, end));
      end = Math.max(end, n.end);
      pitch += n.midi;
      pitches.add(n.midi);
    }
    const register = pitch / notes.length;
    const score = 2.5 * (1 - overlap / notes.length) + 0.55 * Math.log1p(coverage)
      + Math.min(1, pitches.size / 10) - Math.max(0, 58 - register) / 7
      - Math.max(0, register - 84) / 10 + (program >= 72 && program <= 79 ? 0.6 : 0)
      + (/主旋律|人声|旋律声部|melody|vocal|lead/i.test(name) ? 1.6 : 0);
    if (score > best) { best = score; index = i; }
  });
  return index;
}
