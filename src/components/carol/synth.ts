/**
 * The carol engine: our own arrangement of three public-domain carols,
 * synthesised live with the Web Audio API (no samples, no audio files).
 *
 * The sound is bright, Latin-tinged acoustic pop: a music box carries the
 * tune an octave above the score so it sparkles, a nylon guitar strums on
 * eighths (Karplus-Strong strings), a soft bass walks root and fifth, sleigh
 * bells and a shaker keep time, and bongos join the second chorus. Nothing
 * here borrows from "Feliz Navidad": only the feel is in that spirit.
 *
 * The whole medley is laid out once, up front, as a list of events in
 * seconds from the top of the loop (intro, Jingle Bells twice, Deck the
 * Halls, We Wish You a Merry Christmas, a ringing last chord and a breath of
 * silence). One function places the events of any time window onto any
 * BaseAudioContext, so the same code feeds the live look-ahead scheduler
 * (a 25 ms timer that keeps 150 ms queued, more for a while after the main
 * thread stalls) and an offline render.
 *
 * Every play-through gets its own small graph (instrument buses, reverb, a
 * fade). Stopping fades that graph out and drops it, so a note that is still
 * ringing can never come back when the music starts again.
 *
 * This module is only ever loaded with import(), the first time music
 * starts, and it touches no browser globals at import time.
 */

import { PLAN, SONGS, barBeats, chordInfo, parseChords, parseMelody, type PlanStep, type ScoreChord, type SongId } from "./score";

/** Voices as tests and the event log see them. "lead" is the music box tune and its celesta flourishes. */
export type VoiceId = "lead" | "harmony" | "guitar" | "bass" | "bells" | "percussion";
export const VOICES: readonly VoiceId[] = ["lead", "harmony", "guitar", "bass", "bells", "percussion"];

/** An event as it was placed on a context: when (context time), what, and where in the medley. */
export interface ScheduledEvent {
  t: number;
  voice: VoiceId;
  midi: number;
  dur: number;
  /** seconds from the top of the loop */
  pos: number;
}

export interface EngineHooks {
  /** the tune now sounding changed */
  onTitle?(title: string): void;
  /** an event was just placed (development: the store keeps a ring buffer of these) */
  onEvent?(e: ScheduledEvent): void;
}

export interface RenderResult {
  sampleRate: number;
  channels: Float32Array[];
  events: ScheduledEvent[];
}

// ─── Tempo, form and the arrangement's choices ───────────────────────────

/** Quarter-note tempo of each tune (the 3/4 waltz counts quarters too). */
const TEMPO: Record<SongId, number> = { jingle: 128, deck: 120, wish: 152 };
/** The music box plays the tune an octave above the score: B4 sounds as B5. */
const LEAD_UP = 12;
/** The last two bars slow to this tempo. */
const RIT_END = 90;
/** The final chord rings this long, then the loop breathes for AIR before it starts again. */
const RING = 3;
const AIR = 1.5;
/**
 * A music box tine struck again while it still rings is damped first: its
 * release starts this long before the new strike and dies away with this
 * time constant (see Arranger.finish()).
 */
const DAMP_EARLY = 0.007;
const DAMP_TAU = 0.002;
/** Seconds after a re-struck tine's strike when its start phase is judged (see CarolEngine.strikePhases()). */
const STRIKE_CHECK = [0.005, 0.02, 0.045];
/**
 * When a re-struck tine still rings into the next note of its line, that note's onset is judged too: at
 * these seconds after its strike, and only where it comes out more than NEXT_SLACK (3 dB, as the natural
 * log of a power ratio) below a fresh strike, as the two beat whatever the phase (see
 * CarolEngine.strikePhases()).
 */
const NEXT_CHECK = [0.004, 0.008];
const NEXT_SLACK = 0.69;
/**
 * How long the ear listens to a music box note at once: the sigma of a Gaussian window as wide as a
 * critical band around 1 kHz. Two notes a step or so apart fall in one band, and beat.
 */
const EAR = 0.002;

/** Open-chord voicings, low string to high, as MIDI notes (fret shapes alongside). */
const VOICING: Record<string, number[]> = {
  G: [43, 47, 50, 55, 59, 67], //  320003
  C: [48, 52, 55, 60, 64], //      x32010
  D: [50, 57, 62, 66], //          xx0232
  D7: [50, 57, 60, 66], //         xx0212
  A7: [45, 52, 55, 61, 64], //     x02020
  Em: [40, 47, 52, 55, 59, 64], // 022000
  Am: [45, 52, 57, 60, 64], //     x02210
  B7: [47, 51, 57, 59, 66], //     x21202
  E7: [40, 47, 50, 56, 59, 64], // 020100
};

/** "D . D U . U D U": the strum on eighths that gives the medley its lilt. */
const STRUM: ("D" | "U" | null)[] = ["D", null, "D", "U", null, "U", "D", "U"];

/** A light, syncopated bongo figure on eighths: [eighth, high drum?, velocity]. */
const BONGO: [number, boolean, number][] = [
  [0, true, 0.5],
  [3, false, 0.62],
  [4, true, 0.42],
  [6, true, 0.5],
  [7, false, 0.7],
];

/** Deck the Halls: the bars that end a "fa la la" with a held note, where the guitar answers. */
const ECHO_BARS = new Set([4, 8, 12, 16]);

/** The one-bar bridges into each tune after the first: the chord, the meter and a rising celesta arpeggio (sounding pitch). */
const BRIDGE: Partial<Record<SongId, { chord: string; meter: 3 | 4; arp: number[] }>> = {
  // D7 pulls into Deck's opening G: D5 F#5 A5 C6 D6 F#6 A6
  deck: { chord: "D7", meter: 4, arp: [74, 78, 81, 84, 86, 90, 93] },
  // a bar of the new waltz on G before the "We" pickup: G4 B4 D5 G5 B5 D6
  wish: { chord: "G", meter: 3, arp: [67, 71, 74, 79, 83, 86] },
};

// ─── Levels ───────────────────────────────────────────────────────────────

/**
 * Peak level of one note of each instrument before the mix, balanced on
 * offline renders of each voice: the music box leads, guitar and bass sit
 * 4-5 LU under it, the harmony a little further down, the bells and the
 * hand percussion as sparkle on top.
 *
 * The whole loop then measures about -27 dBFS RMS (about -25 LUFS) with
 * peaks around -10 dBFS: background music. Plucked and struck notes landing
 * together on the downbeats give it a crest of about 17 dB, so a -12 dBFS
 * peak and a -26 dBFS RMS cannot both hold; the levels split the
 * difference. The loudest peak stays 3 dB under the limiter, which is only
 * there to catch what should never happen.
 */
const LEVEL = { box: 0.16, guitar: 0.22, bass: 0.25, bell: 1.05, shaker: 0.16, bongo: 0.22 };
/** The harmony line plays this much softer than the tune it follows. */
const HARMONY = 0.45;
const MIX_GAIN = 0.49;
const OUT_GAIN = 0.62;
/** Reverb sends per bus. */
const SEND = { lead: 0.35, guitar: 0.2, bells: 0.25, bass: 0.05, percussion: 0.12 };

// ─── Scheduling ───────────────────────────────────────────────────────────

const TICK_MS = 25;
const HORIZON = 0.15;
/**
 * After a stalled tick the horizon stretches, up to this far: the site's
 * WebGL scenes can hold the main thread for over a second while a page
 * changes, and notes are only ever placed from the main thread.
 */
const MAX_AHEAD = 3;
/**
 * A play-through's first note is planned this long after play(), so the
 * first tick can place it in time. A first tick with less than half of this
 * left starts the play-through later instead (see play()).
 */
const LEAD_IN = 0.1;
/**
 * After a stalled main thread, events later than this are dropped rather
 * than crammed in at once. (Until a play-through's first notes are placed,
 * its start moves instead: see play().)
 */
const LATE = 0.08;

// ─── The arrangement, as data ─────────────────────────────────────────────

type Kind = "box" | "strum" | "pluck" | "bass" | "jingle" | "shake" | "shaker" | "bongo";

