import { describe, it, expect } from 'vitest';
import { buildTilePlan, midiFrequency } from '../src/utils/music/tileMapping';
import { detectMelodyNotes } from '../src/utils/music/dsp';
import { buildInstrumentPlayback, closestRecorderKey } from '../src/utils/music/instrumentPlayback';
import { PREVIEW_RATE, recorderBank, renderInstrument, REFERENCE_PITCHES } from '../src/utils/music/instrumentSound';
import { MAX_MIDI_NOTES, MidiImportError, parseMidiFile } from '../src/utils/music/midiImport';

function note(midi: number, start: number, end: number, confidence = 1) {
  return { midi, start, end, confidence, frequency: midiFrequency(midi) };
}

function midi(tracks: number[][], declared = tracks.length) {
  return Uint8Array.from([77,84,104,100,0,0,0,6,0,1,0,declared,0,100,
    ...tracks.flatMap(track => [77,84,114,107,0,0,0,track.length,...track])]).buffer;
}
const melody = [0,192,74,0,144,72,100,100,128,72,0,0,255,47,0];
const drum = [0,153,36,127,100,137,36,0,0,255,47,0];

describe('MIDI parts and note duration', () => {
  it('isolates a melody from the drum channel and preserves program and track', () => {
    const p = parseMidiFile(midi([drum, melody]));
    expect(p.lead).toBe(1);
    expect(p.notes).toHaveLength(2);
    expect(p.parts[p.lead]).toMatchObject({ track: 2, channel: 1, program: 74 });
    expect(p.parts[p.lead].notes[0]).toMatchObject({ midi: 72, start: 0, end: 0.5 });
  });
  it('keeps tempo changes and running status within each voice', () => {
    const p = parseMidiFile(midi([[0,255,81,3,7,161,32,100,255,81,3,15,66,64,0,255,47,0],
      [0,144,60,100,100,60,0,0,62,100,100,62,0,0,255,47,0]]));
    expect(p.notes.map(n => [n.start,n.end])).toEqual([[0,.5],[.5,1.5]]);
  });
  it('accepts a bare end marker without consuming the next header', () => {
    const p = parseMidiFile(midi([[...drum.slice(0,-4),255,47,0],melody]));
    expect(p.notes).toHaveLength(2);
  });
  it('rejects truncated tracks and events', () => {
    expect(() => parseMidiFile(midi([melody], 2))).toThrow();
    expect(() => parseMidiFile(midi([[0,144,60],melody]))).toThrow();
  });
  it('rejects malformed MIDI files exceeding the note count limit', () => {
    // 1 note-on + 1 note-off with running status = 6 bytes per note.
    const count = MAX_MIDI_NOTES + 1;
    const track = new Uint8Array(1 + count * 6 + 4);
    let offset = 0;
    track[offset++] = 0; // delta 0
    track[offset++] = 0x90; // note-on ch 0
    for (let i = 0; i < count; i++) {
      if (i > 0) track[offset++] = 0; // delta 0 (running status 0x90)
      track[offset++] = 60;
      track[offset++] = 100;
      track[offset++] = 1; // delta 1
      track[offset++] = 60;
      track[offset++] = 0; // velocity 0 = note-off
    }
    track[offset++] = 0;
    track[offset++] = 0xff;
    track[offset++] = 0x2f;
    track[offset++] = 0;
    const bytes = new Uint8Array(14 + 8 + offset);
    bytes.set([77, 84, 104, 100, 0, 0, 0, 6, 0, 1, 0, 1, 0, 100, 77, 84, 114, 107], 0);
    const dv = new DataView(bytes.buffer);
    dv.setUint32(18, offset);
    bytes.set(track.subarray(0, offset), 22);
    expect(() => parseMidiFile(bytes.buffer)).toThrow(MidiImportError);
  });
  it('retains short distinct successive notes inside 90 ms', () => {
    const plan = buildTilePlan([note(72,0,.06),note(74,.06,.12),note(76,.12,.18)])!;
    expect(plan.totalSteps).toBe(3);
    expect(buildInstrumentPlayback(plan).events.map(e => e.durationMs)).toEqual([60,60,60]);
  });
  it('does not borrow a second voice’s onset or sustain', () => {
    const plan = buildTilePlan([note(72,0,2,.85),note(76,.035,.31)], {anchorMidi:72})!;
    expect(plan.combos.length).toBe(1);
    expect(buildInstrumentPlayback(plan).events).toEqual([{atMs:35,durationMs:275,keys:['D']}]);
    expect(buildInstrumentPlayback(plan, {voice:'lower'}).events[0].durationMs).toBe(2000);
  });
  it('keeps the final held tone and repeat gap', () => {
    const plan = buildTilePlan([note(81,0,.5),note(81,.5,.875),note(76,8,10),note(81,42.75,45)], {anchorMidi:72})!;
    const play = buildInstrumentPlayback(plan);
    expect(play.events.map(e => e.durationMs)).toEqual([476,375,2000,2250]);
    expect(play.durationMs).toBe(46800);
  });
});

