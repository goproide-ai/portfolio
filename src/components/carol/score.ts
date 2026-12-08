/**
 * The carols the Christmas theme plays, as plain data.
 *
 * Three public-domain tunes: Jingle Bells (James Lord Pierpont, 1857), Deck
 * the Halls (traditional Welsh) and We Wish You a Merry Christmas
 * (traditional English West Country). Each bar was settled from three blind
 * transcriptions, and the bar numbers are the transcription's own, so the
 * data can be checked against it line by line: "wish" opens on a one-beat
 * pickup, bar 0.
 *
 * Melodies are written at score pitch as "PITCH:BEATS" tokens, chords as
 * "SYMBOL:BEATS". All three tunes are in G major, so the medley never has to
 * modulate. The arrangement (tempo, instruments, the octave the music box
 * plays in) lives in synth.ts; this file only says what the tunes are.
 */

export type SongId = "jingle" | "deck" | "wish";

export interface ScoreBar {
  /** bar number in the transcription */
  n: number;
  /** "PITCH:BEATS" tokens, e.g. "B4:1 D5:1 G4:1.5 A4:0.5" */
  melody: string;
  /** "SYMBOL:BEATS" tokens, e.g. "D7:2 G:2" */
  chords: string;
  lyric: string;
  confidence: "high" | "medium" | "low";
}

export interface Song {
  id: SongId;
  title: string;
  /** beats in a full bar (a pickup bar is shorter) */
  meter: 3 | 4;
  bars: ScoreBar[];
}