interface Ev {
  /** seconds from the top of the loop */
  t: number;
  /** seconds: the written length (a strum: until the next stroke damps it) */
  dur: number;
  voice: VoiceId;
  kind: Kind;
  /** MIDI note; a strum's first string; 0 when unpitched */
  midi: number;
  /** 0..1 */
  vel: number;
  /** strum/pluck: the strings in the order they are struck */
  notes?: number[];
  /** strum: seconds between strings */
  gap?: number;
  /** strum: an up-stroke, brushed and softer */
  up?: boolean;
  /** bongo: the high drum */
  hi?: boolean;
  /** box: time constant of the release, which starts when the written length is up (or at damp) */
  rel?: number;
  /** box: seconds after the strike when the release starts, if that comes before the written length is up (see Arranger.finish()) */
  damp?: number;
  /** box, struck again while its tine still rings: the strike before it at this pitch (see Arranger.finish()) */
  prev?: Ev;
  /** box, struck again: the next note of its line, at another pitch, which it rings into (see Arranger.finish()) */
  after?: Ev;
  /** strum/bass: the last chord, which rings on */
  long?: boolean;
  /** strum/bass: keeps its written length instead of ringing on to the next stroke */
  fixed?: boolean;
}

interface Span {
  start: number;
  end: number;
  title: string;
}

interface Arrangement {
  /** sorted by time */
  events: Ev[];
  /** seconds: the loop starts again here */
  length: number;
  /** bar lines, seconds from the top */
  bars: number[];
  /** which tune is playing when */
  spans: Span[];
}

/** Seconds per beat inside one bar; the tempo may glide linearly across it (a ritardando). */
class Clock {
  constructor(
    readonly start: number,
    readonly beats: number,
    readonly bpm: number,
    readonly bpmEnd: number,
  ) {}

  /** Time of a beat offset inside the bar, seconds from the top of the loop. */
  at(beat: number): number {
    const { bpm, bpmEnd, beats } = this;
    if (bpm === bpmEnd) return this.start + (60 * beat) / bpm;
    // tempo(x) = bpm + k·x beats per minute, so t(x) = ∫ 60 / tempo = 60/k · ln(1 + k·x / bpm)
    const k = (bpmEnd - bpm) / beats;
    return this.start + (60 / k) * Math.log(1 + (k * beat) / bpm);
  }

  span(from: number, to: number): number {
    return this.at(to) - this.at(from);
  }

  get end(): number {
    return this.at(this.beats);
  }
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const mod = (a: number, n: number) => ((a % n) + n) % n;
const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);
const byTime = (a: Ev, b: Ev) => a.t - b.t;

function chordAt(chords: ScoreChord[], beat: number): ScoreChord {
  let found = chords[0];
  for (const c of chords) if (c.start <= beat + 1e-9) found = c;
  return found;
}

/** Bass notes live in octave 2: C2 (36) up to B2 (47). */
const bassRoot = (symbol: string) => 36 + chordInfo(symbol).root;
/** The fifth on the side that stays closest to the root (G2 takes D2 below, C2 takes G2 above). */
function bassFifth(symbol: string): number {
  const r = bassRoot(symbol);
  return r + 7 <= 47 ? r + 7 : r - 5;
}
/** A step into the next root from below (G major: F#-G and B-C are half steps), or from above at the bottom of the range. */
function approach(target: number): number {
  const pc = target % 12;
  const below = target - (pc === 7 || pc === 0 ? 1 : 2);
  return below >= 36 ? below : target + 2;
}

/** Pitch classes of G major. */
const G_MAJOR = [0, 2, 4, 6, 7, 9, 11];
const inG = (pc: number) => G_MAJOR.includes(mod(pc, 12));

function stepsDown(midi: number, steps: number): number {
  let m = midi;
  for (let i = 0; i < steps; i++) {
    do m--;
    while (!inG(m));
  }
  return m;
}

/** A scale note a half step from a chromatic chord tone takes that tone (C becomes C# under A7). */
function fitChord(m: number, tones: number[]): number {
  if (tones.includes(mod(m, 12))) return m;
  for (const d of [1, -1]) {
    const pc = mod(m + d, 12);
    if (tones.includes(pc) && !inG(pc)) return m + d;
  }
  return m;
}

/** The harmony line: a diatonic third below, or a sixth below where the third would clash with the chord. */
function harmonize(midi: number, chord: string): number {
  const { tones } = chordInfo(chord);
  const third = fitChord(stepsDown(midi, 2), tones);
  if (tones.includes(mod(third, 12))) return third;
  const sixth = fitChord(stepsDown(midi, 5), tones);
  if (tones.includes(mod(sixth, 12))) return sixth;
  // a passing note: parallel thirds carry it
  return third;
}

/** Metric accent of a tune note: the downbeat leans, off-beats are lighter. */
function accent(start: number, meter: number): number {
  if (start === 0) return 1;
  if (!Number.isInteger(start)) return 0.78;
  return meter === 4 && start === 2 ? 0.92 : 0.86;
}

interface StrumOpts {
  vel: number;
  up?: boolean;
  /** only the top n strings, low to high (the bright waltz chords) */
  top?: number;
  dur?: number;
  gap?: number;
  long?: boolean;
  fixed?: boolean;
}

/** Lays the medley out bar by bar. */
class Arranger {
  readonly events: Ev[] = [];
  readonly bars: number[] = [];
  readonly spans: Span[] = [];
  time = 0;
  private rng = mulberry32(0xc4a01);

  bar(beats: number, bpm: number, title: string, bpmEnd = bpm): Clock {
    const clock = new Clock(this.time, beats, bpm, bpmEnd);
    this.bars.push(this.time);
    this.mark(title, clock.end);
    this.time = clock.end;
    return clock;
  }

  /** Lets the timeline run on past the last bar (the last chord's ring and the silence after it). */
  extend(to: number) {
    this.spans[this.spans.length - 1].end = to;
    this.time = to;
  }

  private mark(title: string, end: number) {
    const last = this.spans[this.spans.length - 1];
    if (last && last.title === title) last.end = end;
    else this.spans.push({ start: this.time, end, title });
  }

  box(t: number, midi: number, dur: number, vel: number, voice: "lead" | "harmony" = "lead", rel?: number) {
    this.events.push({ t, dur, voice, kind: "box", midi, vel, rel });
  }

  strum(t: number, symbol: string, o: StrumOpts) {
    const v = VOICING[symbol];
    // up-strokes brush the top four strings, high to low
    const notes = o.up ? v.slice(-4).reverse() : o.top ? v.slice(-o.top) : v.slice();
    this.events.push({
      t,
      dur: o.dur ?? 0,
      voice: "guitar",
      kind: "strum",
      midi: notes[0],
      vel: o.vel,
      notes,
      gap: o.gap ?? 0.012,
      up: o.up,
      long: o.long,
      fixed: o.fixed || o.long,
    });
  }

  pluck(t: number, midi: number, dur: number, vel: number) {
    this.events.push({ t, dur, voice: "guitar", kind: "pluck", midi, vel, notes: [midi], fixed: true });
  }

  bass(t: number, midi: number, vel: number, dur = 0, long = false) {
    this.events.push({ t, dur, voice: "bass", kind: "bass", midi, vel, long, fixed: long });
  }

  jingle(t: number, vel: number) {
    this.events.push({ t, dur: 0.1, voice: "bells", kind: "jingle", midi: 0, vel });
  }

  shake(t: number, length: number, vel: number) {
    this.events.push({ t, dur: length, voice: "bells", kind: "shake", midi: 0, vel });
  }

  shaker(t: number, vel: number) {
    this.events.push({ t, dur: 0.05, voice: "percussion", kind: "shaker", midi: 0, vel });
  }

  bongo(t: number, hi: boolean, vel: number) {
    this.events.push({ t, dur: 0.12, voice: "percussion", kind: "bongo", midi: 0, vel, hi });
  }

