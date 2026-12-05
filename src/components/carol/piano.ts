/**
 * The carol's piano: one acoustic grand piano note per pitch, computed as
 * plain numbers into a Float32Array (no Web Audio, no DOM, no dependencies),
 * so the engine can fill one AudioBuffer per MIDI note once per context.
 *
 * It is modal synthesis of a struck stiff string: every partial is a few
 * decaying sinusoids, and every number comes from piano acoustics.
 *
 * - Stiff strings. Steel resists bending, so partial n sounds at
 *   n·f0·√(1 + B·n²), sharper the higher it is. B is 3.8e-4 at middle C and
 *   grows 2.5 times an octave into the treble, where strings are short and
 *   thick for their length. f0 is set so the fundamental itself sits in
 *   equal temperament (A4 = 440): the guitar and bass are tuned there too.
 * - The hammer strikes about 1/8 of the way along the string, so partials
 *   with a node near the strike point (the 8th, the 16th) are thin. Its
 *   felt and the string's own impedance tilt the spectrum down 6 dB an
 *   octave from about the fundamental, and the few milliseconds it stays on
 *   the string roll it off at 12 dB an octave above a few kHz, lower in the
 *   treble. Felt stiffens as it is squeezed (F ∝ x^p, p ≈ 2.5-3.5), so a
 *   harder blow is a shorter contact and a brighter note. A softer note is
 *   this spectrum with that roll-off moved down, which is exactly a high
 *   shelf: the engine applies it with a BiquadFilter (pianoShelf) instead
 *   of keeping a buffer per velocity.
 * - Three strings per note, a fraction of a cent to 2 cents apart (Weinreich,
 *   1977). Struck together they swing in phase and drive the bridge hard: the
 *   loud prompt sound, which dies fast. Their mistuning slowly turns that
 *   motion out of phase, which hardly moves the bridge and dies slowly: the
 *   aftersound, 10-16 dB down, with the slow beats of mistuned strings. So
 *   each partial is three modes: the in-phase one at the strings' mean pitch
 *   and two out-of-phase ones at the outer strings' pitches.
 * - Losses grow with frequency (air and the steel's internal friction:
 *   σ = b1 + b3·f²) and with pitch (shorter, lighter strings), and the
 *   in-phase mode also loses to the bridge. High partials die first, so the
 *   tone darkens as it fades, and high notes ring for less time.
 * - The knock. The hammer and the key also hit the instrument: a 5 ms burst
 *   of band-passed noise and the soundboard's lowest modes (a thump at
 *   70-190 Hz) sound under the string's attack, which itself rises over the
 *   1.5-3 ms the hammer stays on the string. It is much of what tells a
 *   piano from a music box, above all in the treble.
 *
 * Everything is seeded by the pitch, so a note is identical every time and
 * at every sample rate. Partials stop being computed once they are 90 dB
 * down, sit at most at 0.45 × the sample rate, and are turned by recursive
 * rotations rather than Math.sin, so a two-second note costs a few ms.
 *
 * What the engine needs:
 *   pianoLength(midi, sampleRate, hold?)  samples to allocate per pitch
 *   pianoInto(data, midi, sampleRate)     fills a buffer at once, or
 *   pianoJob(...).step(budgetMs)          in slices, without long tasks
 *   pianoGain(velocity)                   the note's gain
 *   pianoShelf(midi, velocity)            its high-shelf filter (null: none)
 *   pianoDamper(midi)                     the release time constant (0: no damper)
 */

// ─── Small helpers ────────────────────────────────────────────────────────

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);
const cents = (c: number) => Math.pow(2, c / 1200);
const dbToAmp = (db: number) => Math.pow(10, db / 20);

/** Octaves above middle C, the unit every register curve below is written in. */
const octave = (midi: number) => (clamp(midi, 21, 108) - 60) / 12;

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

/**
 * A fixed random number in [0, 1) for (pitch, partial, what): each partial's
 * irregularities do not depend on how many partials the sample rate allows
 * or on the order they are computed in.
 */
