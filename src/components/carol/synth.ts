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
 * This module is loaded with import() the first time music starts (and, at
 * sample rates STRIKE_TABLE does not cover, by the start-phase worker through
 * tuner.worker.ts), and it touches no browser globals at import time.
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
  /**
   * Starts the worker that works out start phases ahead of play (see CarolEngine.startWorker()), on
   * tuner.worker.ts. The caller starts it, so that this module, which the worker runs, refers to no
   * worker itself: a worker that leads back to its own module sends Turbopack's production build
   * round in an endless loop. Without it, slices of this thread's idle time do the work.
   */
  worker?(): Worker;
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
 * A music box tine struck again while it still sounds is damped first: the
 * damper falls on it this long before the new strike and silences it with
 * this time constant (see Arranger.finish()).
 */
const DAMP_EARLY = 0.007;
const DAMP_TAU = 0.002;
/**
 * When the start phase of a re-struck tine is judged (see Tuner.partialPhase()), in ms after its
 * strike and after the strike of the next note of its line: every 5 ms from 2 ms on, through the onset
 * and the first 235 ms of the sustain, and the attack at 4, 10 and 30 ms.
 */
const LISTEN = [4, 10, 30, 235, ...Array.from({ length: 47 }, (_, i) => 2 + 5 * i)].sort((a, b) => a - b);
const ATTACK = [4, 10, 30];
/** dB off a fresh strike that the attack may come out, louder or quieter, before it counts against a phase. */
const ATTACK_TOL = 1.5;
/** dB under a fresh strike that the new note may sink to at any of those instants before it counts, FLOOR_WEIGHT for each dB further down. */
const FLOOR = -2.5;
const FLOOR_WEIGHT = 0.25;
/** The next note's onset, early and late sustain (ms after its strike), each judged by its lowest point... */
const STRETCHES = [
  [2, 50],
  [50, 120],
  [120, 236],
];
/** ...which may sink this many dB under the same stretch's with the damper alone (or a fresh strike's, if that is lower) before it counts. */
const NEXT_SLACK = 2.5;
/** Start phases are worked out ahead of time in slices of about this many ms (see CarolEngine.plan()). */
const PHASE_SLICE = 4;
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
/**
 * A worker that works out start phases (see CarolEngine.startWorker()) and
 * still owes some is given up on once it has sent nothing back for this
 * long (seconds) of play, each tick counting for no more than 0.1 s of it:
 * on time, the main thread was free to take any answer already sent, so the
 * silence is the worker's own, while a page that holds the main thread for
 * a second at a time also holds back answers sent long before (there, a
 * worker quiet for good is given up on after about 30 such ticks). The main
 * thread then works out what is left itself, in slices (see
 * CarolEngine.schedulePlan()), as it does at once for a worker that fails
 * to load or throws.
 */