  finish(): Arrangement {
    const ev = this.events;

    // Music box releases. A tine that is struck again has to be silent by
    // then: two copies of one sine cancel each other out wherever their
    // phases oppose, and an old note left to fade from the new strike on
    // (over 35 ms) was still at three quarters of its level 10 ms in, so a
    // quarter of the repeated notes lost 6-13 dB of their attack. Like the
    // damper of a real music box, the old note is damped DAMP_EARLY before
    // the new strike, which finds the tine 30 dB down. The room still rings,
    // though: the reverb's echo of the earlier strikes at that pitch, which
    // differs between the ears, was measured at up to almost the level of
    // the new strike's fundamental in one ear, and with every strike
    // starting its partials at phase 0 some repeated notes still lost 7-13
    // dB of their attack in one ear. So the new note learns which strike
    // came before it at its pitch (prev), and starts each partial in the
    // phase that keeps it closest to a fresh strike against that echo (see
    // CarolEngine.strikePhases()): 10 ms in, no repeat then comes out more
    // than 2 dB below a fresh strike in either ear, though one phase has to
    // serve both ears, and a few come out up to 4 dB louder in one of them.
    // That phase also decides where the tine, still ringing, beats against
    // the next note of its line (after) when that one is a step or so away;
    // chosen for the repeat alone, it dropped some of those notes' first
    // milliseconds into a trough of the beat, 20-30 dB down in one ear, so
    // their onsets have a say in it too.
    // A note before a breath rings on; everything else overlaps its
    // neighbour a little.
    for (const voice of ["lead", "harmony"] as const) {
      const line = ev.filter((e) => e.voice === voice).sort(byTime);
      line.forEach((e, i) => {
        const next = line[i + 1];
        if (e.prev && next && next.midi !== e.midi) e.after = next;
        if (e.rel !== undefined) return;
        if (next && next.midi === e.midi) {
          e.rel = DAMP_TAU;
          e.damp = Math.min(e.dur, next.t - e.t - DAMP_EARLY);
          next.prev = e;
        } else if (!next || next.t - (e.t + e.dur) > 0.2) e.rel = 0.5;
        else e.rel = 0.2;
      });
    }

    // Strums ring until the next stroke damps them; bass notes until the next note.
    for (const kind of ["strum", "bass"] as const) {
      const line = ev.filter((e) => e.kind === kind).sort(byTime);
      line.forEach((e, i) => {
        if (e.fixed) return;
        const next = line[i + 1];
        const cap = kind === "strum" ? 2.4 : 2;
        e.dur = next ? Math.min(next.t - e.t + (kind === "strum" ? 0.015 : 0), cap) : cap / 2;
      });
    }

    // Humanise: the accompaniment drifts by up to 5 ms, every note by up to 8% in velocity.
    for (const e of ev) {
      if (e.voice !== "lead" && e.voice !== "harmony") e.t = Math.max(0, e.t + (this.rng() * 2 - 1) * 0.005);
      e.vel *= 1 + (this.rng() * 2 - 1) * 0.08;
    }
    ev.sort(byTime);
    return { events: ev, length: this.time, bars: this.bars, spans: this.spans };
  }
}

/** Guitar on eighths (D . D U . U D U), up to `until` beats into the bar. */
function strum8(a: Arranger, clock: Clock, chords: ScoreChord[], vel: number, until = clock.beats) {
  for (let s = 0; s < 8 && s / 2 < until; s++) {
    const beat = s / 2;
    const chord = chordAt(chords, beat);
    // a chord that arrives on a silent eighth gets a down-stroke so the change is heard
    const stroke = STRUM[s] ?? (beat > 0 && chord.start === beat ? "D" : null);
    if (!stroke) continue;
    const weight = s === 0 ? 1 : stroke === "D" ? 0.8 : 0.6;
    a.strum(clock.at(beat), chord.symbol, { up: stroke === "U", vel: vel * weight });
  }
}

/** Root on 1, fifth on 3 (or the new root when the chord changes there), and a pickup into a new chord. */
function bass44(a: Arranger, clock: Clock, chords: ScoreChord[], next: ScoreChord[] | null, vel = 1) {
  const first = chordAt(chords, 0);
  a.bass(clock.at(0), bassRoot(first.symbol), 0.9 * vel);
  const mid = chordAt(chords, 2);
  a.bass(clock.at(2), mid.start === 2 ? bassRoot(mid.symbol) : bassFifth(mid.symbol), 0.75 * vel);
  if (next) {
    const target = bassRoot(next[0].symbol);
    if (target !== bassRoot(mid.symbol)) a.bass(clock.at(3.5), approach(target), 0.62 * vel);
  }
}

function shaker8(a: Arranger, clock: Clock, vel: number) {
  // off-beats lead, the way a shaker is played
  for (let s = 0; s < 8; s++) a.shaker(clock.at(s / 2), vel * (s % 2 ? 0.9 : 0.5));
}

/** Two bars of G and D7 before the first chorus, with a soft celesta line falling into the tune's first note. */
function intro(a: Arranger) {
  const title = SONGS.jingle.title;
  const chords: ScoreChord[][] = [
    [{ symbol: "G", start: 0, beats: 4 }],
    [{ symbol: "D7", start: 0, beats: 4 }],
  ];
  // D6 B5 | C6 A5, then the tune comes in on B5
  const line = [
    [86, 83],
    [84, 81],
  ];
  for (let i = 0; i < 2; i++) {
    const clock = a.bar(4, TEMPO.jingle, title);
    strum8(a, clock, chords[i], 0.8);
    bass44(a, clock, chords[i], i === 0 ? chords[1] : [{ symbol: "G", start: 0, beats: 4 }], 0.9);
    a.shake(clock.at(0), 0.34, 0.55);
    line[i].forEach((m, j) => a.box(clock.at(2 * j), m, clock.span(2 * j, 2 * j + 2), 0.5, "lead", 0.45));
    // the bells swell into the tune
    if (i === 1) a.shake(clock.at(2), clock.span(2, 4), 0.68);
  }
}

/** One bar that hands over to the next tune: a rising celesta arpeggio and a shake of the bells. */
function bridge(a: Arranger, to: SongId) {
  const b = BRIDGE[to];
  if (!b) return;
  const clock = a.bar(b.meter, TEMPO[to], SONGS[to].title);
  b.arp.forEach((m, i) => {
    const beat = i / 2;
    a.box(clock.at(beat), m, clock.span(beat, beat + 0.5), 0.48 + (0.3 * i) / (b.arp.length - 1), "lead", 0.5);
  });
  a.bass(clock.at(0), bassRoot(b.chord), 0.7);
  if (b.meter === 4) {
    a.strum(clock.at(0), b.chord, { vel: 0.55 });
    a.shake(clock.at(2), clock.span(2, 4), 0.62);
  } else {
    // already the waltz: oom-pah-pah
    for (const beat of [1, 2]) a.strum(clock.at(beat), b.chord, { vel: 0.58, top: 4, dur: 0.16, fixed: true });
    a.shake(clock.at(0), 0.5, 0.5);
  }
}

/** The held G at the very end: a rolled chord, a long bass note, a celesta arpeggio and a last shimmer of bells. */
function finalChord(a: Arranger, clock: Clock) {
  const t = clock.start;
  a.strum(t, "G", { vel: 0.72, gap: 0.028, long: true, dur: RING });
  a.bass(t, bassRoot("G"), 0.8, RING, true);
  a.shake(t, 0.5, 0.42);
  // B5 D6 G6 B6 above the tune's held G5
  [83, 86, 91, 95].forEach((m, i) => a.box(t + 0.32 + i * 0.13, m, RING - 0.4 - i * 0.13, 0.42 + 0.05 * i, "lead", 1.2));
}