function hash01(a: number, b: number, c: number): number {
  let h = Math.imul(a + 0x9e37, 0x85ebca6b) ^ Math.imul(b + 0x7f4a, 0xc2b2ae35) ^ Math.imul(c + 0x1656, 0x27d4eb2f);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Milliseconds from a monotonic clock where there is one (browsers, Node), read lazily. */
function now(): number {
  const perf = (globalThis as unknown as { performance?: { now(): number } }).performance;
  return perf ? perf.now() : Date.now();
}

// ─── The instrument ───────────────────────────────────────────────────────

/** Notes are voiced and checked from C3 to E7; outside that the register curves are held at their ends. */
export const PIANO_LOW = 48;
export const PIANO_HIGH = 100;

/** Inharmonicity at middle C, and how much it grows an octave into the treble. */
const B_C4 = 3.8e-4;
const B_PER_OCTAVE = 2.5;

/** Where the hammer strikes, as a fraction of the speaking length. */
const STRIKE = 0.122;
/** The hammer is a few cm wide, so the strike point's notches are thin, not empty (about -16 dB). */
const HAMMER_WIDTH = 0.15;
/**
 * The hammer's contact low-pass (12 dB/octave above it): at full velocity
 * 4 kHz at middle C, a little lower each octave up. It moves down with a
 * softer blow, taken here in proportion to the velocity: the contact lasts
 * longer (∝ v^-(p-1)/(p+1), about v^-0.5) and its force pulse is rounder,
 * so a piano's upper partials lose some 15-20 dB against its fundamental
 * from ff to pp. It never falls far under the fundamental, because the
 * string throws the hammer off within about half a period.
 */
const CONTACT_HZ = 4000;
const CONTACT_PER_OCTAVE = -0.25;
const THROW_OFF = 1.2;

/** Loss rates (1/s, amplitude ∝ e^-σt): string at middle C, its growth with frequency (s), the bridge. */
const LOSS_C4 = 0.5;
const LOSS_F2 = 3e-7;
const BRIDGE_C4 = 1.3;
/** The aftersound starts this far under the prompt sound, ± half of AFTER_SPREAD_DB. */
const AFTER_DB = -15;
const AFTER_SPREAD_DB = 5;

/** Partials weaker than this (re the strongest) use two modes instead of three. */
const THIRD_STRING_DB = -30;
/** A mode is no longer computed once it is this far under the strongest partial. */
const FLOOR_DB = -90;
const MAX_PARTIALS = 80;
/** No partial above this fraction of the sample rate. */
const BAND = 0.45;

/** The longest buffer pianoLength() asks for, and the fade every buffer ends with. */
const MAX_SECONDS = 6;
const FADE = 0.05;

/**
 * Loudness: every pitch is scaled to the same K-weighted RMS over its first
 * 300 ms at full velocity, so the engine's level does not depend on the
 * register.
 */
const LOUD_WINDOW = 0.3;
const LOUD_RMS = 0.2;

/** Dampers cover the keys up to E6; from F6 up the strings ring on, as on a real grand. */
const TOP_DAMPER = 88;

interface Mode {
  hz: number;
  /** initial amplitude (signed: partials past a strike-point node swing the other way) */
  amp: number;
  /** 1/s: amplitude ∝ e^(-decay·t) */
  decay: number;
  /** radians at the strike (sine phase is 0) */
  phase: number;
}

export interface PianoPartial {
  n: number;
  /** the partial's frequency (the in-phase mode) */
  hz: number;
  /** its initial amplitude, all modes together */
  amp: number;
  modes: Mode[];
}

interface Knock {
  hz: number;
  q: number;
  amp: number;
  /** s: decay time constant of the burst */
  tau: number;
}

interface Design {
  sampleRate: number;
  partials: PianoPartial[];
  /** the soundboard's lowest modes, excited by the blow */
  thump: Mode[];
  knock: Knock;
  /** s: the hammer's contact, the attack's rise */
  rise: number;
  /** s: until the slowest mode is 60 dB under the strongest partial */
  natural: number;
  /** the strongest partial's amplitude */
  top: number;
  /** what the amplitudes were multiplied by for the loudness */
  scale: number;
}

export interface PianoOptions {
  /** 0..1: how hard the hammer strikes (default 1; the engine darkens softer notes with pianoShelf) */
  velocity?: number;
  /** for tests: only the strings or only the knock */
  parts?: "all" | "strings" | "knock";
}

export function inharmonicity(midi: number): number {
  return B_C4 * Math.pow(B_PER_OCTAVE, octave(midi));
}

/** The hammer's contact low-pass for this pitch and velocity, Hz. */
function contactHz(midi: number, velocity: number): number {
  const f = CONTACT_HZ * Math.pow(2, CONTACT_PER_OCTAVE * octave(midi)) * clamp(velocity, 0.05, 1);
  const floor = THROW_OFF * hz(midi);
  return Math.sqrt(f * f + floor * floor);
}

/** BS.1770's K-weighting shelf, near enough: +4 dB above about 1.5 kHz (power gain). */
function kWeight(f: number): number {
  const r = (f / 1500) * (f / 1500);
  return (1 + 2.512 * r) / (1 + r);
}

/** A partial's energy over [0, w], its modes taken as keeping their starting phases (their beats are slow). */
function energy(modes: Mode[], w: number): number {
  let e = 0;
  for (const p of modes) {
    for (const q of modes) {
      const d = p.decay + q.decay;
      e += (p.amp * q.amp * Math.cos(p.phase - q.phase) * (1 - Math.exp(-d * w))) / d;
    }
  }
  return e / 2;
}

function design(midi: number, sampleRate: number, velocity: number): Design {
  const key = Math.round(midi);
  const x = octave(midi);
  const f1 = hz(midi);
  const B = inharmonicity(midi);
  const f0 = f1 / Math.sqrt(1 + B);
  const limit = BAND * sampleRate;
  const strike = STRIKE - 0.01 * clamp(x - 2, 0, 1.5);
  const width = Math.sqrt(1 + HAMMER_WIDTH * HAMMER_WIDTH);
  // the felt's knee: about the fundamental in the middle, under it in the treble
  const fa = f1 * 1.1 * Math.pow(2, -0.33 * x);
  const fc = contactHz(midi, velocity);

  // Three strings, the outer two `spread` cents apart. The out-of-phase
  // motion is shared unevenly between two modes (share q to the flatter
  // one), which sit either side of the true pitch so that their power-
  // weighted pitch is the true one: the aftersound is as much in tune as
  // the prompt sound. The uneven share keeps their beat gentle (4-8 dB).
  const spread = 0.5 + 1.3 * hash01(key, 0, 1);
  const q = 0.7 + 0.12 * hash01(key, 0, 2);
  const power = q * q + (1 - q) * (1 - q);
  const flat = cents((-spread * (1 - q) * (1 - q)) / power);
  const sharp = cents((spread * q * q) / power);

  const b1 = LOSS_C4 * Math.pow(2, 0.65 * x);
  const bridge = BRIDGE_C4 * Math.pow(2, 0.5 * x);

  const raw: { n: number; f: number; amp: number; dA: number; dP: number; after: number; split: number; phase: number }[] = [];
  let top = 0;
  for (let n = 1; n <= MAX_PARTIALS; n++) {
    const f = n * f0 * Math.sqrt(1 + B * n * n);
    if (f * sharp > limit) break;
    const envelope = 1 / Math.sqrt(1 + (f / fa) * (f / fa)) / Math.sqrt(1 + Math.pow(f / fc, 4));
    if (n > 8 && envelope < top * dbToAmp(FLOOR_DB)) break;
    const s = Math.sin(Math.PI * n * strike);
    const comb = (Math.sign(s) * Math.sqrt(s * s + HAMMER_WIDTH * HAMMER_WIDTH)) / width;
    // the soundboard's uneven response: ±1.5 dB, fixed per partial
    const amp = comb * envelope * (1 + 0.35 * (hash01(key, n, 3) - 0.5));
    top = Math.max(top, Math.abs(amp));
    const dA = (b1 + LOSS_F2 * f * f) * (0.9 + 0.2 * hash01(key, n, 4));
    const dP = dA + bridge * (1 + f / 3000);
    const after = dbToAmp(AFTER_DB + AFTER_SPREAD_DB * (hash01(key, n, 5) - 0.5));
    // the two out-of-phase modes are not in step at the strike either, or
    // their slow beat would empty the aftersound of every note at the same moment
    raw.push({ n, f, amp, dA, dP, after, split: q + 0.06 * (hash01(key, n, 6) - 0.5), phase: Math.PI * (0.25 + 0.5 * hash01(key, n, 7)) });
  }

  const partials: PianoPartial[] = [];
  const third = top * dbToAmp(THIRD_STRING_DB);
  for (const r of raw) {
    const modes: Mode[] = [{ hz: r.f, amp: r.amp * (1 - r.after), decay: r.dP, phase: 0 }];
    if (Math.abs(r.amp) >= third) {
      modes.push({ hz: r.f * flat, amp: r.amp * r.after * r.split, decay: r.dA, phase: 0 });
      modes.push({ hz: r.f * sharp, amp: r.amp * r.after * (1 - r.split), decay: r.dA, phase: r.phase });
    } else {
      // a weak partial: one out-of-phase mode at the strings' mean pitch is enough
      modes.push({ hz: r.f, amp: r.amp * r.after, decay: r.dA, phase: r.phase });
    }
    partials.push({ n: r.n, hz: r.f, amp: r.amp, modes });
  }

  // The same loudness for every pitch, set at full velocity: a softer
  // blow keeps that scale and is quieter by its own spectrum (only the
  // tests render one; the engine takes the full-velocity buffer through
  // pianoGain and pianoShelf).
  if (velocity !== 1) {
    const full = design(midi, sampleRate, 1);
    scaleBy(partials, full.scale);
    return { ...full, partials, top: top * full.scale };
  }
  let e = 0;
  for (const p of partials) e += kWeight(p.hz) * energy(p.modes, LOUD_WINDOW);
  const scale = LOUD_RMS / Math.sqrt(e / LOUD_WINDOW || 1);
  scaleBy(partials, scale);
  top *= scale;

  // the knock and the thump, louder against the string tone as the notes rise
  const knockLevel = top * 0.27 * Math.pow(2, 0.05 * x);
  const knock: Knock = { hz: 1000 * Math.pow(2, 0.35 * x), q: 0.9, amp: knockLevel, tau: 0.006 * Math.pow(2, -0.2 * x) };
  const board = top * 0.095 * Math.pow(2, 0.08 * x);
  const thump: Mode[] = [
    { hz: 72 * (0.95 + 0.1 * hash01(key, 0, 8)), amp: board, decay: 1 / 0.035, phase: 0 },
    { hz: 118 * (0.95 + 0.1 * hash01(key, 0, 9)), amp: board * 0.8, decay: 1 / 0.025, phase: 0 },
    { hz: 185 * (0.95 + 0.1 * hash01(key, 0, 10)), amp: board * 0.55, decay: 1 / 0.016, phase: 0 },
  ];

  // the natural length: until the slowest mode is 60 dB under the strongest partial
  const quiet = top * dbToAmp(-60);
  let natural = 0;
  for (const p of partials) {
    for (const m of p.modes) {
      if (Math.abs(m.amp) > quiet) natural = Math.max(natural, Math.log(Math.abs(m.amp) / quiet) / m.decay);
    }
  }

  return { sampleRate, partials, thump, knock, rise: 0.003 * Math.pow(2, -0.3 * x), natural, top, scale };
}

function scaleBy(partials: PianoPartial[], k: number) {
  for (const p of partials) {
    p.amp *= k;
    for (const m of p.modes) m.amp *= k;
  }
}

// ─── Oscillators ──────────────────────────────────────────────────────────

/*
 * A decaying sinusoid is a complex phasor turned and shrunk by the same
 * factor every sample: z ← z·r·e^(iω), whose imaginary part starts at 0
 * (sine phase, so a note starts from silence). The state of each mode is
 * [re, im, r·cos ω, r·sin ω] in a Float64Array. One loop runs a partial's
 * modes together, so the buffer is read and written once per sample, not
 * once per mode.
 */

function osc1(d: Float32Array, i0: number, i1: number, st: Float64Array) {
  let r0 = st[0];
  let j0 = st[1];
  const c0 = st[2];
  const s0 = st[3];
  for (let i = i0; i < i1; i++) {
    d[i] += j0;
    const t0 = r0 * c0 - j0 * s0;
    j0 = r0 * s0 + j0 * c0;
    r0 = t0;
  }
  st[0] = r0;
  st[1] = j0;
}

function osc2(d: Float32Array, i0: number, i1: number, st: Float64Array) {
  let r0 = st[0];
  let j0 = st[1];
  const c0 = st[2];
  const s0 = st[3];
  let r1 = st[4];
  let j1 = st[5];
  const c1 = st[6];
  const s1 = st[7];
  for (let i = i0; i < i1; i++) {
    d[i] += j0 + j1;
    const t0 = r0 * c0 - j0 * s0;
    j0 = r0 * s0 + j0 * c0;
    r0 = t0;
    const t1 = r1 * c1 - j1 * s1;
    j1 = r1 * s1 + j1 * c1;
    r1 = t1;
  }
  st[0] = r0;
  st[1] = j0;
  st[4] = r1;
  st[5] = j1;
}

function osc3(d: Float32Array, i0: number, i1: number, st: Float64Array) {
  let r0 = st[0];
  let j0 = st[1];
  const c0 = st[2];
  const s0 = st[3];
  let r1 = st[4];
  let j1 = st[5];
  const c1 = st[6];
  const s1 = st[7];
  let r2 = st[8];
  let j2 = st[9];
  const c2 = st[10];
  const s2 = st[11];
  for (let i = i0; i < i1; i++) {
    d[i] += j0 + j1 + j2;
    const t0 = r0 * c0 - j0 * s0;
    j0 = r0 * s0 + j0 * c0;
    r0 = t0;
    const t1 = r1 * c1 - j1 * s1;
    j1 = r1 * s1 + j1 * c1;
    r1 = t1;
    const t2 = r2 * c2 - j2 * s2;
    j2 = r2 * s2 + j2 * c2;
    r2 = t2;
  }
  st[0] = r0;
  st[1] = j0;
  st[4] = r1;
  st[5] = j1;
  st[8] = r2;
  st[9] = j2;
}

/** A partial's modes, longest-lived first, as the oscillators want them. */
interface Voice {
  st: Float64Array;
  /** sample where each mode is FLOOR_DB down (or the buffer ends) */
  end: number[];
}

function voiceOf(modes: Mode[], sr: number, length: number, floor: number): Voice | null {
  const live = modes
    .map((m) => ({ m, end: Math.abs(m.amp) > floor ? Math.min(length, Math.ceil((Math.log(Math.abs(m.amp) / floor) / m.decay) * sr)) : 0 }))
    .filter((v) => v.end > 0)
    .sort((a, b) => b.end - a.end);
  if (!live.length) return null;
  const st = new Float64Array(4 * live.length);
  live.forEach(({ m }, k) => {
    const r = Math.exp(-m.decay / sr);
    const w = (2 * Math.PI * m.hz) / sr;
    st[4 * k] = m.amp * Math.cos(m.phase);
    st[4 * k + 1] = m.amp * Math.sin(m.phase);
    st[4 * k + 2] = r * Math.cos(w);
    st[4 * k + 3] = r * Math.sin(w);
  });
  return { st, end: live.map((v) => v.end) };
}

/** Adds samples [from, to) of a voice, dropping its modes as they fall silent. */
function play(d: Float32Array, v: Voice, from: number, to: number) {
  let k = v.end.length;
  while (k > 0 && v.end[k - 1] <= from) k--;
  let i = from;
  while (i < to && k > 0) {
    const stop = Math.min(to, v.end[k - 1]);
    if (k >= 3) osc3(d, i, stop, v.st);
    else if (k === 2) osc2(d, i, stop, v.st);
    else osc1(d, i, stop, v.st);
    i = stop;
    while (k > 0 && v.end[k - 1] <= i) k--;
  }
}

/** The hammer's noise: seeded white noise through a band-pass (RBJ), a 0.3 ms rise and a fast decay. */
function knockInto(d: Float32Array, k: Knock, sr: number, seed: number) {
  const n = Math.min(d.length, Math.ceil(10 * k.tau * sr));
  const w = (2 * Math.PI * Math.min(k.hz, 0.4 * sr)) / sr;
  const alpha = Math.sin(w) / (2 * k.q);
  const a0 = 1 + alpha;
  const b0 = alpha / a0;
  const a1 = (-2 * Math.cos(w)) / a0;
  const a2 = (1 - alpha) / a0;
  // white noise through a fixed band carries less power per sample at higher rates
  const gain = k.amp * Math.sqrt(sr / 48000) * 3;
  const rng = mulberry32(seed);
  const rise = Math.exp(-1 / (0.0003 * sr));
  const fall = Math.exp(-1 / (k.tau * sr));
  // and a one-pole low-pass an octave and a half up: wood, not hiss
  const lp = 1 - Math.exp((-2 * Math.PI * Math.min(2.8 * k.hz, 0.2 * sr)) / sr);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  let z = 0;
  let up = 1;
  let down = gain;
  for (let i = 0; i < n; i++) {
    const x = rng() * 2 - 1;
    const y = b0 * (x - x2) - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    z += lp * (y - z);
    d[i] += z * (1 - up) * down;
    up *= rise;
    down *= fall;
  }
}

// ─── Public API ───────────────────────────────────────────────────────────

/** Seconds a damped note needs after its key is released: the damper's 7 time constants (-60 dB). */
function releaseTail(midi: number): number {
  const tau = pianoDamper(midi);
  return tau > 0 ? 7 * tau : Infinity;
}

/**
 * How long a buffer for this pitch should be, in seconds: the note's own
 * decay to 60 dB under its strongest partial plus the end fade, at most
 * 6 s. With `hold` (the longest the engine will ever hold this key down,
 * s) a damped note stops at the hold plus its damper's tail.
 */
export function pianoSeconds(midi: number, hold = Infinity): number {
  const natural = design(midi, 48000, 1).natural + FADE;
  return Math.min(MAX_SECONDS, natural, hold + releaseTail(midi) + FADE);
}

/** pianoSeconds() in samples at this rate. */
export function pianoLength(midi: number, sampleRate: number, hold?: number): number {
  return Math.max(1, Math.ceil(pianoSeconds(midi, hold) * sampleRate));
}

export interface PianoJob {
  /** Computes for about budgetMs (always at least one slice of work); true once the note is complete. */
  step(budgetMs?: number): boolean;
  /** true once every sample of the note is in the buffer */
  readonly done: boolean;
}

/** Samples per slice of work: a partial's three modes over 8192 samples take well under 0.1 ms. */
const SLICE = 8192;

/**
 * Prepares one note for `data` (any length: see pianoLength) without
 * computing it yet; step() fills it a slice at a time. The buffer is only
 * whole once done is true. Slicing never changes the result.
 */
export function pianoJob(data: Float32Array, midi: number, sampleRate: number, options: PianoOptions = {}): PianoJob {
  const sr = sampleRate;
  const v = Number.isFinite(options.velocity) ? clamp(options.velocity as number, 0, 1) : 1;
  const parts = options.parts ?? "all";
  const n = data.length;
  const plan = design(midi, sr, v);
  const floor = plan.top * dbToAmp(FLOOR_DB);
  const voices: Voice[] = [];
  if (parts !== "knock") {
    for (const p of plan.partials) {
      const voice = voiceOf(p.modes, sr, n, floor);
      if (voice) voices.push(voice);
    }
  }
  if (parts !== "strings") {
    for (const m of plan.thump) {
      const voice = voiceOf([m], sr, n, floor);
      if (voice) voices.push(voice);
    }
  }
  data.fill(0);
  let which = 0;
  let at = 0;
  let stage = 0;
  let finished = false;

  /** One slice of work; false when there is none left. */
  const slice = (): boolean => {
    if (stage === 0) {
      if (which < voices.length) {
        const voice = voices[which];
        const end = voice.end[0];
        const to = Math.min(end, at + SLICE);
        play(data, voice, at, to);
        at = to;
        if (at >= end) {
          which++;
          at = 0;
        }
        return true;
      }
      stage = 1;
    }
    if (stage === 1) {
      if (parts !== "strings") knockInto(data, plan.knock, sr, Math.round(midi) * 7919 + 101);
      stage = 2;
      return true;
    }
    if (stage === 2) {
      // the hammer's contact: a raised-cosine rise from silence
      const rise = Math.min(n, Math.max(2, Math.round(plan.rise * sr)));
      for (let i = 0; i < rise; i++) data[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / rise);
      // and a buffer that runs out never clicks
      const fade = Math.min(n - rise, Math.round(FADE * sr));
      for (let j = 0; j < fade; j++) data[n - 1 - j] *= 0.5 - 0.5 * Math.cos((Math.PI * j) / fade);
      if (fade > 0) data[n - 1] = 0;
      stage = 3;
      finished = true;
    }
    return false;
  };

  return {
    get done() {
      return finished;
    },
    step(budgetMs = 4) {
      if (finished) return true;
      const t0 = now();
      do {
        if (!slice()) return true;
      } while (now() - t0 < budgetMs);
      return finished;
    },
  };
}

/** Fills `data` with one note at once (pianoJob run to the end). */
export function pianoInto(data: Float32Array, midi: number, sampleRate: number, options?: PianoOptions): void {
  const job = pianoJob(data, midi, sampleRate, options);
  while (!job.step(Infinity));
}

/** The partials of a note as the generator lays them out (for tests and measurements). */
export function pianoPartials(midi: number, sampleRate: number, velocity = 1): PianoPartial[] {
  return design(midi, sampleRate, velocity).partials;
}

// ─── Playing it ───────────────────────────────────────────────────────────

/**
 * The gain for a note of this velocity (0..1). The hammer hands the string
 * a momentum in proportion to its speed, so the low partials grow in
 * proportion; the upper partials' extra growth with a harder blow is the
 * brightness pianoShelf takes away from softer notes.
 */
export function pianoGain(velocity: number): number {
  return Number.isFinite(velocity) ? clamp(velocity, 0, 1) : 0;
}

export interface PianoShelf {
  /** Hz: the BiquadFilter's frequency */
  frequency: number;
  /** dB, negative: the BiquadFilter's gain */
  gain: number;
}

/**
 * The filter that turns the full-velocity buffer into a softer blow: a
 * BiquadFilter of type "highshelf" with this frequency and gain (null at
 * full velocity: no filter). A softer blow moves the hammer's contact
 * low-pass from `hard` down to `soft`, a change of
 * √((1 + (f/hard)⁴) / (1 + (f/soft)⁴)), and that is exactly the magnitude
 * of Web Audio's high shelf (its slope S is 1) at √(soft·hard) with a gain
 * of 40·log10(soft/hard) dB.
 */
export function pianoShelf(midi: number, velocity: number): PianoShelf | null {
  if (!(velocity < 1)) return null;
  const hard = contactHz(midi, 1);
  const soft = contactHz(midi, velocity);
  return { frequency: Math.sqrt(soft * hard), gain: 40 * Math.log10(soft / hard) };
}

/**
 * The damper: when the key is released, ramp the note's gain to 0 with
 * this time constant (setTargetAtTime), so it is 60 dB down in 7 of them:
 * about 0.3 s in the middle of the keyboard, 0.14 s by E6. Felt on long,
 * heavy strings takes longer to stop them. 0 from F6 up, where a grand has
 * no dampers: let the note ring out on its own.
 */
export function pianoDamper(midi: number): number {
  if (!(Math.round(midi) <= TOP_DAMPER)) return 0;
  const t60 = 0.3 * Math.pow(2, -0.45 * octave(midi));
  return t60 / 6.91;
}