export const SONGS: Record<SongId, Song> = {
  jingle: {
    id: "jingle",
    title: "Jingle Bells",
    meter: 4,
    bars: [
      { n: 1, melody: "B4:1 B4:1 B4:2", chords: "G:4", lyric: "Jin-gle bells,", confidence: "high" },
      { n: 2, melody: "B4:1 B4:1 B4:2", chords: "G:4", lyric: "jin-gle bells,", confidence: "high" },
      { n: 3, melody: "B4:1 D5:1 G4:1.5 A4:0.5", chords: "G:4", lyric: "jin-gle all the", confidence: "high" },
      { n: 4, melody: "B4:4", chords: "G:4", lyric: "way,", confidence: "high" },
      { n: 5, melody: "C5:1 C5:1 C5:1.5 C5:0.5", chords: "C:4", lyric: "Oh what fun it", confidence: "high" },
      { n: 6, melody: "C5:1 B4:1 B4:1 B4:0.5 B4:0.5", chords: "G:4", lyric: "is to ride in a", confidence: "high" },
      { n: 7, melody: "B4:1 A4:1 A4:1 B4:1", chords: "A7:4", lyric: "one-horse o-pen", confidence: "high" },
      { n: 8, melody: "A4:2 D5:2", chords: "D7:4", lyric: "sleigh, hey!", confidence: "high" },
      { n: 9, melody: "B4:1 B4:1 B4:2", chords: "G:4", lyric: "Jin-gle bells,", confidence: "high" },
      { n: 10, melody: "B4:1 B4:1 B4:2", chords: "G:4", lyric: "jin-gle bells,", confidence: "high" },
      { n: 11, melody: "B4:1 D5:1 G4:1.5 A4:0.5", chords: "G:4", lyric: "jin-gle all the", confidence: "high" },
      { n: 12, melody: "B4:4", chords: "G:4", lyric: "way,", confidence: "high" },
      { n: 13, melody: "C5:1 C5:1 C5:1.5 C5:0.5", chords: "C:4", lyric: "Oh what fun it", confidence: "high" },
      { n: 14, melody: "C5:1 B4:1 B4:1 B4:0.5 B4:0.5", chords: "G:4", lyric: "is to ride in a", confidence: "high" },
      { n: 15, melody: "D5:1 D5:1 C5:1 A4:1", chords: "D7:4", lyric: "one-horse o-pen", confidence: "high" },
      { n: 16, melody: "G4:4", chords: "G:4", lyric: "sleigh.", confidence: "high" },
    ],
  },
  deck: {
    id: "deck",
    title: "Deck the Halls",
    meter: 4,
    bars: [
      { n: 1, melody: "D5:1.5 C5:0.5 B4:1 A4:1", chords: "G:4", lyric: "Deck the halls with", confidence: "high" },
      { n: 2, melody: "G4:1 A4:1 B4:1 G4:1", chords: "G:4", lyric: "boughs of hol-ly,", confidence: "high" },
      { n: 3, melody: "A4:0.5 B4:0.5 C5:0.5 A4:0.5 B4:1.5 A4:0.5", chords: "D7:2 G:2", lyric: "fa la la la la, la", confidence: "high" },
      { n: 4, melody: "G4:1 F#4:1 G4:2", chords: "D7:2 G:2", lyric: "la la la.", confidence: "high" },
      { n: 5, melody: "D5:1.5 C5:0.5 B4:1 A4:1", chords: "G:4", lyric: "'Tis the sea-son", confidence: "high" },
      { n: 6, melody: "G4:1 A4:1 B4:1 G4:1", chords: "G:4", lyric: "to be jol-ly,", confidence: "high" },
      { n: 7, melody: "A4:0.5 B4:0.5 C5:0.5 A4:0.5 B4:1.5 A4:0.5", chords: "D7:2 G:2", lyric: "fa la la la la, la", confidence: "high" },
      { n: 8, melody: "G4:1 F#4:1 G4:2", chords: "D7:2 G:2", lyric: "la la la.", confidence: "high" },
      { n: 9, melody: "A4:1.5 B4:0.5 C5:1 A4:1", chords: "D7:4", lyric: "Don we now our", confidence: "high" },
      { n: 10, melody: "B4:1.5 C5:0.5 D5:1 A4:1", chords: "G:2 D:2", lyric: "gay ap-par-el,", confidence: "high" },
      { n: 11, melody: "B4:0.5 C#5:0.5 D5:1 E5:0.5 F#5:0.5 G5:1", chords: "G:2 A7:2", lyric: "fa la la, la la la,", confidence: "high" },
      { n: 12, melody: "F#5:1 E5:1 D5:2", chords: "D:4", lyric: "la la la.", confidence: "high" },
      { n: 13, melody: "D5:1.5 C5:0.5 B4:1 A4:1", chords: "G:4", lyric: "Troll the an-cient", confidence: "high" },
      { n: 14, melody: "G4:1 A4:1 B4:1 G4:1", chords: "G:4", lyric: "Yule-tide car-ol,", confidence: "high" },
      { n: 15, melody: "E5:0.5 E5:0.5 E5:0.5 E5:0.5 D5:1.5 C5:0.5", chords: "C:2 D7:2", lyric: "fa la la la la, la", confidence: "high" },
      { n: 16, melody: "B4:1 A4:1 G4:2", chords: "G:4", lyric: "la la la.", confidence: "high" },
    ],
  },
  wish: {
    id: "wish",
    title: "We Wish You a Merry Christmas",
    meter: 3,
    bars: [
      { n: 0, melody: "D4:1", chords: "D:1", lyric: "We", confidence: "high" },
      { n: 1, melody: "G4:1 G4:0.5 A4:0.5 G4:0.5 F#4:0.5", chords: "G:3", lyric: "wish you a mer-ry", confidence: "high" },
      { n: 2, melody: "E4:1 E4:1 E4:1", chords: "C:3", lyric: "Christ-mas, we", confidence: "high" },
      { n: 3, melody: "A4:1 A4:0.5 B4:0.5 A4:0.5 G4:0.5", chords: "A7:3", lyric: "wish you a mer-ry", confidence: "high" },
      { n: 4, melody: "F#4:1 D4:1 D4:1", chords: "D:3", lyric: "Christ-mas, we", confidence: "high" },
      { n: 5, melody: "B4:1 B4:0.5 C5:0.5 B4:0.5 A4:0.5", chords: "B7:3", lyric: "wish you a mer-ry", confidence: "high" },
      { n: 6, melody: "G4:1 E4:1 D4:0.5 D4:0.5", chords: "Em:3", lyric: "Christ-mas and a", confidence: "high" },
      { n: 7, melody: "E4:1 A4:1 F#4:1", chords: "C:1 D7:2", lyric: "hap-py New", confidence: "high" },
      { n: 8, melody: "G4:2 D4:1", chords: "G:3", lyric: "Year. Good", confidence: "high" },
      { n: 9, melody: "G4:1 G4:1 G4:1", chords: "G:3", lyric: "ti-dings we", confidence: "high" },
      { n: 10, melody: "F#4:2 F#4:1", chords: "D:3", lyric: "bring to", confidence: "high" },
      { n: 11, melody: "G4:1 F#4:1 E4:1", chords: "A7:3", lyric: "you and your", confidence: "high" },
      { n: 12, melody: "D4:2 A4:1", chords: "D:3", lyric: "kin; good", confidence: "high" },
      { n: 13, melody: "B4:1 A4:1 G4:1", chords: "G:3", lyric: "ti-dings for", confidence: "high" },
      { n: 14, melody: "D5:1 D4:1 D4:0.5 D4:0.5", chords: "D:3", lyric: "Christ-mas and a", confidence: "high" },
      { n: 15, melody: "E4:1 A4:1 F#4:1", chords: "C:1 D7:2", lyric: "hap-py New", confidence: "high" },
      { n: 16, melody: "G4:2 D4:1", chords: "G:3", lyric: "Year. We", confidence: "high" },
    ],
  },
};