function playStep(a: Arranger, step: PlanStep, pass: number, last: boolean) {
  const song = SONGS[step.song];
  const bars = song.bars.filter((b) => b.n >= step.from && b.n <= step.to);
  const tempo = TEMPO[step.song];
  // the very end slows down: a ritardando across the last two bars
  const ritFrom = last ? bars.length - 2 : bars.length;
  const ritBeats = bars.slice(ritFrom).reduce((sum, b) => sum + barBeats(b), 0);
  let ritAt = 0;
  // Jingle Bells' second time round adds the harmony and the bongos
  const chorus2 = step.song === "jingle" && pass > 0;

  bars.forEach((bar, k) => {
    const beats = barBeats(bar);
    const final = last && k === bars.length - 1;
    let bpm = tempo;
    let bpmEnd = tempo;
    if (k >= ritFrom) {
      bpm = tempo + ((RIT_END - tempo) * ritAt) / ritBeats;
      ritAt += beats;
      bpmEnd = tempo + ((RIT_END - tempo) * ritAt) / ritBeats;
    }
    const clock = a.bar(beats, bpm, song.title, bpmEnd);
    const melody = parseMelody(k === bars.length - 1 && step.ending ? step.ending : bar.melody);
    const chords = parseChords(bar.chords);
    const next = k + 1 < bars.length ? parseChords(bars[k + 1].chords) : null;

    for (const note of melody) {
      const t = clock.at(note.start);
      const dur = final ? RING : clock.at(note.start + note.beats) - t;
      const vel = accent(note.start, song.meter);
      a.box(t, note.midi + LEAD_UP, dur, vel, "lead", final ? 1.2 : undefined);
      if (chorus2) a.box(t, harmonize(note.midi, chordAt(chords, note.start).symbol) + LEAD_UP, dur, vel * HARMONY, "harmony");
    }

    if (step.song === "wish") {
      if (final) finalChord(a, clock);
      else if (bar.n > 0) {
        // the waltz: bass on the downbeat (and wherever the chord changes), short bright chords on 2 and 3
        for (const c of chords) a.bass(clock.at(c.start), bassRoot(c.symbol), c.start === 0 ? 0.88 : 0.72);
        for (const beat of [1, 2]) a.strum(clock.at(beat), chordAt(chords, beat).symbol, { vel: 0.62, top: 4, dur: 0.16, fixed: true });
        a.jingle(clock.at(0), 0.6);
      }
      // bar 0, the pickup: the tune on its own
    } else if (step.song === "deck") {
      const echo = ECHO_BARS.has(bar.n);
      strum8(a, clock, chords, 0.85, echo ? 2 : 4);
      if (echo) {
        // the guitar lets a soft chord ring under the held note and answers with the last three notes of the tune
        a.strum(clock.at(2), chordAt(chords, 2).symbol, { vel: 0.5 });
        const tail = melody.slice(-3).map((n) => n.midi);
        const drop = Math.max(...tail) > 71 ? 12 : 0;
        tail.forEach((m, i) => a.pluck(clock.at(2.5 + i / 2), m - drop, clock.span(2.5 + i / 2, 3 + i / 2) + 0.35, 0.72));
      }
      bass44(a, clock, chords, next, 0.92);
      shaker8(a, clock, 0.82);
      for (const beat of [1, 3]) a.jingle(clock.at(beat), 0.6);
    } else {
      strum8(a, clock, chords, 0.9);
      bass44(a, clock, chords, next);
      shaker8(a, clock, 1);
      for (const beat of [1, 3]) a.jingle(clock.at(beat), 0.78);
      // "hey!"
      if (bar.n === 8) a.jingle(clock.at(2), 1);
      if (chorus2) for (const [s, hi, vel] of BONGO) a.bongo(clock.at(s / 2), hi, vel);
      // the bells swell into the second time round
      if (!chorus2 && bar.n === 16) a.shake(clock.at(2), clock.span(2, 4), 0.66);
    }

    if (final) a.extend(clock.start + RING + AIR);
  });
}

function arrange(): Arrangement {
  const a = new Arranger();
  const passes = PLAN.flatMap((step) => Array.from({ length: step.times ?? 1 }, (_, pass) => ({ step, pass })));
  let prev: SongId | null = null;
  passes.forEach(({ step, pass }, i) => {
    if (prev === null) intro(a);
    else if (prev !== step.song) bridge(a, step.song);
    playStep(a, step, pass, i === passes.length - 1);
    prev = step.song;
  });
  return a.finish();
}

let cached: Arrangement | null = null;
function arrangement(): Arrangement {
  return (cached ??= arrange());
}

/** Timeline facts for tests: loop length, bar lines and which tune plays when. */
export function medleyInfo() {
  const { length, bars, spans, events } = arrangement();
  return { length, bars: bars.slice(), spans: spans.map((s) => ({ ...s })), events: events.length };
}

// ─── Sound sources ────────────────────────────────────────────────────────

/** Music box / celesta: inharmonic sine partials, like a struck tine. */
const RATIOS = [1, 2, 3, 4.16];
const PARTIALS = [1, 0.3, 0.12, 0.06];

/**
 * Partial k of a music box note, in seconds after its strike: how fast it decays (tau), how fast it dies
 * away once its release starts at `end` (rel), and when it is gone (stop). This is what box() schedules.
 */
function tine(e: Ev, k: number) {
  const tau = (1.45 * Math.pow(2, -(e.midi - 72) / 18)) / (1 + 1.3 * k);
  const rel = Math.min(e.rel ?? 0.2, tau);
  const end = Math.max(e.damp ?? e.dur, 0.03);
  return { tau, rel, end, stop: Math.max(0.05, Math.min(7 * tau, end + 7 * rel)) };
}

/** Its level t seconds after the strike, as a fraction of the peak. */
function tineLevel(s: ReturnType<typeof tine>, t: number): number {
  if (t < 0 || t >= s.stop) return 0;
  if (t < 0.002) return t / 0.002;
  if (t < s.end) return Math.exp(-(t - 0.002) / s.tau);
  return Math.exp(-(s.end - 0.002) / s.tau - (t - s.end) / s.rel);
}

/**
 * What partial k of music box notes at one pitch sends to each ear, for each [note, t] asked: t seconds
 * after that note's strike, its own sound and the reverb's echo of it so far, as [re, im] for the left
 * and then the right ear, in the note's own phase. The lead bus's low-pass, the pan and the level are
 * left out, as notes at one pitch share them. Each echo sums the impulse response against the partial's
 * level; between the 2 ms strike and the release every note at the pitch dies away at the same rate, so
 * that stretch of all of them comes out of one pass over the impulse response, and only the strike and
 * the release are summed sample by sample.
 */
function sounding(asks: [Ev, number][], k: number, ir: Float32Array[], sr: number): number[][] {
  const [L, R] = ir;
  const w = (2 * Math.PI * hz(asks[0][0].midi) * RATIOS[k]) / sr;
  const cw = Math.cos(w);
  const sw = Math.sin(w);
  const { tau } = tine(asks[0][0], k);
  // the first sample of the impulse response to meet the note less than u seconds after its strike
  const edge = (t: number, u: number) => Math.min(L.length, Math.max(0, Math.floor((t - u) * sr) + 1));
  // samples lo..hi-1 of the impulse response against the level g, which becomes g * ratio + step a sample
  const sweep = (sum: number[], lo: number, hi: number, g: number, ratio: number, step: number) => {
    let c = Math.cos(w * lo);
    let q = -Math.sin(w * lo);
    for (let i = lo; i < hi; i++) {
      sum[0] += L[i] * g * c;
      sum[1] += L[i] * g * q;
      sum[2] += R[i] * g * c;
      sum[3] += R[i] * g * q;
      const c2 = c * cw + q * sw;
      q = q * cw - c * sw;
      c = c2;
      g = g * ratio + step;
    }
  };
  const sums = asks.map(([n, t]) => {
    const s = tine(n, k);
    const sum = [0, 0, 0, 0];
    // the 2 ms strike, a ramp the impulse response meets backwards
    const a = edge(t, 0.002);
    sweep(sum, a, edge(t, 0), (t - a / sr) / 0.002, 1, -1 / (0.002 * sr));
    // the release, which it meets backwards too: up from where the oscillator stops
    const b = edge(t, s.stop);
    const g = Math.exp(-(s.end - 0.002) / s.tau - (t - b / sr - s.end) / s.rel);
    sweep(sum, b, edge(t, Math.min(s.end, s.stop)), g, Math.exp(1 / (sr * s.rel)), 0);
    return sum;
  });
  // Between the strike and the release, sample i of the impulse response meets the level
  // exp(-(t - 0.002) / tau) exp(i / (sr tau)), so with z = exp(1 / (sr tau) - j w) that stretch of each
  // echo is exp(-(t - 0.002) / tau) times the difference of a running sum of h[i] z^i at its two ends.
  const spans = asks.map(([n, t]) => {
    const s = tine(n, k);
    return [edge(t, Math.min(s.end, s.stop)), edge(t, 0.002)];
  });
  const marks = [...new Set(spans.flat())].sort((a, b) => a - b);
  const run = new Map<number, number[]>();
  const grow = Math.exp(1 / (sr * tau));
  const zc = grow * cw;
  const zs = -grow * sw;
  let c = 1;
  let q = 0;
  let lr = 0;
  let li = 0;
  let rr = 0;
  let ri = 0;
  let i = 0;
  for (const m of marks) {
    for (; i < m; i++) {
      lr += L[i] * c;
      li += L[i] * q;
      rr += R[i] * c;
      ri += R[i] * q;
      const c2 = c * zc - q * zs;
      q = c * zs + q * zc;
      c = c2;
    }
    run.set(m, [lr, li, rr, ri]);
  }
  return asks.map(([n, t], j) => {
    const [a, b] = spans[j];
    const sum = sums[j];
    if (b > a) {
      const scale = Math.exp(-(t - 0.002) / tau);
      const lo = run.get(a)!;
      const hi = run.get(b)!;
      for (let x = 0; x < 4; x++) sum[x] += scale * (hi[x] - lo[x]);
    }
    const g = tineLevel(tine(n, k), t);
    return [n.vel * (g + SEND.lead * sum[0]), n.vel * SEND.lead * sum[1], n.vel * (g + SEND.lead * sum[2]), n.vel * SEND.lead * sum[3]];
  });
}