describe('pitch and timbre', () => {
  it('keeps a weak root below dominant second and third harmonics', () => {
    const pcm = Float32Array.from({length:PREVIEW_RATE},(_,i) => {
      const phase = 2*Math.PI*440*i/PREVIEW_RATE;
      return .1*Math.sin(phase)+.5*Math.sin(2*phase)+.23*Math.sin(3*phase);
    });
    expect(detectMelodyNotes(pcm,PREVIEW_RATE).map(n=>n.midi)).toEqual([69]);
  });
  it('follows physical key order even if the scale is transposed or reordered', () => {
    expect(closestRecorderKey(76,[74,76,72,77,79,81,83]).key).toBe('S');
    expect(closestRecorderKey(60,REFERENCE_PITCHES)).toMatchObject({key:'A', octaves:-1});
    expect(closestRecorderKey(73,REFERENCE_PITCHES).error).toBe(1);
  });
  it('calibrates from seven separated notes and loops a sample through a long hold', () => {
    const pcm=new Float32Array(7*PREVIEW_RATE);
    REFERENCE_PITCHES.forEach((p,k) => {
      for(let i=0;i<PREVIEW_RATE*.6;i++) pcm[k*PREVIEW_RATE+i]=.3*Math.sin(2*Math.PI*midiFrequency(p)*i/PREVIEW_RATE);
    });
    const detected=detectMelodyNotes(pcm,PREVIEW_RATE,{maxPolyphony:1,minNoteSeconds:.13});
    const bank=recorderBank(detected,pcm);
    expect(bank.pitches).toEqual(REFERENCE_PITCHES);
    expect(()=>recorderBank(detected.slice(1),pcm)).toThrow();
    const play=buildInstrumentPlayback(buildTilePlan([note(81,.5,2.75)])!,{recorderPitches:bank.pitches});
    const out=renderInstrument(play,bank);
    expect(play.events[0].keys).toEqual(['K']);
    expect(out.slice(0,PREVIEW_RATE/2).every(v=>v===0)).toBe(true);
    expect(out.slice(2*PREVIEW_RATE).some(v=>Math.abs(v)>.25)).toBe(true);
    expect(out.every(v=>Number.isFinite(v)&&Math.abs(v)<=1)).toBe(true);
  });
  it.each(['recorder','guitar','maracas','snare'] as const)('renders %s without sending input', instrument=>{
    const plan=buildTilePlan([note(72,0,.4),note(76,.7,.95)])!;
    const x=renderInstrument(buildInstrumentPlayback(plan,{instrument}));
    expect(x.some(v=>Math.abs(v)>.05)).toBe(true);
    expect(x.every(v=>Number.isFinite(v))).toBe(true);
  });
});