export interface PlanStep {
  song: SongId;
  /** first and last bar numbers, inclusive */
  from: number;
  to: number;
  /** how many times the passage is played (default once) */
  times?: number;
  /** replacement melody for the passage's very last bar (a written-out ending) */
  ending?: string;
}

/**
 * The judged running order: "jingle 1-16 x2; deck 1-16; wish 0-16 then 1-8".
 * The last pass of "wish" stops on bar 8, whose third beat ("Good") is a
 * pickup into a B section that never comes, so the ending holds "Year" for
 * the whole bar instead, as the judge recommended.
 */
export const PLAN: readonly PlanStep[] = [
  { song: "jingle", from: 1, to: 16, times: 2 },
  { song: "deck", from: 1, to: 16 },
  { song: "wish", from: 0, to: 16 },
  { song: "wish", from: 1, to: 8, ending: "G4:3" },
];

export interface ScoreNote {
  midi: number;
  /** beat offset inside the bar */
  start: number;
  beats: number;
}

export interface ScoreChord {
  symbol: string;
  /** beat offset inside the bar */
  start: number;
  beats: number;
}

const STEP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** "F#4" -> 66 (MIDI note number, A4 = 69) */
export function pitchToMidi(name: string): number {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name);
  if (!m) throw new Error(`carol score: bad pitch "${name}"`);
  const accidental = m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0;
  return 12 * (Number(m[3]) + 1) + STEP[m[1]] + accidental;
}

/** Splits "X:1.5 Y:0.5" into [name, beats, beat offset] triples. */
function tokens(line: string): [string, number, number][] {
  let at = 0;
  return line
    .trim()
    .split(/\s+/)
    .map((tok) => {
      const i = tok.lastIndexOf(":");
      const beats = Number(tok.slice(i + 1));
      if (i < 1 || !(beats > 0)) throw new Error(`carol score: bad token "${tok}"`);
      const start = at;
      at += beats;
      return [tok.slice(0, i), beats, start];
    });
}

export function parseMelody(line: string): ScoreNote[] {
  return tokens(line).map(([pitch, beats, start]) => ({ midi: pitchToMidi(pitch), start, beats }));
}

export function parseChords(line: string): ScoreChord[] {
  return tokens(line).map(([symbol, beats, start]) => ({ symbol, start, beats }));
}

/** Length of a bar in beats, from its melody (a pickup bar is shorter than the meter). */
export function barBeats(bar: ScoreBar): number {
  return parseMelody(bar.melody).reduce((sum, n) => sum + n.beats, 0);
}

export interface ChordInfo {
  /** pitch class of the root, C = 0 */
  root: number;
  /** pitch classes of the chord tones */
  tones: number[];
}

/** "D7" -> root D, tones D F# A C. Covers the symbols the score uses: major, m, 7. */
export function chordInfo(symbol: string): ChordInfo {
  const m = /^([A-G])([#b]?)(m|7)?$/.exec(symbol);
  if (!m) throw new Error(`carol score: bad chord "${symbol}"`);
  const root = (STEP[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0) + 12) % 12;
  const shape = m[3] === "m" ? [0, 3, 7] : m[3] === "7" ? [0, 4, 7, 10] : [0, 4, 7];
  return { root, tones: shape.map((iv) => (root + iv) % 12) };
}