function panner(ctx: BaseAudioContext, pan: number): AudioNode {
  // very old Safari has no StereoPannerNode: it just stays centred there
  if (typeof ctx.createStereoPanner !== "function") return ctx.createGain();
  const p = ctx.createStereoPanner();
  p.pan.value = pan;
  return p;
}

/** Holds a param at its current value so a fade can start from there. */
function hold(p: AudioParam, at: number) {
  if (typeof p.cancelAndHoldAtTime === "function") p.cancelAndHoldAtTime(at);
  else {
    const v = p.value;
    p.cancelScheduledValues(at);
    p.setValueAtTime(v, at);
  }
}

/**
 * A stereo impulse response: 2.4 s of exponentially decaying noise after
 * a 15 ms pre-delay, low-passed ever more as it fades (a warm room, not a
 * cave), each channel scaled to unit energy so the sends set the level.
 */
function impulse(ctx: BaseAudioContext): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.floor(2.4 * sr);
  const pre = Math.floor(0.015 * sr);
  const buf = ctx.createBuffer(2, len, sr);
  const tau = (2.4 - 0.015) / Math.log(1000); // -60 dB at the end
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    const rng = mulberry32(0x5eed + 101 * ch);
    let lp = 0;
    let energy = 0;
    for (let i = pre; i < len; i++) {
      const t = (i - pre) / sr;
      const fc = 1400 + 5600 * Math.exp(-t / 0.45);
      lp += (1 - Math.exp((-2 * Math.PI * fc) / sr)) * (rng() * 2 - 1 - lp);
      const v = lp * Math.exp(-t / tau) * Math.min(1, t / 0.004);
      d[i] = v;
      energy += v * v;
    }
    const k = 1 / Math.sqrt(energy || 1);
    for (let i = pre; i < len; i++) d[i] *= k;
  }
  return buf;
}

function whiteNoise(ctx: BaseAudioContext): AudioBuffer {
  const buf = ctx.createBuffer(1, Math.floor(2 * ctx.sampleRate), ctx.sampleRate);
  const d = buf.getChannelData(0);
  const rng = mulberry32(0x0b011);
  for (let i = 0; i < d.length; i++) d[i] = rng() * 2 - 1;
  return buf;
}

/**
 * A nylon string, Karplus-Strong style. One period of soft, low-passed
 * noise (the flesh of the thumb, not a pick) is shaped by where the string
 * is plucked (a comb that notches every eighth harmonic) and then fed round
 * a loop of one period: a two-point average darkens it on every pass, a
 * first-order allpass supplies the fractional part of the period so the
 * string is in tune, and a feedback of 0.996-0.998 sets how long it rings.
 */
function pluckInto(data: Float32Array, midi: number, sr: number) {
  const period = sr / hz(midi);
  let n0 = Math.floor(period - 0.5);
  let frac = period - 0.5 - n0;
  // keep the allpass delay in 0.2..1.2 samples, where its delay is flat
  if (frac < 0.2) {
    n0 -= 1;
    frac += 1;
  }
  const c = (1 - frac) / (1 + frac);
  const rho = 0.996 + 0.002 * clamp((midi - 40) / 30, 0, 1);
  const rng = mulberry32(midi * 7919 + 17);

  const line = new Float32Array(n0);
  const a = 1 - Math.exp((-2 * Math.PI * 2600) / sr);
  let lp = 0;
  for (let i = 0; i < n0; i++) {
    lp += a * (rng() * 2 - 1 - lp);
    line[i] = lp;
  }
  const m = Math.max(1, Math.round(n0 / 8));
  for (let i = n0 - 1; i >= m; i--) line[i] -= line[i - m];
  // no DC: the loop would never let it go
  let mean = 0;
  for (let i = 0; i < n0; i++) mean += line[i];
  mean /= n0;
  for (let i = 0; i < n0; i++) line[i] -= mean;

  // the body damps every string a little on top of the loop's own losses
  const body = Math.exp(-1 / (1.6 * sr));
  let env = 1;
  let pos = 0;
  let prev = 0;
  let apx = 0;
  let apy = 0;
  for (let n = 0; n < data.length; n++) {
    const y = line[pos];
    data[n] = y * env;
    env *= body;
    const avg = 0.5 * (y + prev);
    prev = y;
    const ap = c * avg + apx - c * apy;
    apx = avg;
    apy = ap;
    line[pos] = rho * ap;
    if (++pos === n0) pos = 0;
  }

  // every string equally loud over its first quarter second
  const w = Math.min(data.length, Math.floor(0.25 * sr));
  let sum = 0;
  for (let n = 0; n < w; n++) sum += data[n] * data[n];
  const k = 0.2 / Math.sqrt(sum / w || 1);
  for (let n = 0; n < data.length; n++) data[n] *= k;
  // and a buffer that runs out never clicks
  const fade = Math.min(data.length, Math.floor(0.06 * sr));
  for (let n = 0; n < fade; n++) data[data.length - 1 - n] *= n / fade;
}

type BusId = "lead" | "guitar" | "bass" | "bells" | "shaker" | "bongo";

/** One play-through's graph: instrument buses, their reverb, and the fade everything passes through. */
class Session {
  readonly out: GainNode;
  readonly bus: Record<BusId, AudioNode>;
  private readonly nodes: AudioNode[] = [];

  constructor(
    readonly ctx: BaseAudioContext,
    ir: AudioBuffer,
    dest: AudioNode,
  ) {
    const out = (this.out = this.keep(ctx.createGain()));
    out.connect(dest);
    const verb = this.keep(ctx.createConvolver());
    verb.normalize = false;
    verb.buffer = ir;
    verb.connect(out);
    const route = (from: AudioNode, send: number) => {
      from.connect(out);
      const g = this.keep(ctx.createGain());
      g.gain.value = send;
      from.connect(g).connect(verb);
    };

    const lead = this.filter("lowpass", 7000);
    route(lead, SEND.lead);

    const guitar = this.filter("lowpass", 4500);
    const guitarPan = this.keep(panner(ctx, -0.16));
    guitar.connect(guitarPan);
    route(guitarPan, SEND.guitar);

    const bass = this.filter("lowpass", 900);
    route(bass, SEND.bass);

    const bells = this.keep(panner(ctx, 0.22));
    route(bells, SEND.bells);

    const perc = this.keep(ctx.createGain());
    route(perc, SEND.percussion);
    const shaker = this.filter("highpass", 5500);
    shaker.connect(this.keep(panner(ctx, 0.34))).connect(perc);
    const bongo = this.keep(panner(ctx, -0.3));
    bongo.connect(perc);

    this.bus = { lead, guitar, bass, bells, shaker, bongo };
  }

  private keep<T extends AudioNode>(node: T): T {
    this.nodes.push(node);
    return node;
  }

  private filter(type: BiquadFilterType, freq: number): BiquadFilterNode {
    const f = this.keep(this.ctx.createBiquadFilter());
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = 0.707;
    return f;
  }

  dispose() {
    for (const n of this.nodes) n.disconnect();
  }
}

/**
 * Plays the medley on one AudioContext (or renders it on an
 * OfflineAudioContext). The store owns the context; the engine owns
 * everything inside it.
 */
export class CarolEngine {
  private readonly arr = arrangement();
  private readonly input: GainNode;
  private readonly output: GainNode;
  private readonly limiter: DynamicsCompressorNode;
  private readonly ir: AudioBuffer;
  private readonly noise: AudioBuffer;
  private readonly plucks = new Map<number, AudioBuffer>();
  /** start phases of re-struck tines, worked out once per context (the impulse response depends on its sample rate) */
  private readonly strikes = new Map<Ev, number[]>();
  private session: Session | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** context time of the top of the loop for the current play-through */
  private origin = 0;
  /** events are placed up to this context time */
  private until = 0;
  /** context time of the first note of the current play-through */
  private since = 0;
  /** loop position where the last play-through stopped (null: start from the top) */
  private stoppedAt: number | null = null;
  /** how far ahead events are placed: HORIZON, stretched for a while after a stalled tick */
  private ahead = HORIZON;
  private lastTick = 0;
  /** loop position the current play-through comes in at, and its fade-in */
  private entry = 0;
  private fadeIn = 0;
  /** nothing of the current play-through is placed yet, so its start can still move */
  private fresh = false;
  /** events dropped because the main thread stalled past LATE (for tests) */
  private dropped = 0;
  private title = "";
  /** where each play-through came in, for tests: context time and loop position */
  readonly entries: { at: number; pos: number }[] = [];