const WORKER_WAIT = 3;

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
  /** box: time constant of the release, which starts when the written length is up (a damper that falls sooner takes its place: see tine()) */
  rel?: number;
  /** box, when the next note of its line is at the same pitch: seconds after the strike when the damper falls on the tine, DAMP_EARLY before that note (see Arranger.finish() and tine()) */
  damp?: number;
  /** box, when the note before it in its line is at the same pitch (struck again): that note (see Arranger.finish()) */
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
    // then: two copies of one sine cancel each other out wherever their phases
    // oppose, and an old note left to fade from the new strike on (over 35 ms)
    // was still at three quarters of its level 10 ms in, so a quarter of the
    // 109 repeated notes lost more than 6 dB of their attack in one ear, up to
    // 17 dB at 44.1 kHz and 20 dB at 48 kHz (measured as in
    // CarolEngine.strikePhases(), with the 2 ms window). Like the damper of a
    // real music box, a tine still sounding DAMP_EARLY before the new strike
    // is damped there, and the new strike finds it 30 dB down. One whose
    // written length is up sooner is released then as usual (rel), and the
    // damper only takes what is left of it (see tine()). The room still rings,
    // though: the reverb's echo of the earlier strikes at that pitch, which
    // differs between the ears, comes up to the level of the new strike's
    // fundamental in one ear, and with every strike starting its partials at
    // phase 0, 8 and 21 of the repeated notes (44.1 and 48 kHz) still lost
    // more than 6 dB of their attack in one ear, up to 11 and 16 dB. So the
    // new note learns which strike came before it at its pitch in its own line
    // (prev), and starts each partial in a phase chosen against the echo of
    // that run of strikes. The tine, still ringing, also beats against the
    // next note of its line (after) when that one is a step or so away, and
    // against its pitch struck again soon after, in the other line or across
    // an A-B-A, so those have a say in the phase too. Each partial's phase
    // comes from a model that hears the run and the next note, except the
    // fundamental's at 44.1 and 48 kHz, which was chosen on renders that hear
    // all of them. All of it is written down ahead (STRIKE_TABLE) for 44.1,
    // 48, 88.2, 96, 176.4 and 192 kHz, and worked out while playing at any
    // other rate (see CarolEngine.strikePhases() for both, and for what is
    // left).
    // A note before a breath rings on; everything else overlaps its
    // neighbour a little.
    for (const voice of ["lead", "harmony"] as const) {
      const line = ev.filter((e) => e.voice === voice).sort(byTime);
      line.forEach((e, i) => {
        const next = line[i + 1];
        if (e.prev && next && next.midi !== e.midi) e.after = next;
        if (e.rel !== undefined) return;
        if (next && next.midi === e.midi) {
          e.damp = next.t - e.t - DAMP_EARLY;
          next.prev = e;
        }
        e.rel = !next || next.t - (e.t + e.dur) > 0.2 ? 0.5 : 0.2;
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
 * Partial k of a music box note, in seconds after its strike: how fast it decays (tau), when its release
 * starts (end) and how fast it then dies away (rel), when the damper falls on it after that (damp, or
 * never: Infinity), and when it is gone (stop). This is what box() schedules. A damper that falls
 * before the written length is up is the release itself (see Arranger.finish()). No release starts
 * before 30 ms, so a tine struck again sooner than 37 ms after its last strike would be damped only
 * after the new strike; no repeat in this arrangement comes sooner than 197 ms.
 */
function tine(e: Ev, k: number) {
  const tau = (1.45 * Math.pow(2, -(e.midi - 72) / 18)) / (1 + 1.3 * k);
  const damped = e.damp !== undefined && e.damp < e.dur;
  const end = Math.max(damped ? e.damp! : e.dur, 0.03);
  const rel = Math.min(damped ? DAMP_TAU : (e.rel ?? 0.2), tau);
  const damp = !damped && e.damp !== undefined ? Math.max(e.damp, end) : Infinity;
  return { tau, rel, end, damp, stop: Math.max(0.05, Math.min(7 * tau, end + 7 * rel, damp + 7 * DAMP_TAU)) };
}

type Tine = ReturnType<typeof tine>;

/** Its level t seconds after the strike, as a fraction of the peak. */
function tineLevel(s: Tine, t: number): number {
  if (t < 0 || t >= s.stop) return 0;
  if (t < 0.002) return t / 0.002;
  if (t < s.end) return Math.exp(-(t - 0.002) / s.tau);
  const released = Math.exp(-(s.end - 0.002) / s.tau - (Math.min(t, s.damp) - s.end) / s.rel);
  return t < s.damp ? released : released * Math.exp(-(t - s.damp) / DAMP_TAU);
}

/** Runs work that yields now and then (where a slice of idle time may end) straight through to its result. */
function drain<T>(steps: Generator<void, T>): T {
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/**
 * Samples from..to-1 of a stereo impulse response, each against e^(-j w i) and a weight: acc holds
 * [cos, -sin] of the angle at `from` and the sums for the left and right ear ([re, im] each), and is
 * carried on to `to`. The weight either grows like z^i (grow: |z| = zr, its angle -w) and the sums run
 * on, or each sum leaks by r a sample (leak), so that it holds the last stretch with r^(age).
 */
function pass(acc: Float64Array, L: Float32Array, R: Float32Array, from: number, to: number, cw: number, sw: number, zr: number, leak: number) {
  let [c, q, lr, li, rr, ri] = acc;
  const zc = zr * cw;
  const zs = zr * sw;
  for (let i = from; i < to; i++) {
    lr = leak * (lr + L[i] * c);
    li = leak * (li + L[i] * q);
    rr = leak * (rr + R[i] * c);
    ri = leak * (ri + R[i] * q);
    const c2 = c * zc + q * zs;
    q = q * zc - c * zs;
    c = c2;
  }
  acc.set([c, q, lr, li, rr, ri]);
}

/**
 * What partial k of music box notes at one pitch sends to each ear, for each [note, t] asked: t seconds
 * after that note's strike, its own sound and the reverb's echo of it so far, as [re, im] for the left
 * and then the right ear, in the note's own phase. The lead bus's low-pass, the pan and the level are
 * left out, as notes at one pitch share them. Each echo sums the impulse response against the partial's
 * level, in three stretches that each come out of few passes over the impulse response, however many
 * instants are asked: the 2 ms strike, summed sample by sample; the release, which dies away at one rate
 * per note, so all of a note's releases come out of one leaky pass over the stretches they cover; and
 * between the two the decay, at the same rate for every note at the pitch, so that stretch of all of
 * them comes out of one pass over the impulse response. It is worked out in steps (see drain()) of a
 * few thousand samples, so the live engine can spread it over slices of idle time.
 */
function* sounding(asks: [Ev, number][], k: number, ir: Float32Array[], sr: number): Generator<void, number[][]> {
  const [L, R] = ir;
  const w = (2 * Math.PI * hz(asks[0][0].midi) * RATIOS[k]) / sr;
  const cw = Math.cos(w);
  const sw = Math.sin(w);
  const { tau } = tine(asks[0][0], k);
  const tines = new Map<Ev, Tine>();
  for (const [n] of asks) if (!tines.has(n)) tines.set(n, tine(n, k));
  // the first sample of the impulse response to meet the note less than u seconds after its strike
  const edge = (t: number, u: number) => Math.min(L.length, Math.max(0, Math.floor((t - u) * sr) + 1));
  const acc = new Float64Array(6);
  // samples since the last step
  let work = 0;
  // the 2 ms strike, a ramp the impulse response meets backwards
  const sums: number[][] = [];
  for (const [, t] of asks) {
    const lo = edge(t, 0.002);
    const hi = edge(t, 0);
    const g = (t - lo / sr) / 0.002;
    const step = -1 / (0.002 * sr);
    const sum = [0, 0, 0, 0];
    let c = Math.cos(w * lo);
    let q = -Math.sin(w * lo);
    for (let i = lo; i < hi; i++) {
      const gi = g + (i - lo) * step;
      sum[0] += L[i] * gi * c;
      sum[1] += L[i] * gi * q;
      sum[2] += R[i] * gi * c;
      sum[3] += R[i] * gi * q;
      const c2 = c * cw + q * sw;
      q = q * cw - c * sw;
      c = c2;
    }
    sums.push(sum);
    work += hi - lo;
    if (work > 4096) {
      work = 0;
      yield;
    }
  }
  // Stretches [lo, hi) of the impulse response, one per ask (j), against a level that is g at lo and
  // grows by 1 / r a sample (a release, met backwards). With the leaky sum F(i) of h[i'] e^(-j w i')
  // r^(i - i') over i' < i, a stretch is (F(hi) - r^(hi - lo) F(lo)) g / r^(hi - lo), and one pass over
  // the stretches of a note, which overlap from instant to instant, gives F wherever they start and end.
  function* fade(stretches: number[][], r: number) {
    const change = new Map<number, number>();
    for (const [lo, hi] of stretches)
      if (hi > lo) {
        change.set(lo, (change.get(lo) ?? 0) + 1);
        change.set(hi, (change.get(hi) ?? 0) - 1);
      }
    const at = new Map<number, number[]>();
    let open = 0;
    let i = 0;
    for (const m of [...change.keys()].sort((x, y) => x - y)) {
      // nothing open since the last mark: start afresh here
      if (open === 0) {
        i = m;
        acc.set([Math.cos(w * m), -Math.sin(w * m), 0, 0, 0, 0]);
      }
      while (i < m) {
        const to = Math.min(m, i + 4096 - work);
        pass(acc, L, R, i, to, cw, sw, 1, r);
        work += to - i;
        i = to;
        if (work >= 4096) {
          work = 0;
          yield;
        }
      }
      at.set(m, Array.from(acc.subarray(2)));
      open += change.get(m)!;
    }
    for (const [lo, hi, j, g] of stretches) {
      if (hi <= lo) continue;
      const a = at.get(lo)!;
      const b = at.get(hi)!;
      const f = Math.pow(r, hi - lo);
      for (let x = 0; x < 4; x++) sums[j][x] += (g / f) * (b[x] - f * a[x]);
    }
  }
  // the release, which the impulse response meets backwards too: up from where the oscillator stops
  // (through the damper first, when that falls on a tine already released)
  for (const [n, s] of tines) {
    const damper: number[][] = [];
    const release: number[][] = [];
    asks.forEach(([m, t], j) => {
      if (m !== n) return;
      if (s.damp < s.stop) {
        const d = edge(t, s.stop);
        damper.push([d, edge(t, s.damp), j, tineLevel(s, t - d / sr)]);
      }
      const b = edge(t, Math.min(s.damp, s.stop));
      release.push([b, edge(t, Math.min(s.end, s.stop)), j, Math.exp(-(s.end - 0.002) / s.tau - (t - b / sr - s.end) / s.rel)]);
    });
    if (damper.length) yield* fade(damper, Math.exp(-1 / (sr * DAMP_TAU)));
    yield* fade(release, Math.exp(-1 / (sr * s.rel)));
  }
  // Between the strike and the release, sample i of the impulse response meets the level
  // exp(-(t - 0.002) / tau) exp(i / (sr tau)), so with z = exp(1 / (sr tau) - j w) that stretch of each
  // echo is exp(-(t - 0.002) / tau) times the difference of a running sum of h[i] z^i at its two ends.
  const spans = asks.map(([n, t]) => {
    const s = tines.get(n)!;
    return [edge(t, Math.min(s.end, s.stop)), edge(t, 0.002)];
  });
  const marks = [...new Set(spans.flat())].sort((a, b) => a - b);
  const run = new Map<number, number[]>();
  const grow = Math.exp(1 / (sr * tau));
  acc.set([1, 0, 0, 0, 0, 0]);
  let i = 0;
  for (const m of marks) {
    while (i < m) {
      const to = Math.min(m, i + 4096 - work);
      pass(acc, L, R, i, to, cw, sw, grow, 1);
      work += to - i;
      i = to;
      if (work >= 4096) {
        work = 0;
        yield;
      }
    }
    run.set(m, Array.from(acc.subarray(2)));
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
    const g = tineLevel(tines.get(n)!, t);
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

// ─── Start phases of re-struck tines ──────────────────────────────────────

/**
 * The start phases of the re-struck tines at the sample rates devices play
 * at, worked out ahead of time: for each tine in the order it comes in the
 * arrangement, the phase each of its four partials starts in, in steps of 5
 * degrees (two digits each). At 44.1 and 48 kHz, which nearly every device
 * plays at, the fundamentals were chosen on renders and the upper partials
 * are the model's (see CarolEngine.strikePhases() for how, and what they
 * achieve). At 88.2, 96, 176.4 and 192 kHz every partial is the model's own
 * choice (Tuner), the very phases the worker would send back, written down
 * so that nothing has to be worked out while the page plays. `made` is the
 * fingerprint of what they were chosen for (see fingerprint()): once that
 * changes, the table is left alone and the phases are worked out live, as
 * they are at any other sample rate.
 */
const STRIKE_TABLE: Partial<Record<number, { made: string; steps: string }>> = {
  44100: {
    made: "i2e1so",
    steps: `
      66153648 48610626 35447006 28603353 42340331 08176711 33481149 34232327 08693426 29012251
      30153648 23290626 37421034 18441403 28064927 66153648 10610726 60447106 53603453 30340532
      08176949 32484149 33231027 07696026 29014951 64153648 47280626 65421135 07646158 13153648
      69570657 59610626 33065146 59447006 36272100 38603353 31132757 18340331 68340047 62176648
      70554201 31481149 47156762 30232327 22306263 07693426 64511954 29022252 07153648 41570657
      17290526 12425146 17420935 25643653 19451303 28143752 30064927 28183768 69625914 49153648
      70560657 27610726 38055147 51447106 03262101 47603453 02122758 21340431 39330048 62166811
      71544202 30484149 04156762 31231027 49306263 08696026 19141954 29024952 12153648 40570657
      24280526 42425147 24411035 43643754 06646158 02090253 06414103 12271564 55452954 03684544
      70520235 64400524 53120950 59182600 45541117 23025553 07707032 65530235 58335100 37561439
      04176151 04157030 71530235 64400527 56120952 50172501 06541117 22025553 07707032
    `,
  },
  48000: {
    made: "7p8jze",
    steps: `
      33684605 67672107 29692433 64666937 65654438 23674764 51046508 38065710 66093843 55444052
      26684606 68672110 32612738 07550103 11492457 33684605 39672106 67692432 26666936 62654436
      14674762 19042708 40062110 66110143 54446752 29684605 70672109 71612737 15066502 29684605
      59442411 62672107 08114823 71692433 70623436 27666937 20345748 20654438 10010960 18674764
      01526701 54046508 53694450 39065710 31041628 68093843 49115826 58443152 34684607 20432411
      02672111 62104823 07612740 65416155 09550104 63446823 11492457 47646332 00332066 31684605
      60442411 31672106 40094823 60692432 48603436 17666936 35325748 23654438 14710960 19674764
      00496701 21042708 54694450 00052110 32041628 69430243 49115860 58046752 29684607 27442411
      62662111 71114823 68592739 41425955 15066502 07580129 54117126 12356769 18184463 02563156
      30381356 33292352 66634630 33327034 49564063 02472363 47714022 57371357 43652719 62275016
      17564954 66563518 34371357 33292352 67634630 34316934 16564063 02472363 33714026
    `,
  },
  88200: {
    made: "1hzylpx",
    steps: `
      11262828 23525661 33066069 45321625 57584458 67124866 27230554 49491037 51187113 67701861
      10262828 23525660 71243162 44265155 70315726 11262828 23525661 33066069 45321625 57584559
      67124867 28233854 50480337 52172314 51704143 11262828 23525660 70243262 33080630 11262828
      41512560 23525661 10301346 33066069 15442651 45321625 56235139 57584558 26013925 67124866
      31155230 27230354 21502355 49490937 41265040 51187014 28024308 67711843 10262828 41512460
      23525660 10024946 71243161 67576305 45265255 53410036 34315726 46464458 49323007 11262828
      40502560 23525661 09285045 34066069 14426250 45321625 55211538 57584557 25710324 67124966
      30131629 28233854 21502356 14490337 41264941 21182212 28024109 20713926 10262828 41512560
      22525660 10025046 69243261 65566305 33080631 58625339 07590537 53480112 04331827 59131936
      38432129 35466956 31222943 28162761 63435249 04134113 69626700 41442128 10634355 09296008
      63435245 60244802 38442128 35476956 31232943 29162760 63425249 03134113 69606700
    `,
  },
  96000: {
    made: "1xj3x3t",
    steps: `
      55396413 38095654 20125121 02174234 57203402 38232941 24101045 51162355 26592223 37300120
      55406413 38095354 24201667 41584307 53656402 55396314 38105554 19135021 01514134 56253402
      01282941 24111044 51172254 25602122 37310019 55396413 38095354 24191767 47186540 55396413
      29006320 38095654 58016337 19125121 45045735 01174234 44044855 56203503 25054800 38233042
      14084270 25101045 06396354 51162355 13025369 26592223 57462008 37300120 55406413 29016319
      38095355 24026236 24201668 31390770 40584208 51045564 53656402 60542400 43461929 55396314
      66016221 38115654 52026237 20145121 42055635 02524334 40054755 57233503 21064700 39263042
      10094170 24111044 06396354 51162354 13025369 27592222 57462007 37300119 55406413 29006319
      38095355 63016336 24201668 03381451 47186540 53544353 26631606 29125213 19524763 25112302
      68006565 18293649 39617127 45093806 15196915 56284203 36593835 67006565 17696055 05353854
      14186916 09051148 67006565 18293649 38617127 45093806 15196915 56284203 36603736
    `,
  },
  176400: {
    made: "pm2fi3",
    steps: `
      09301248 19596021 63172617 00470164 09044637 53331033 51493467 37267022 35222109 33353630
      08294648 19175821 64431809 32673662 39265220 10301248 19596021 63162617 01470164 09034536
      53321032 52483467 38257022 37222209 34353730 08294648 18171921 62435043 62025516 09301248
      34191263 19596021 44452554 63162617 16096270 00460164 47300161 09024537 60561353 53321033
      32205069 50493367 25371424 35256922 25012750 34222009 15370552 31353530 08294648 36181263
      18171921 47392419 64445009 18072723 33686562 69662623 39265220 51122242 29700530 10301248
      32191263 19596021 44462455 63172617 17096171 71470164 48300062 08044637 60561254 52341133
      32204970 52483467 25371424 38257021 25012750 04562108 15370552 38163629 08294648 36191263
      18171921 47412318 63435042 18092723 62025515 52567169 60022848 02130459 69277032 69447118
      31161208 19665925 48584551 26432228 18692055 00152441 24446554 30201208 62472413 64113729
      17322019 52380671 31151208 19665925 47584551 26452127 18692055 00162441 24446553
    `,
  },
  192000: {
    made: "16c7623",
    steps: `
      20661500 66613071 14241115 60182615 12124115 31472231 36606813 03456525 63233018 14697031
      20651500 66593136 48504930 13463226 11303133 20661500 66613071 14241115 30172615 43114114
      62462231 36606813 03456525 63232918 10696832 20651500 66603137 22520931 31282836 20661500
      52011659 66613071 21713347 14241115 22660945 60182615 03662432 12124115 45644119 31472232
      46591717 37596813 55467014 04446525 23196826 64233017 26696443 14686931 20651600 40011560
      66603236 23713340 48515029 05353204 13473325 63006352 11303133 63554343 18103213 20661500
      50001758 66613071 20693444 14241116 21651042 60172616 02652629 11114116 43634317 30462232
      44581915 36606813 55467014 03466425 23186826 62252916 26686343 14706829 20651600 41011560
      66603237 23703340 23510931 07353203 31282836 27386805 31320462 41673244 59226119 10631766
      49705429 53034556 53034966 13090330 00343270 49116564 03284621 48705434 17633856 21066038
      32336970 42484154 49705434 53034556 53044966 10080309 00343270 50116664 02284521
    `,
  },
};

/** Where a music box tine sits between the ears: a tiny stereo spread by pitch, like the comb of a music box. */
function boxPan(midi: number): number {
  return clamp((midi - 81) / 36, -0.22, 0.22);
}

/**
 * A fingerprint of what start phases are chosen for: every music box note
 * (line, pitch, time, length, level, release and place between the ears; for
 * those struck again, the envelope of each partial, damper and all), the
 * partials' ratios and levels, the lead's send to the room, and the room
 * itself, by the energy of each 50 ms of the first 400 ms of each channel of
 * its impulse response (every 8th sample), to three figures. That tells any
 * change to how the room is made, while the last bits by which Math.exp()
 * may differ between browsers never show. How box() shapes a strike (its
 * 2 ms attack, the run-up in silence) is not in it: a change there calls for
 * a new table.
 */
function fingerprint(events: readonly Ev[], ir: readonly Float32Array[], sr: number): string {
  // FNV-1a over whole numbers: each quantity rounded (a note's time and length to 0.1 ms, its level to a
  // thousandth, its place to 0.0001, the envelopes and constants to a millionth, the room's energies to
  // three figures) and fed in as one 32-bit word. Formatting the numbers as text, and reading every
  // sample of the room, made the first call (before the browser has optimized it) two to three times as
  // long, several ms of the engine's construction.
  let h = 0x811c9dc5;
  const mix = (x: number) => {
    h = Math.imul(h ^ (Number.isFinite(x) ? Math.round(x) : -1), 0x01000193);
  };
  for (const x of [...RATIOS, ...PARTIALS, DAMP_EARLY, DAMP_TAU, SEND.lead]) mix(x * 1e6);
  for (const e of events) {
    if (e.kind !== "box") continue;
    mix(e.voice.charCodeAt(0));
    mix(e.midi);
    mix(e.t * 1e4);
    mix(e.dur * 1e4);
    mix(e.vel * 1e3);
    mix((e.rel ?? -1) * 1e4);
    mix(boxPan(e.midi) * 1e4);
    if (e.prev) {
      for (let k = 0; k < RATIOS.length; k++) {
        const s = tine(e, k);
        mix(s.tau * 1e6);
        mix(s.rel * 1e6);
        mix(s.end * 1e6);
        mix(s.damp * 1e6);
      }
    }
  }
  const block = Math.round(0.05 * sr);
  for (const ch of ir) {
    for (let b = 0; b < 8; b++) {
      let sum = 0;
      for (let i = b * block; i < (b + 1) * block; i += 8) sum += ch[i] * ch[i];
      const exp = Math.floor(Math.log10(sum));
      mix(exp);
      mix(Math.round(sum * 10 ** (2 - exp)));
    }
  }
  return (h >>> 0).toString(36);
}

/** The start phases (radians, by partial) of the re-struck tines among these events, if STRIKE_TABLE holds them for these events and this room. */
function tabledPhases(events: readonly Ev[], ir: readonly Float32Array[], sr: number): Map<Ev, number[]> | null {
  const table = STRIKE_TABLE[sr];
  if (!table || table.made !== fingerprint(events, ir, sr)) return null;
  const tines = events.filter((e) => e.prev);
  const groups = table.steps.trim().split(/\s+/);
  if (groups.length !== tines.length || groups.some((g) => g.length !== 2 * RATIOS.length)) return null;
  return new Map(tines.map((e, i) => [e, RATIOS.map((_, k) => (Number(groups[i].slice(2 * k, 2 * k + 2)) * Math.PI) / 36)]));
}

/**
 * Works out the start phases of re-struck tines at a sample rate STRIKE_TABLE does not cover (see
 * CarolEngine.strikePhases()), for the engine itself or in the worker it starts (see
 * CarolEngine.startWorker() and serveTuner()).
 */
class Tuner {
  /** the partials worked out so far of tines begun step by step (see CarolEngine.plan()) */
  readonly begun = new Map<Ev, number[]>();
  /** how long the impulse response rings, in seconds */
  private readonly irSeconds: number;

  constructor(
    /** the impulse response's two channels, as sounding() reads them */
    private readonly ir: Float32Array[],
    private readonly sr: number,
    /** start phases worked out so far */
    readonly strikes = new Map<Ev, number[]>(),
  ) {
    this.irSeconds = ir[0].length / sr;
  }

  /** How many partials of a note sound at this sample rate (box() leaves out any above 0.45 of it). */
  partialsOf(e: Ev): number {
    let k = 0;
    while (k < RATIOS.length && hz(e.midi) * RATIOS[k] <= this.sr * 0.45) k++;
    return k;
  }

  /** The start phases of a re-struck tine, worked out now if need be (and first any missing of its run's). */
  strikePhases(e: Ev): number[] {
    const run: Ev[] = [];
    for (let n: Ev | undefined = e; n?.prev && !this.strikes.has(n); n = n.prev) run.unshift(n);
    for (const n of run) {
      const done = this.begun.get(n) ?? [];
      while (done.length < this.partialsOf(n)) done.push(drain(this.partialPhase(n, done.length)));
      this.begun.delete(n);
      this.strikes.set(n, done);
    }
    return this.strikes.get(e)!;
  }

  /**
   * The phase partial k of a re-struck tine starts in (see CarolEngine.strikePhases()); the strikes before
   * it in its run must have theirs already. At each instant of LISTEN, in each ear, the new note is set
   * against the same note struck fresh: an attack instant more than ATTACK_TOL dB off counts the square of
   * the excess (an attack that comes out several dB too loud in one ear is the most audible miss there
   * is), and any instant more than FLOOR dB down counts FLOOR_WEIGHT per dB. If the tine still rings when
   * the next note of its line starts (after), the phase also sets where the two beat, and that note, heard
   * through the ear's band at its own pitch, counts the dB by which the lowest point of each of its
   * STRETCHES sinks more than NEXT_SLACK under the same stretch with the damper alone (every start phase
   * 0): the beat takes its troughs wherever the phase puts them, and only how deep they fall can be
   * helped. The phase with the least sum wins, of 72 steps (a thousandth of the attack's squared levels
   * breaks ties).
   */
  *partialPhase(e: Ev, k: number): Generator<void, number> {
    const sr = this.sr;
    // the new note, then the strikes before it in its run that the room still echoes
    const notes = [e];
    for (let n = e.prev; n && e.t - n.t < this.irSeconds; n = n.prev) notes.push(n);
    // the next note of the line, when this partial of it sounds (box() leaves out any above 0.45 of the rate)
    const x = e.after && hz(e.after.midi) * RATIOS[k] <= sr * 0.45 ? e.after : undefined;
    // seconds after the new strike: its own LISTEN instants, then the next note's
    const instants = LISTEN.map((ms) => ms / 1000);
    if (x) for (const ms of LISTEN) instants.push(x.t - e.t + ms / 1000);
    const asks: [Ev, number][] = [];
    for (const t of instants) for (const n of notes) asks.push([n, e.t - n.t + t]);
    const heard = yield* sounding(asks, k, this.ir, sr);
    const fresh = x ? yield* sounding(LISTEN.map((ms): [Ev, number] => [x, ms / 1000]), k, this.ir, sr) : [];
    yield;
    return yield* this.choose(e, k, notes, heard, x, fresh);
  }

  /**
   * partialPhase()'s judgement, once the model has heard the run at each instant (and the next note struck
   * fresh). It goes in steps too: the first few times it ran on the main thread at 44.1 kHz (headless
   * Chromium, 1x, before STRIKE_TABLE took that rate over), before the browser had optimized it, the whole
   * of it took up to 5.4 ms, and a slice that ran into it went on to 10 ms.
   */
  private *choose(e: Ev, k: number, notes: Ev[], heard: number[][], x: Ev | undefined, fresh: number[][]): Generator<void, number> {
    const N = notes.length;
    const G = LISTEN.length;
    const w = 2 * Math.PI * hz(e.midi) * RATIOS[k];
    const instants = heard.length / N;
    // How far each earlier strike's partial runs ahead of the new one's: as it was struck, and with the
    // damper alone (every start phase 0), which the next note is measured against.
    const turns = notes.map((n) => {
      const lag = w * (e.t - n.t);
      const own = n !== e && n.prev ? this.strikes.get(n)![k] : 0;
      return [Math.cos(lag + own), Math.sin(lag + own), Math.cos(lag), Math.sin(lag)];
    });
    // At each instant, in each ear ([re, im] for the left, then the right): the new note's part (a), which
    // the phase turns, and the earlier strikes' (b, and b0 with the damper alone), in its own phase.
    const a = new Float64Array(4 * instants);
    const b = new Float64Array(4 * instants);
    const b0 = new Float64Array(4 * instants);
    for (let i = 0; i < instants; i++) {
      for (let y = 0; y < 4; y++) a[4 * i + y] = heard[i * N][y];
      for (let m = 1; m < N; m++) {
        const h = heard[i * N + m];
        const [c, q, c0, q0] = turns[m];
        for (let y = 0; y < 4; y += 2) {
          const j = 4 * i + y;
          b[j] += h[y] * c - h[y + 1] * q;
          b[j + 1] += h[y] * q + h[y + 1] * c;
          b0[j] += h[y] * c0 - h[y + 1] * q0;
          b0[j + 1] += h[y] * q0 + h[y + 1] * c0;
        }
      }
    }
    // A term is one ear at one instant, where the phase p gives the power |A e^(jp) + B|^2 against a fresh
    // strike's |F|^2. That is P + Re(Q e^(jp)), with P = (|A|^2 + |B|^2) / |F|^2 and Q = 2 A B* / |F|^2,
    // three numbers kept in a row. The new note against itself struck fresh (F = A), at each instant...
    const term = (out: Float64Array, i: number, ar: number, ai: number, br: number, bi: number, fr: number, fi: number) => {
      const f2 = fr * fr + fi * fi;
      out[3 * i] = (ar * ar + ai * ai + br * br + bi * bi) / f2;
      out[3 * i + 1] = (2 * (ar * br + ai * bi)) / f2;
      out[3 * i + 2] = (2 * (ai * br - ar * bi)) / f2;
    };
    const own = new Float64Array(6 * G);
    for (let i = 0; i < 2 * G; i++) term(own, i, a[2 * i], a[2 * i + 1], b[2 * i], b[2 * i + 1], a[2 * i], a[2 * i + 1]);
    yield;
    // ...and the note after it, which starts while this one rings and hears it through the ear's band at
    // its own pitch, turning against it at the difference of the two frequencies: every ms from 2 to 235,
    // the parts drawn straight between the LISTEN instants either side (they change slowly) and the turn
    // exact. Each stretch's lowest point with the damper alone sets how low it may go (need, in dB).
    const next = new Float64Array(x ? 6 * 234 : 0);
    const need: number[] = [];
    if (x) {
      const wx = 2 * Math.PI * hz(x.midi) * RATIOS[k];
      const band = Math.exp(-(((w - wx) * EAR) ** 2) / 2);
      const alone = new Float64Array(2 * 234);
      let g = 0;
      for (let ms = 2; ms <= 235; ms++) {
        if (ms % 80 === 0) yield;
        while (g < G - 2 && LISTEN[g + 1] < ms) g++;
        const u = (ms - LISTEN[g]) / (LISTEN[g + 1] - LISTEN[g]);
        const turn = w * (x.t - e.t) + ((w - wx) * ms) / 1000;
        const tc = band * Math.cos(turn);
        const ts = band * Math.sin(turn);
        for (let y = 0; y < 4; y += 2) {
          const j = 4 * (G + g) + y;
          const mix = (v: Float64Array, d: number) => v[j + d] * (1 - u) + v[j + 4 + d] * u;
          const [ar, ai, br, bi, cr, ci] = [mix(a, 0), mix(a, 1), mix(b, 0), mix(b, 1), mix(b0, 0), mix(b0, 1)];
          const fr = fresh[g][y] * (1 - u) + fresh[g + 1][y] * u;
          const fi = fresh[g][y + 1] * (1 - u) + fresh[g + 1][y + 1] * u;
          const i = 2 * (ms - 2) + y / 2;
          const tr = ar * tc - ai * ts;
          const ti = ar * ts + ai * tc;
          term(next, i, tr, ti, fr + br * tc - bi * ts, fi + br * ts + bi * tc, fr, fi);
          const zr = tr + fr + cr * tc - ci * ts;
          const zi = ti + fi + cr * ts + ci * tc;
          alone[i] = (zr * zr + zi * zi) / (fr * fr + fi * fi);
        }
      }
      for (const [lo, hi] of STRETCHES)
        for (let ear = 0; ear < 2; ear++) {
          let low = Infinity;
          for (let ms = lo; ms < hi; ms++) low = Math.min(low, alone[2 * (ms - 2) + ear]);
          need.push(Math.min(0, 10 * Math.log10(low)) - NEXT_SLACK);
        }
    }
    const attack = ATTACK.map((ms) => LISTEN.indexOf(ms));
    const floor = Math.pow(10, FLOOR / 10);
    const db = (r: number) => 10 * Math.log10(Math.max(r, 1e-12));
    let best = 0;
    let least = Infinity;
    for (let step = 0; step < 72; step++) {
      const phi = (step * Math.PI) / 36;
      const c = Math.cos(phi);
      const q = Math.sin(phi);
      let cost = 0;
      for (const g of attack)
        for (let ear = 0; ear < 2; ear++) {
          const i = 2 * g + ear;
          const d = db(own[3 * i] + own[3 * i + 1] * c - own[3 * i + 2] * q);
          cost += Math.max(0, Math.abs(d) - ATTACK_TOL) ** 2 + 1e-3 * d * d;
        }
      for (let i = 0; i < 2 * G; i++) {
        const r = own[3 * i] + own[3 * i + 1] * c - own[3 * i + 2] * q;
        if (r < floor) cost += FLOOR_WEIGHT * (FLOOR - db(r));
      }
      for (let s = 0; s < need.length; s++) {
        const [lo, hi] = STRETCHES[s >> 1];
        let low = Infinity;
        for (let ms = lo; ms < hi; ms++) {
          const i = 2 * (ms - 2) + (s & 1);
          low = Math.min(low, next[3 * i] + next[3 * i + 1] * c - next[3 * i + 2] * q);
        }
        cost += Math.max(0, need[s] - db(low));
      }
      if (cost < least) {
        least = cost;
        best = phi;
      }
      if (step % 12 === 11) yield;
    }
    return best;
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
  /** start phases of re-struck tines, from STRIKE_TABLE or worked out once per context (the impulse response depends on its sample rate) */
  private readonly strikes = new Map<Ev, number[]>();
  /** STRIKE_TABLE held every start phase this context needs (see strikePhases()) */
  private readonly tabled: boolean;
  /** the impulse response's two channels, as sounding() reads them */
  private readonly irData: Float32Array[];
  /** works the start phases out where STRIKE_TABLE has none (see strikePhases()), here or in the worker's copy of it (see startWorker()) */
  private readonly tuner: Tuner;
  /** an offline render works a start phase out when a note needs it; a live context never does (see plan()) */
  private readonly offline: boolean;
  /** the re-struck tines, in the order STRIKE_TABLE lists them and the worker numbers them */
  private readonly restruck = this.arr.events.filter((e) => e.prev);
  /**
   * The start phases a live context still has to work out: the re-struck tines in the order they will be
   * needed, and what works them out: a worker (see startWorker()), or else slices of this thread's idle
   * time, with how to call off the one waiting for it (null: none waits).
   */
  private queue: Ev[] = [];
  private worker: Worker | null = null;
  private idle: (() => void) | null = null;
  /** when the worker was started (performance.now()), and how long it took to send start phases back (ms) */
  private workerFrom = 0;
  private workerUp: number | null = null;
  /** seconds the worker has owed start phases without sending any, over the ticks since its last answer (see WORKER_WAIT) */
  private workerQuiet = 0;
  /** the re-struck tines the current play-through's first notes need, which its first tick waits for (see play()) */
  private needed: Ev[] = [];
  /** the partial plan() is working out, step by step (null: none under way) */
  private work: { e: Ev; steps: Generator<void, number> } | null = null;
  /** re-struck tines struck at phase 0 because their start phases were not worked out yet, or were placed too late to start in them (see box()) (for tests) */
  private unphased = 0;
  /** of those, the ones placed too late, after a stall (see box()) */
  private unphasedLate = 0;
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
    this.irData = [this.ir.getChannelData(0), this.ir.getChannelData(1)];
    this.tuner = new Tuner(this.irData, ctx.sampleRate, this.strikes);
    this.noise = whiteNoise(ctx);
    this.offline = "startRendering" in ctx;
    const table = tabledPhases(this.arr.events, this.irData, ctx.sampleRate);
    this.tabled = table !== null;
    if (table) for (const [e, phases] of table) this.strikes.set(e, phases);
    else if (!this.offline) {
      this.planFrom(0);
      if (!this.startWorker()) this.schedulePlan();
    }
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
   * Whatever must be ready before the first notes holds the first tick back
   * the same way, and the start just moves: here, the start phases of the
   * re-struck tines that the first placement can reach (MAX_AHEAD from the
   * bar line we come in on). At the rates STRIKE_TABLE covers (44.1, 48,
   * 88.2, 96, 176.4 and 192 kHz) they are all known before the first play()
   * (see strikePhases()), and nothing waits. At any other rate they go to
   * the head of the queue (see plan() and startWorker()); the rest are not
   * waited for, and one placed before its phases are in is struck at phase
   * 0 (see phasesFor()). From the top the first re-struck tine is 4.2 s
   * in, beyond the first placement, so nothing is waited for there; but once
   * the start has moved, the horizon is MAX_AHEAD (see tick()), and the tick
   * that places that tine can come 1.2 s after the new start, which on a busy
   * page is sooner than the worker's first answers get through (see
   * startWorker()).
   */
  play(fadeIn: number) {
    if (this.session) return;
    this.session = new Session(this.ctx, this.ir, this.input);
    this.entry = this.stoppedAt === null ? 0 : this.nextBar(this.stoppedAt);
    this.fadeIn = fadeIn;
    this.fresh = true;
    this.entries.push({ at: 0, pos: this.entry });
    if (this.entries.length > 20) this.entries.shift();
    this.planFrom(this.entry);
    const reach = this.entry + MAX_AHEAD;
    this.needed = this.queue.filter((e) => (e.t >= this.entry && e.t < reach) || e.t < reach - this.arr.length);
    if (this.worker) this.worker.postMessage({ order: this.order() } satisfies TunerAsk);
    else {
      // the slice waiting for an idle moment gives way to slices back to back, for as long as these wait
      this.idle?.();
      this.idle = null;
      this.schedulePlan();
    }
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
    this.worker?.terminate();
    this.worker = null;
    this.idle?.();
    this.idle = null;
    this.queue = [];
    this.work = null;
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
      unphased: this.unphased,
      unphasedLate: this.unphasedLate,
      phases: this.tabled ? "table" : "worked out live",
      phasesLeft: this.queue.length,
      worker: this.worker ? (this.workerUp === null ? "starting" : `up after ${Math.round(this.workerUp)} ms`) : "none",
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
    // a worker that owes start phases and has gone quiet is given up on (see WORKER_WAIT); a late tick
    // counts for no more than 0.1 s of its silence, as its answers may have waited behind the same stall
    if (this.worker && this.queue.length) {
      this.workerQuiet += Math.min(gap, 0.1);
      if (this.workerQuiet > WORKER_WAIT) this.dropWorker();
    }
    if (this.fresh) {
      // the first notes wait for the start phases they need (see play()), worked out here meanwhile if
      // there is no worker to do it
      if (this.waiting()) {
        if (!this.worker) this.plan(PHASE_SLICE);
        return;
      }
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
   * Queues the start phases still to be worked out, the tines from loop position `from` on first (and
   * round the loop back to it), each after the strikes before it in its run, whose phases it needs.
   */
  private planFrom(from: number) {
    const all = this.restruck;
    const queue: Ev[] = [];
    const queued = new Set<Ev>();
    const add = (e: Ev) => {
      if (queued.has(e) || this.strikes.has(e)) return;
      if (e.prev?.prev) add(e.prev);
      queued.add(e);
      queue.push(e);
    };
    const first = firstAt(all, from);
    for (let i = 0; i < all.length; i++) add(all[(first + i) % all.length]);
    this.queue = queue;
  }

  /** The current play-through's first notes are still waiting for start phases (see play()). */
  private waiting(): boolean {
    return this.fresh && this.session !== null && this.needed.some((e) => !this.strikes.has(e));
  }

  /**
   * Has plan() run whenever the main thread is idle, or every 50 ms at the least, until the queue is
   * empty; while the first notes of a play-through wait (see play()), slice after slice instead, each a
   * task of its own, so the page still gets its turn in between.
   */
  private schedulePlan() {
    if (this.worker || this.idle || !this.queue.length) return;
    const run = (deadline?: IdleDeadline) => {
      this.idle = null;
      this.plan(deadline && !deadline.didTimeout ? Math.min(PHASE_SLICE, deadline.timeRemaining()) : PHASE_SLICE);
      this.schedulePlan();
    };
    if (this.waiting() && typeof MessageChannel === "function") {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        run();
      };
      channel.port2.postMessage(null);
      this.idle = () => channel.port1.close();
    } else if (typeof requestIdleCallback === "function") {
      const id = requestIdleCallback(run, { timeout: 50 });
      this.idle = () => cancelIdleCallback(id);
    } else {
      const id = setTimeout(run, 0);
      this.idle = () => clearTimeout(id);
    }
  }

  /**
   * Works out queued start phases for `budget` ms, one partial of one tine at a time, step by step (see
   * Tuner.partialPhase()): a partial left unfinished when the time is up goes on in the next slice.
   */
  private plan(budget: number) {
    const stop = performance.now() + budget;
    for (;;) {
      if (!this.work) {
        const e = this.queue[0];
        if (!e) return;
        this.work = { e, steps: this.tuner.partialPhase(e, this.tuner.begun.get(e)?.length ?? 0) };
      }
      const { e, steps } = this.work;
      let step = steps.next();
      while (!step.done && performance.now() < stop) step = steps.next();
      if (!step.done) return;
      this.work = null;
      const done = this.tuner.begun.get(e) ?? [];
      done.push(step.value);
      if (done.length < this.tuner.partialsOf(e)) this.tuner.begun.set(e, done);
      else {
        this.tuner.begun.delete(e);
        this.strikes.set(e, done);
        // the head of the queue, unless play() put other tines first while this one was under way
        const at = this.queue.indexOf(e);
        if (at >= 0) this.queue.splice(at, 1);
      }
      if (performance.now() >= stop) return;
    }
  }

  /**
   * The start phases of a re-struck tine. STRIKE_TABLE holds them at 44.1, 48, 88.2, 96, 176.4 and 192 kHz; at
   * any other rate they are worked out here (and first any missing of the strikes before it in its run) on a
   * model (Tuner.partialPhase(), sounding()) that hears the new note and the run of strikes before it at its
   * pitch in its own line (prev, back as far as the impulse response reaches), each with its envelope, the
   * phases it started in and the room's echo of it, and the next note of the line (after) struck fresh. The
   * table holds the model's own choice at 88.2 kHz and up, and for the partials above the fundamental at 44.1
   * and 48 kHz, where the fundamentals were chosen on renders.
   *
   * How they were judged. Every music box note was rendered by itself, a re-struck tine's fundamental at three
   * phases, and those renders add up to the render of any choice of phases (the table's own renders agree with
   * that to 0.03 dB on every measure below), so any choice could be judged at once on the 109 re-struck notes,
   * the 42 notes right after one (with the run, the tine and that note, and again with every music box note at
   * either pitch in the 6 s before it) and the 154 other notes struck within 6 s of their pitch, in the other
   * line or across an A-B-A, which the model does not hear. Each is heard in either ear and in their sum (what
   * a phone's single speaker plays), as the level at its fundamental in a 1 and a 2 ms Gaussian window, every
   * 1 ms from 2 to 235 ms, against the same note struck alone. Its dip in each of three stretches (2 to 50, 50
   * to 120 and 120 to 235 ms) is the lowest of those levels, found on eight grids 1/8 ms apart and the median
   * of the eight kept; a note falls short where a dip is more than 3 dB under the better of no damper and the
   * damper alone (or under a fresh strike, if that is lower). A re-struck note's attack, at 4, 10 and 30 ms,
   * should be within 2 dB of a fresh strike at 44.1 kHz and 2.5 dB at 48 kHz; and no re-struck note, note
   * right after one or note coming back in an A-B-A should be more than 3 dB louder than a fresh strike, at
   * its attack or over its first 50 ms. Guards on top: on the notes after a re-struck tine and in an A-B-A,
   * the 5th percentile of the 2 ms level over 2 to 235 ms, and its share below -6 dB, no worse than the better
   * of no damper and the damper alone by more than 1.5 dB and 5 points, and no dip more than 3 dB deeper than
   * both; and on every note, no shortfall, attack or accent more than 1.5 dB further beyond its line than with
   * the engine at 3437745 (counted from the line where that one kept within it), nor, on the notes above, the
   * 5th percentile and share that much worse than with it.
   *
   * The choice: a broken guard counts ahead of everything else, by how far it is broken; within the guards, a
   * leximax over every shortfall, attack beyond its tolerance and accent alike, in 0.05 dB steps (the largest
   * as small as it can be, then the next, and so on, down to 0.5 dB inside its line). An accent the engine at
   * 3437745 did not have counts like any other: holding such accents to their line as a guard as well took
   * them up to 1.65 dB lower at 48 kHz (though one more note got one), and some attacks up to 1.05 dB nearer a
   * fresh strike, but left the G5 struck again at 59.766 s 5.3 dB short (0.78 dB now) and the A5 at 99.921 s
   * 4.8 dB short and 2.5 dB beyond its guard (4.0 and 1.7 dB now). Where a note is beyond a line from each of
   * three starting choices (the table's earlier phases, the model's and all zeros), only what lies beyond the
   * least it can reach on that line over the phases of the tines it hears counts (every phase of three tines
   * or fewer, else a descent from nine starts), so that what no phase can avoid is left as it is rather than
   * chased at the price of other notes. The search started from the phases the table had before: moves of one
   * tine at a time until none helped, then of pairs of tines, in rounds, taking between them the moves the
   * check below found, until it found none (one run held the guard above; the next started both from its end
   * and from its start without it, and kept the better); it is not exhaustive (a start from all zeros, after
   * its first descent, was worse than this one after its own). For every note still beyond a line, a check of
   * it alone over the phases of the tines it hears found how far it could get (every phase of three tines or
   * fewer, else a descent from twelve starts with moves of pairs) and the largest exception getting there
   * would create or deepen elsewhere, guards first (every phase of two tines or fewer, else a descent from
   * four starts and a round of pairs): at 44.1 kHz 6 of the 75 left (a note right after a re-struck tine
   * counted once for each way it is heard) are as low as their tines can make them and 69 cannot get lower
   * without a larger exception elsewhere, at 48 kHz 3 and 54 of 57, and the same holds of the largest other
   * exception of each note whose worst is a guard, with the guard kept no worse.
   *
   * What is left, from renders of the table's phases (each ear and the sum, either window). At 44.1 kHz the
   * attacks come out within -2.95..+3.95 dB of a fresh strike, 33 of them more than 2 dB off and two of those
   * by more than 1 dB more (the two G5s below); 10 re-struck notes fall short, by up to 0.68 dB, 9 of the
   * notes right after one by up to 3.01 dB (7 by up to 2.99 dB with every note at either pitch) and one other
   * note by 0.28 dB; 2 re-struck notes are more than 3 dB louder than a fresh strike, by up to 3.95 dB, and so
   * are 15 of the notes right after one (17), by up to 6.25 dB (7.47), where with every strike at phase 0,
   * with or without the damper, 22 (24) are: the tine before such a note, a step or so away, rings on in its
   * window. Guards stay broken on 5 notes, by up to 1.15 dB, all of them in the two G5-A5-G5 phrases below,
   * and accents the engine at 3437745 did not have are left on the two G5s struck again there and on the D6 at
   * 94.75 s (3.03 dB louder than a fresh strike). At 48 kHz the attacks come out within -4.08..+5.64 dB, 22 of
   * them more than 2.5 dB off and 8 of those by more than 1 dB more (by up to 3.14 dB: the two G5s below and
   * six other G5s struck again, at 44.06 to 59.77 and at 109.2 s); 13 re-struck notes fall short by up to
   * 1.04 dB, 6 of the notes right after one by up to 4.12 dB (7 by up to 3.45 dB) and no other note; 10
   * re-struck notes, 2 notes coming back in an A-B-A and 13 notes right after one (15) are more than 3 dB
   * louder than a fresh strike, by up to 5.64, 4.88 and 6.62 dB (8.05), where with the damper and every strike
   * at phase 0, 21, none and 17 (18) are. Guards stay broken on 6 notes, by up to 2.07 dB (and 1.62 points),
   * all in the two phrases below, and accents the engine at 3437745 did not have are left on the first G5
   * below (2.64 dB beyond the line) and on five other notes by up to 0.9 dB: the G5s at 44.53, 59.06, 59.53
   * and 59.77 s and the D5 at 125.18 s.
   *
   * The worst of it is in a phrase heard twice: a G5 struck again at 99.724 and at 118.671 s, the A5 right
   * after it, a step up, into which the tine still rings, and the G5 back again (A-B-A, at 100.118 and
   * 119.066 s). At 44.1 kHz the two G5s struck again come out 3.95 and 3.2 dB louder than a fresh strike (at
   * 350 and 355 degrees): 5 degrees earlier, where the previous table had the first, its A5 fell 4.5 dB short
   * with every note at either pitch (1.6 dB now), and 5 degrees later the G5 would be 4.2 dB louder and the G5
   * that comes back would sink further under the 5th percentile it had with the engine at 3437745 (2.6 dB
   * under it, against 2.2 dB now). At 48 kHz no phase brings the first G5's attack within 2.5 dB of a fresh
   * strike (0.25 dB beyond at best, at 265 degrees). Near there, at 245 and 250 degrees, it would be less than
   * 3 dB louder, but its A5 would dip 9.6 to 9.9 dB beyond its line (6.6 to 6.8 dB with every note at either
   * pitch), 12.6 to 12.9 dB deeper than with no damper or with the damper alone; the phases that keep the A5
   * within about 2.3 dB of its line (335 to 45 degrees) leave the G5's attack 3.1 to 19 dB beyond its
   * tolerance (335 to 10 degrees) or the G5 that comes back 2.9 to 16 dB short (15 to 45 degrees, its attack
   * still 1.1 to 2.8 dB beyond). At 150 degrees, the choice, the G5 comes out 5.6 dB louder than a fresh
   * strike (its attack 3.1 dB beyond the tolerance), its A5 4.0 dB short (2.7 dB) and the G5 that comes back
   * 4.65 dB louder; at 170 degrees the second G5 5.1 dB louder, its A5 4.1 dB short (3.5 dB) and the G5 that
   * comes back 4.9 dB louder. Those four G5s are the loudest of the re-struck notes and the notes coming back;
   * with both G5s struck again at 245 or 250 degrees they would drop to 2.9 and 3.6 dB louder, but the G5s
   * coming back would stay 4.5 to 5.1 dB louder and the A5s would dip 7.6 to 9.9 dB beyond their lines (6.6 to
   * 7.6 dB with every note at either pitch).
   *
   * Judged the same way, the model's own phases (the engine's before the table) left 8 re-struck notes short
   * at either rate (by up to 2.82 and 2.53 dB at 44.1 and 48 kHz), 18 and 8 of the notes right after one (by
   * up to 4.71 and 9.85 dB) and 2 and no other notes (3.39 dB), with the attacks within -2.77..+2.99 and
   * -2.45..+3.70 dB, none and 8 re-struck notes more than 3 dB louder than a fresh strike, and dips more than
   * 3 dB deeper than with no damper and with the damper alone on 17 and 9 of the notes after a re-struck tine
   * or in an A-B-A (2 at either rate now). The other rates play the model's phases and have not been judged;
   * nor has any other instrument, and in the whole mix they move these notes about: the guitar's strings come
   * in at gaps drawn afresh in every strum (see strum()), which turns their partials at a music box note's
   * pitch to any phase, so a sustaining note that shares a pitch with them comes out up to about 5 dB weaker
   * or louder than the music box alone from one play-through to the next, whatever its own phase, as it did
   * before any phase was chosen (over eight random sequences, 5.5 dB under to 4.2 dB over for the G5s at
   * 35.625, 52.5 and 59.531 s, against 3.7 under to 4.2 over with every strike at phase 0). Two builds
   * rendered with the same random sequence can thus differ by up to twice that on such a note.
   */
  private strikePhases(e: Ev): number[] {
    return this.tuner.strikePhases(e);
  }

  /**
   * At a sample rate STRIKE_TABLE does not cover, has a worker work the queued start phases out, off the
   * main thread, and post each tine's back as soon as it has them (see serveTuner(): the worker runs this
   * module too). A page that draws every frame can leave the main thread no idle time at all: in headless
   * Chromium, where this site's particles and snow took about a second a frame, every idle callback timed
   * out with no idle time to offer, the slices of plan() got 4 ms every 1 to 2 s, and in the first minute 86
   * re-struck tines went out at phase 0 while the start phases of 11 were worked out. These figures, and
   * those that follow, were taken at 44.1 kHz before the table, on a loaded four-core machine: they move
   * with its load, and the work grows with the sample rate (the room's echo is that many samples longer).
   * With the worker, on a real AudioContext in headless Chromium with nothing else on the page, its first
   * start phases were in about 0.05 to 0.1 s after it was started and all 109 within about 1.2 s (with the
   * page and the worker 4 and 6 times slower, about 0.13 to 0.85 s and all within 4.3 and 5.3 s), and no
   * re-struck tine went out at phase 0; starting it took the main thread about 1 ms (4 to 11 ms at 6 times
   * slower), and no task that took its answers used more than about 1.5 ms of it (about 6 ms at 6 times
   * slower). On the site's home page, with the particles and snow drawing as above, the main thread took the
   * first answers 3.3 to 5.9 s after starting the worker, by when the first notes of a play-through from the
   * top had been placed, and 2 to 5 of the first re-struck tines went out at phase 0 (3 to 10 with the page
   * 4 times slower), with the sound of the damper alone: at such rates, on such a page, that is how the
   * medley starts (and the tines after them were chosen against strikes that went out otherwise). At 32 kHz,
   * which the table does not cover, on the same page with the machine busier than for those figures, the first
   * answers came 5 to 15 s after the worker was started, and up to 6 of the first re-struck tines went out at
   * phase 0 for want of them (and up to 2 more, placed too late for their run-up: see box()), with the page at
   * full speed and 4 times slower alike. Once every tine is in, the worker is let go. Without workers, or once
   * this one fails (an error event: its script did not load, or it threw) or goes quiet (see WORKER_WAIT),
   * plan() does what is left, in idle slices: with the worker's script withheld, on the same page with nothing
   * else on it, all 109 were in about 4 s after the engine was made, no slice took more than about 5.5 ms of
   * the main thread, and no tine went out at phase 0. At 96 kHz, before it had a table, the slices took up to
   * about 6.3 ms; with a worker that answered once and then hung, or never answered, a play-through started
   * 45 s in, on a re-struck tine, began 3.2 to 3.5 s late (WORKER_WAIT, then the slices), and still no tine
   * went out at phase 0.
   */
  private startWorker(): boolean {
    const start = this.hooks.worker;
    if (!start || typeof Worker !== "function") return false;
    let worker: Worker;
    try {
      worker = start();
    } catch {
      return false;
    }
    worker.onmessage = ({ data }: MessageEvent<TunerReply>) => this.tuned(data);
    worker.onerror = () => (this.worker === worker ? this.dropWorker() : worker.terminate());
    const ir = this.irData.map((c) => c.slice());
    worker.postMessage({ sampleRate: this.ctx.sampleRate, ir, order: this.order() } satisfies TunerAsk, ir.map((c) => c.buffer));
    this.worker = worker;
    this.workerFrom = performance.now();
    this.workerQuiet = 0;
    return true;
  }

  /** Lets the worker go, once it has sent every start phase, or fails, or has gone quiet; plan() does whatever it left. */
  private dropWorker() {
    this.worker?.terminate();
    this.worker = null;
    this.schedulePlan();
  }

  /** The queue, by the worker's numbers for the re-struck tines. */
  private order(): number[] {
    return this.queue.map((e) => this.restruck.indexOf(e));
  }

  /** A re-struck tine's start phases, from the worker. */
  private tuned({ i, phases }: TunerReply) {
    this.workerUp ??= performance.now() - this.workerFrom;
    this.workerQuiet = 0;
    const e = this.restruck[i];
    this.strikes.set(e, phases);
    const at = this.queue.indexOf(e);
    if (at >= 0) this.queue.splice(at, 1);
    if (!this.queue.length) this.dropWorker();
  }

  /**
   * The start phases box() strikes a re-struck tine in. From STRIKE_TABLE they are all there from the
   * start; otherwise, offline they are worked out on the spot, and live only what has been worked out
   * ahead (by the worker, or plan()) is used, and a tine not reached yet is struck at phase 0 (the damper
   * alone) rather than late.
   */
  private phasesFor(e: Ev): number[] | undefined {
    const known = this.strikes.get(e);
    if (known || this.offline) return known ?? this.strikePhases(e);
    this.unphased++;
    return undefined;
  }

  /** A music box tine: a 2 ms strike, then each partial dies away, the upper ones (and higher notes) sooner. */
  private box(s: Session, e: Ev, at: number) {
    const ctx = this.ctx;
    const f = hz(e.midi);
    const level = LEVEL.box * e.vel;
    let phases = e.prev ? this.phasesFor(e) : undefined;
    // A partial runs up to its phase from up to one period before the strike. If that would be before
    // the block the audio thread may be rendering already (one block of 128 frames from currentTime on:
    // a note placed at the last moment after a stall), it would start at once in whatever phase that
    // makes, so the tine is struck at phase 0 instead, as one with no phases yet is.
    if (phases?.some((ph, k) => at - ph / (2 * Math.PI * f * RATIOS[k]) < ctx.currentTime + 128 / ctx.sampleRate)) {
      phases = undefined;
      this.unphased++;
      this.unphasedLate++;
    }
    const out = panner(ctx, boxPan(e.midi));
    out.connect(s.bus.lead);
    let live = 0;
    for (let k = 0; k < RATIOS.length; k++) {
      const fk = f * RATIOS[k];
      if (fk > ctx.sampleRate * 0.45) break;
      const { tau, rel, end, damp } = tine(e, k);
      const g = ctx.createGain();
      const p = g.gain;
      // a re-struck partial runs up to its phase in silence (a GainNode passes everything until told otherwise)
      const start = phases ? at - phases[k] / (2 * Math.PI * fk) : at;
      if (start < at) p.setValueAtTime(0, start);
      p.setValueAtTime(0, at);
      p.linearRampToValueAtTime(level * PARTIALS[k], at + 0.002);
      p.setTargetAtTime(0, at + 0.002, tau);
      p.setTargetAtTime(0, at + end, rel);
      if (damp < Infinity) p.setTargetAtTime(0, at + damp, DAMP_TAU);
      const osc = ctx.createOscillator();
      osc.frequency.value = fk;
      osc.connect(g).connect(out);
      osc.start(start);
      osc.stop(Math.max(at + 0.05, Math.min(at + 7 * tau, at + end + 7 * rel, at + damp + 7 * DAMP_TAU)));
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

// ─── The start-phase worker ───────────────────────────────────────────────

/** What CarolEngine sends its worker: the first message sets it up, any later one reorders what is left. */
interface TunerAsk {
  sampleRate?: number;
  ir?: Float32Array[];
  /** the re-struck tines to work out, by their index among them all, first needed first */
  order: number[];
}

/** What the worker sends back for each re-struck tine it has worked out. */
interface TunerReply {
  i: number;
  phases: number[];
}

/** The little of a dedicated worker's global scope that serveTuner() uses. */
export interface TunerScope {
  onmessage: ((m: MessageEvent<TunerAsk>) => void) | null;
  postMessage(reply: TunerReply): void;
}

/**
 * Answers CarolEngine.startWorker() in the worker it starts (on tuner.worker.ts): works out the start phases it
 * asks for, one tine a task, so that a new order (a play-through coming in at another bar) is read in
 * between, and posts each tine's back as soon as it has them.
 */
export function serveTuner(scope: TunerScope) {
  const restruck = arrangement().events.filter((e) => e.prev);
  const sent = new Set<Ev>();
  let tuner: Tuner | null = null;
  let order: number[] = [];
  let due = false;
  const next = new MessageChannel();
  const kick = () => {
    if (due || !order.length) return;
    due = true;
    next.port2.postMessage(null);
  };
  next.port1.onmessage = () => {
    due = false;
    const i = order.shift();
    if (i !== undefined && tuner) {
      const e = restruck[i];
      tuner.strikePhases(e);
      // a run's earlier strikes come first in any order, but one worked out on the way goes back too
      for (let n: Ev | undefined = e; n?.prev && !sent.has(n); n = n.prev) {
        sent.add(n);
        scope.postMessage({ i: restruck.indexOf(n), phases: tuner.strikes.get(n)! });
      }
    }
    kick();
  };
  scope.onmessage = ({ data }) => {
    if (data.ir && data.sampleRate) tuner = new Tuner(data.ir, data.sampleRate);
    order = data.order.slice();
    kick();
  };
}