  constructor(
    readonly ctx: BaseAudioContext,
    private readonly hooks: EngineHooks = {},
  ) {
    this.input = ctx.createGain();
    this.input.gain.value = MIX_GAIN;
    // a safety limiter, not a sound: the mix peaks well under its threshold
    const lim = (this.limiter = ctx.createDynamicsCompressor());
    lim.threshold.value = -6;
    lim.knee.value = 0;
    lim.ratio.value = 20;
    lim.attack.value = 0.002;
    lim.release.value = 0.15;
    this.output = ctx.createGain();
    this.output.gain.value = OUT_GAIN;
    this.input.connect(lim).connect(this.output).connect(ctx.destination);
    this.ir = impulse(ctx);
    this.noise = whiteNoise(ctx);
  }

  get playing(): boolean {
    return this.session !== null;
  }

  /** Seconds in one pass of the medley. */
  get loopLength(): number {
    return this.arr.length;
  }

  /**
   * Starts a play-through with a fade-in: from the top the first time, after
   * a stop from the next bar line after the point where it stopped.
   *
   * Nothing is placed here: the first tick places the first notes, and when
   * it comes too late for the planned start, the play-through starts later,
   * from the same bar line (startAt). A long task tends to follow play() at
   * once (the click that starts the music also starts the snow; a tab that
   * comes back starts drawing again). Nothing has sounded yet, so the later
   * start is not heard, no note is dropped or crammed in late, and the late
   * tick takes the horizon straight to MAX_AHEAD for the stalls that follow
   * (stretching it by the first gap alone still lost notes to the second
   * stall: two long tasks back to back leave twice the gap). Placing the first
   * bar up front here was measured too (headless Chromium with software
   * WebGL, where the first tick came 1-3 s after play()): it still lost the
   * next bar's downbeat in 7 of 9 starts; moving the start lost nothing in 9.
   * Whatever must be ready before the first notes (sounds being prepared) can
   * hold the first tick back the same way: the start just moves.
   */
  play(fadeIn: number) {
    if (this.session) return;
    this.session = new Session(this.ctx, this.ir, this.input);
    this.entry = this.stoppedAt === null ? 0 : this.nextBar(this.stoppedAt);
    this.fadeIn = fadeIn;
    this.fresh = true;
    this.entries.push({ at: 0, pos: this.entry });
    if (this.entries.length > 20) this.entries.shift();
    const now = this.ctx.currentTime;
    this.startAt(now);
    this.ahead = HORIZON;
    this.lastTick = now;
    this.setTitle(this.spanAt(this.entry).title);
    this.timer = setInterval(this.tick, TICK_MS);
  }

  /** Puts the current play-through's first note LEAD_IN after `now`, fading in from silence. */
  private startAt(now: number) {
    const s = this.session;
    if (!s) return;
    const start = now + LEAD_IN;
    this.origin = start - this.entry;
    this.since = start;
    // humanised accompaniment can sit a few ms before the bar line we come in on
    this.until = this.entry > 0 ? start - 0.012 : start;
    this.entries[this.entries.length - 1].at = start;
    const g = s.out.gain;
    g.cancelScheduledValues(0);
    g.setValueAtTime(0, now);
    g.linearRampToValueAtTime(1, start + this.fadeIn);
  }

  /** Fades out, stops placing notes and drops the play-through's graph once silent. */
  halt(fade: number): Promise<void> {
    const s = this.session;
    if (!s) return Promise.resolve();
    this.session = null;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    const now = this.ctx.currentTime;
    // stopped before its first tick, nothing of it was placed or heard: the next one comes in at the same bar line
    this.stoppedAt = this.fresh ? this.entry : mod(Math.max(now, this.since) - this.origin, this.arr.length);
    const g = s.out.gain;
    hold(g, now);
    g.linearRampToValueAtTime(0, now + fade);
    return new Promise((done) =>
      setTimeout(() => {
        s.dispose();
        done();
      }, (fade + 0.05) * 1000),
    );
  }

  dispose() {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.session?.dispose();
    this.session = null;
    this.input.disconnect();
    this.limiter.disconnect();
    this.output.disconnect();
  }

  /**
   * Offline: renders `seconds` of the medley from the top and returns what it
   * placed. The events go through the same window function as the live
   * scheduler. With upFront every one of them is placed before rendering
   * starts; otherwise they are placed a couple of seconds ahead of the render
   * (OfflineAudioContext.suspend), because Chrome slows down badly with
   * thousands of nodes waiting in the graph at once (40 s up front took 17 s
   * to render, the whole loop would take minutes).
   */
  async renderOffline(seconds: number, voices?: ReadonlySet<VoiceId>, upFront = false): Promise<{ buffer: AudioBuffer; events: ScheduledEvent[] }> {
    const ctx = this.ctx as OfflineAudioContext;
    const s = new Session(ctx, this.ir, this.input);
    const events: ScheduledEvent[] = [];
    if (upFront || typeof ctx.suspend !== "function") {
      this.schedule(s, 0, 0, seconds, voices, events);
    } else {
      // every 8 s of render, place the events up to 10 s ahead; the windows meet end to end
      // (each suspend is a round trip through the main thread, so they are kept few)
      const CHUNK = 8;
      const AHEAD = 10;
      let placed = Math.min(seconds, AHEAD);
      this.schedule(s, 0, 0, placed, voices, events);
      for (let t = CHUNK, end = placed; end < seconds && t < seconds; t += CHUNK) {
        end = Math.min(seconds, t + AHEAD);
        const to = end;
        ctx.suspend(t).then(() => {
          this.schedule(s, 0, placed, to, voices, events);
          placed = to;
          return ctx.resume();
        });
      }
    }
    const buffer = await ctx.startRendering();
    return { buffer, events };
  }

  /** Where the live loop is now, for tests. */
  debug() {
    const now = this.ctx.currentTime;
    return {
      playing: this.playing,
      now,
      pos: this.session ? mod(Math.max(now, this.since) - this.origin, this.arr.length) : null,
      stoppedAt: this.stoppedAt,
      until: this.until,
      ahead: this.ahead,
      dropped: this.dropped,
      entries: this.entries.slice(),
    };
  }

  private tick = () => {
    const s = this.session;
    if (!s) return;
    const now = this.ctx.currentTime;
    // A busy main thread (a long task, a slow phone) delays the ticks. After
    // a late one, look further ahead for a while so no notes are dropped,
    // then ease back to the short horizon, which keeps few nodes waiting in
    // the graph. (Stops never wait for placed notes: they fade the whole
    // play-through out.)
    const gap = now - this.lastTick;
    this.lastTick = now;
    this.ahead = gap > 0.06 && gap < 5 ? Math.min(MAX_AHEAD, Math.max(this.ahead, gap * 1.6)) : Math.max(HORIZON, this.ahead * 0.995);
    if (this.fresh) {
      // the first placement: with less than half the lead-in left, the start moves (see play())
      this.fresh = false;
      if (this.until - now < LEAD_IN / 2) {
        this.startAt(now);
        // more long tasks tend to follow (two back to back leave twice the gap): cover them from the start
        this.ahead = MAX_AHEAD;
      }
    }
    const to = now + this.ahead;
    if (to > this.until) {
      this.schedule(s, this.origin, this.until, to);
      this.until = to;
    }
    if (now >= this.since) this.setTitle(this.spanAt(mod(now - this.origin, this.arr.length)).title);
  };

  /**
   * Places every event that starts in [from, to) (context time) of a loop
   * whose top is at `origin`, wrapping round the loop as often as the window
   * needs. The live scheduler calls it every tick; an offline render calls it
   * once for the whole length.
   */
  private schedule(s: Session, origin: number, from: number, to: number, voices?: ReadonlySet<VoiceId>, log?: ScheduledEvent[]) {
    const { events, length } = this.arr;
    const live = !log;
    const now = live ? this.ctx.currentTime : -Infinity;
    for (let k = Math.floor((from - origin) / length); origin + k * length < to; k++) {
      const base = origin + k * length;
      const lo = Math.max(from - base, 0);
      const hi = to - base;
      for (let i = firstAt(events, lo); i < events.length && events[i].t < hi; i++) {
        const e = events[i];
        if (voices && !voices.has(e.voice)) continue;
        let when = base + e.t;
        if (when < now) {
          if (now - when > LATE) {
            this.dropped++;
            continue;
          }
          when = now;
        }
        this.sound(s, e, when);
        const placed = { t: when, voice: e.voice, midi: e.midi, dur: e.dur, pos: e.t };
        if (log) log.push(placed);
        else this.hooks.onEvent?.(placed);
      }
    }
  }

  private nextBar(pos: number): number {
    for (const b of this.arr.bars) if (b >= pos - 1e-6) return b;
    // stopped in the last chord's ring or the silence after it: from the top
    return 0;
  }

  private spanAt(pos: number): Span {
    const { spans } = this.arr;
    for (const sp of spans) if (pos >= sp.start && pos < sp.end) return sp;
    return spans[spans.length - 1];
  }

  private setTitle(title: string) {
    if (title === this.title) return;
    this.title = title;
    this.hooks.onTitle?.(title);
  }

  private sound(s: Session, e: Ev, at: number) {
    switch (e.kind) {
      case "box":
        return this.box(s, e, at);
      case "strum":
      case "pluck":
        return this.strum(s, e, at);
      case "bass":
        return this.bass(s, e, at);
      case "jingle":
        return this.jingle(s, at, e.vel, Math.random() < 0.5 ? 3 : 4);
      case "shake":
        return this.shake(s, at, e.dur, e.vel);
      case "shaker":
        return this.shaker(s, at, e.vel);
      case "bongo":
        return this.bongo(s, at, !!e.hi, e.vel);
    }
  }

  /**
   * The phase each partial of a re-struck tine starts in (see Arranger.finish()). At each instant of
   * STRIKE_CHECK, in each ear, the earlier strikes at its pitch as the room still echoes them (each in
   * the phase it started in) are set against the new note's own sound; the phase that keeps the new note
   * closest overall to the same note struck fresh wins, a level off by some factor counting the same
   * whether it is too loud or too quiet. If the tine still rings when the next note of its line starts
   * (after), the phase also sets where the two beat, so that note's onset is judged as well (NEXT_CHECK).
   */
  private strikePhases(e: Ev): number[] {
    const known = this.strikes.get(e);
    if (known) return known;
    const sr = this.ctx.sampleRate;
    const ir = [this.ir.getChannelData(0), this.ir.getChannelData(1)];
    // the new note, then the strikes before it at this pitch that the room still echoes
    const notes = [e];
    for (let n = e.prev; n && e.t - n.t < this.ir.duration; n = n.prev) notes.push(n);
    const x = e.after;
    // seconds after the new strike: its own attack, then the next note's
    const instants = x ? [...STRIKE_CHECK, ...NEXT_CHECK.map((t) => x.t - e.t + t)] : STRIKE_CHECK;
    const asks: [Ev, number][] = [];
    for (const t of instants) for (const n of notes) asks.push([n, e.t - n.t + t]);
    const phases: number[] = [];
    for (let k = 0; k < RATIOS.length && hz(e.midi) * RATIOS[k] <= sr * 0.45; k++) {
      const w = 2 * Math.PI * hz(e.midi) * RATIOS[k];
      // how far each earlier strike's partial runs ahead of the new one's
      const ahead = notes.map((n) => (n === e ? 0 : w * (e.t - n.t) + (n.prev ? this.strikePhases(n)[k] : 0)));
      const heard = sounding(asks, k, ir, sr);
      // At each instant, ear by ear: the new note's part (a), which the phase turns, and the earlier
      // strikes' (b), in the new note's own phase.
      const parts = instants.map((_, i) => {
        const a = heard[i * notes.length];
        const b = [0, 0, 0, 0];
        for (let m = 1; m < notes.length; m++) {
          const h = heard[i * notes.length + m];
          const c = Math.cos(ahead[m]);
          const q = Math.sin(ahead[m]);
          for (let y = 0; y < 4; y += 2) {
            b[y] += h[y] * c - h[y + 1] * q;
            b[y + 1] += h[y] * q + h[y + 1] * c;
          }
        }
        return [a, b];
      });
      // Each term is one ear at one instant, [a, b, f]: there the phase p gives the level |a e^(jp) + b|,
      // where a fresh strike gives |f|. The new note against itself struck fresh...
      const own: number[][][] = [];
      for (let i = 0; i < STRIKE_CHECK.length; i++) {
        const [a, b] = parts[i];
        for (let y = 0; y < 4; y += 2) own.push([a.slice(y, y + 2), b.slice(y, y + 2), a.slice(y, y + 2)]);
      }
      // ...and the note after it, which starts while this one rings and hears it through the ear's band
      // at its own pitch, turning against it at the difference of the two frequencies.
      const next: number[][][] = [];
      const wx = x ? 2 * Math.PI * hz(x.midi) * RATIOS[k] : 0;
      if (x && wx <= 2 * Math.PI * sr * 0.45) {
        const fresh = sounding(NEXT_CHECK.map((t): [Ev, number] => [x, t]), k, ir, sr);
        const band = Math.exp(-(((w - wx) * EAR) ** 2) / 2);
        NEXT_CHECK.forEach((t, i) => {
          const [a, b] = parts[STRIKE_CHECK.length + i];
          const turn = w * (x.t - e.t) + (w - wx) * t;
          const c = band * Math.cos(turn);
          const q = band * Math.sin(turn);
          const f = fresh[i];
          for (let y = 0; y < 4; y += 2) {
            const at = [a[y] * c - a[y + 1] * q, a[y] * q + a[y + 1] * c];
            const bt = [f[y] + b[y] * c - b[y + 1] * q, f[y + 1] + b[y] * q + b[y + 1] * c];
            next.push([at, bt, f.slice(y, y + 2)]);
          }
        });
      }
      // a term's level at the phase whose cosine and sine are c and q: the log of its power over a fresh strike's
      const level = ([a, b, f]: number[][], c: number, q: number) => {
        const re = a[0] * c - a[1] * q + b[0];
        const im = a[0] * q + a[1] * c + b[1];
        return Math.log((re * re + im * im) / (f[0] * f[0] + f[1] * f[1]));
      };
      // the phase with the least sum of squared levels, the next note's counted only past NEXT_SLACK down
      let best = 0;
      let least = Infinity;
      for (let step = 0; step < 72; step++) {
        const phi = (step * Math.PI) / 36;
        const c = Math.cos(phi);
        const q = Math.sin(phi);
        let cost = 0;
        for (const term of own) cost += level(term, c, q) ** 2;
        for (const term of next) cost += Math.min(0, level(term, c, q) + NEXT_SLACK) ** 2;
        if (cost < least) {
          least = cost;
          best = phi;
        }
      }
      phases.push(best);
    }
    this.strikes.set(e, phases);
    return phases;
  }

  /** A music box tine: a 2 ms strike, then each partial dies away, the upper ones (and higher notes) sooner. */
  private box(s: Session, e: Ev, at: number) {
    const ctx = this.ctx;
    const f = hz(e.midi);
    const level = LEVEL.box * e.vel;
    const end = at + Math.max(e.damp ?? e.dur, 0.03);
    const phases = e.prev ? this.strikePhases(e) : null;
    // a tiny stereo spread by pitch, like the comb of a music box
    const out = panner(ctx, clamp((e.midi - 81) / 36, -0.22, 0.22));
    out.connect(s.bus.lead);
    let live = 0;
    for (let k = 0; k < RATIOS.length; k++) {
      const fk = f * RATIOS[k];
      if (fk > ctx.sampleRate * 0.45) break;
      const { tau, rel } = tine(e, k);
      const g = ctx.createGain();
      const p = g.gain;
      // a re-struck partial runs up to its phase in silence (a GainNode passes everything until told otherwise)
      const start = phases ? at - phases[k] / (2 * Math.PI * fk) : at;
      if (start < at) p.setValueAtTime(0, start);
      p.setValueAtTime(0, at);
      p.linearRampToValueAtTime(level * PARTIALS[k], at + 0.002);
      p.setTargetAtTime(0, at + 0.002, tau);
      p.setTargetAtTime(0, end, rel);
      const osc = ctx.createOscillator();
      osc.frequency.value = fk;
      osc.connect(g).connect(out);
      osc.start(start);
      osc.stop(Math.max(at + 0.05, Math.min(at + 7 * tau, end + 7 * rel)));
      live++;
      osc.onended = () => {
        osc.disconnect();
        g.disconnect();
        if (--live === 0) out.disconnect();
      };
    }
  }

  private pluck(midi: number, long: boolean): AudioBuffer {
    const key = midi * 2 + (long ? 1 : 0);
    let buf = this.plucks.get(key);
    if (!buf) {
      const sr = this.ctx.sampleRate;
      buf = this.ctx.createBuffer(1, Math.floor((long ? 3.6 : 1.4) * sr), sr);
      pluckInto(buf.getChannelData(0), midi, sr);
      this.plucks.set(key, buf);
    }
    return buf;
  }

  /** A strum (or a single pluck): strings 10-14 ms apart, damped when the next stroke lands. */
  private strum(s: Session, e: Ev, at: number) {
    const ctx = this.ctx;
    const notes = e.notes ?? [e.midi];
    const long = !!e.long;
    const end = at + e.dur;
    const base = LEVEL.guitar * e.vel * (e.up ? 0.62 : 1);
    let t = at;
    for (let i = 0; i < notes.length; i++) {
      if (i > 0) t += (e.gap ?? 0.012) * (0.83 + Math.random() * 0.34);
      const buf = this.pluck(notes[i], long);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const g = ctx.createGain();
      // down-strokes lean on the bass strings, up-strokes fade as they brush down
      const lv = base * (e.up ? 1 - 0.08 * i : 1 - (0.15 * i) / notes.length);
      const cut = Math.max(end, t + 0.04);
      g.gain.setValueAtTime(lv, t);
      g.gain.setTargetAtTime(0, cut, long ? 0.5 : 0.03);
      src.connect(g).connect(s.bus.guitar);
      src.start(t);
      src.stop(Math.min(t + buf.duration, cut + (long ? 2.5 : 0.2)));
      src.onended = () => {
        src.disconnect();
        g.disconnect();
      };
    }
  }

  /** Soft bass: a sine and a touch of its octave, plucked (4 ms attack, a quick decay). */
  private bass(s: Session, e: Ev, at: number) {
    const ctx = this.ctx;
    const f = hz(e.midi);
    const decay = e.long ? 0.9 : 0.2;
    const end = at + Math.max(e.dur, 0.05);
    const env = ctx.createGain();
    const p = env.gain;
    p.setValueAtTime(0, at);
    p.linearRampToValueAtTime(LEVEL.bass * e.vel, at + 0.004);
    p.setTargetAtTime(0, at + 0.004, decay);
    p.setTargetAtTime(0, end, 0.05);
    const stop = Math.min(at + 7 * decay, end + 0.35);
    const o1 = ctx.createOscillator();
    o1.frequency.value = f;
    const o2 = ctx.createOscillator();
    o2.frequency.value = 2 * f;
    const h = ctx.createGain();
    h.gain.value = 0.3;
    o1.connect(env);
    o2.connect(h).connect(env);
    env.connect(s.bus.bass);
    o1.start(at);
    o2.start(at);
    o1.stop(stop);
    o2.stop(stop);
    o1.onended = () => {
      o1.disconnect();
      o2.disconnect();
      h.disconnect();
      env.disconnect();
    };
  }

  private noiseAt(at: number, dur: number): AudioBufferSourceNode {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.start(at, Math.random() * (this.noise.duration - dur - 0.01), dur);
    return src;
  }

  /** A cluster of tiny jingles, 8-20 ms apart: bursts of noise ringing through narrow band-passes at 6-10 kHz. */
  private jingle(s: Session, at: number, vel: number, count: number) {
    const ctx = this.ctx;
    let t = at;
    for (let i = 0; i < count; i++) {
      if (i > 0) t += 0.008 + Math.random() * 0.012;
      const src = this.noiseAt(t, 0.12);
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 6000 + Math.random() * 4000;
      bp.Q.value = 8 + Math.random() * 6;
      const g = ctx.createGain();
      const p = g.gain;
      p.setValueAtTime(0, t);
      p.linearRampToValueAtTime(LEVEL.bell * vel * (0.65 + 0.35 * Math.random()), t + 0.001);
      p.setTargetAtTime(0, t + 0.001, 0.024);
      src.connect(bp).connect(g).connect(s.bus.bells);
      src.onended = () => {
        src.disconnect();
        bp.disconnect();
        g.disconnect();
      };
    }
  }

  /** Sleigh bells shaken: a run of small clusters that swells and settles. */
  private shake(s: Session, at: number, length: number, vel: number) {
    const n = Math.max(4, Math.round(length / 0.045));
    for (let i = 0; i < n; i++) {
      const x = i / (n - 1);
      const swell = x < 0.65 ? 0.35 + (0.65 * x) / 0.65 : 1 - (0.7 * (x - 0.65)) / 0.35;
      const t = at + (i * length) / n + (Math.random() - 0.5) * 0.012;
      this.jingle(s, Math.max(at, t), vel * swell * 0.8, Math.random() < 0.4 ? 3 : 2);
    }
  }

  /** Shaker: a 30-60 ms puff of high-passed noise (the high-pass is on its bus). */
  private shaker(s: Session, at: number, vel: number) {
    const src = this.noiseAt(at, 0.09);
    const g = this.ctx.createGain();
    const p = g.gain;
    p.setValueAtTime(0, at);
    p.linearRampToValueAtTime(LEVEL.shaker * vel, at + 0.012);
    p.setTargetAtTime(0, at + 0.012, 0.014);
    src.connect(g).connect(s.bus.shaker);
    src.onended = () => {
      src.disconnect();
      g.disconnect();
    };
  }

  /** Bongo: a sine whose pitch drops fast (420→330 Hz high, 300→220 Hz low), and the faint click of a fingertip. */
  private bongo(s: Session, at: number, hi: boolean, vel: number) {
    const ctx = this.ctx;
    const peak = LEVEL.bongo * vel;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(hi ? 420 : 300, at);
    o.frequency.exponentialRampToValueAtTime(hi ? 330 : 220, at + 0.04);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(peak, at + 0.001);
    g.gain.setTargetAtTime(0, at + 0.001, 0.038);
    o.connect(g).connect(s.bus.bongo);
    o.start(at);
    o.stop(at + 0.3);
    o.onended = () => {
      o.disconnect();
      g.disconnect();
    };
    const click = this.noiseAt(at, 0.02);
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(0, at);
    cg.gain.linearRampToValueAtTime(peak * 0.22, at + 0.0005);
    cg.gain.setTargetAtTime(0, at + 0.0005, 0.003);
    click.connect(cg).connect(s.bus.bongo);
    click.onended = () => {
      click.disconnect();
      cg.disconnect();
    };
  }
}

/** First index whose event starts at or after `t` (events are sorted). */
function firstAt(events: Ev[], t: number): number {
  let lo = 0;
  let hi = events.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (events[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function createEngine(ctx: AudioContext, hooks?: EngineHooks): CarolEngine {
  return new CarolEngine(ctx, hooks);
}

/**
 * Renders `seconds` of the medley (default: one whole loop) offline through
 * the live engine's own graph and limiter, optionally only some voices. For
 * tests. upFront places every event before rendering (slow for long spans).
 */
export async function renderOffline(
  seconds?: number,
  opts: { voices?: string[]; sampleRate?: number; upFront?: boolean } = {},
): Promise<RenderResult> {
  const length = seconds ?? arrangement().length;
  const sampleRate = opts.sampleRate ?? 44100;
  const w = globalThis as typeof globalThis & { webkitOfflineAudioContext?: typeof OfflineAudioContext };
  const Offline = globalThis.OfflineAudioContext ?? w.webkitOfflineAudioContext;
  const ctx = new Offline(2, Math.max(1, Math.ceil(length * sampleRate)), sampleRate);
  const voices = opts.voices ? new Set(VOICES.filter((v) => opts.voices?.includes(v))) : undefined;
  const engine = new CarolEngine(ctx);
  const { buffer, events } = await engine.renderOffline(length, voices, opts.upFront);
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  return { sampleRate, channels, events };
}
