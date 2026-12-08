/**
 * Christmas carols: a tiny store between the UI and the audio engine.
 *
 * Browsers only let sound start inside a user gesture, so startCarol() must
 * be called synchronously from a click (the Christmas theme button or the
 * nav toggle). It creates or resumes the AudioContext and plays one silent
 * sample right there (that is what unlocks iOS), then loads the engine with
 * import() — the first time only, so it never weighs on the first page load —
 * and fades the music in. Nothing here plays on page load, even when the
 * Christmas theme comes back from localStorage.
 *
 *   stopCarol()               fade out, stop placing notes, suspend
 *   stopCarol({ close: true }) the same, then close the context (leaving the theme)
 *   a hidden tab              fades out and stops placing notes but keeps the
 *                             context running (resume() may need a gesture);
 *                             back in view, the music picks up at the next bar
 *
 * The toggle remembers the visitor's choice in localStorage
 * ("portfolio-carol" = "on" | "off"); "off" keeps the theme button quiet.
 * The module is safe to import on the server: it touches no browser globals
 * until something calls it.
 */

import { useSyncExternalStore } from "react";
import type { CarolEngine, RenderResult, ScheduledEvent, medleyInfo } from "./synth";

export interface CarolSnapshot {
  /** music is on (or about to be: see starting) */
  playing: boolean;
  /** on, but the engine is still loading */
  starting: boolean;
  /** the tune now sounding */
  title: string;
  /** false when the browser has no Web Audio */
  supported: boolean;
}

export type CarolPreference = "on" | "off";

const PREF_KEY = "portfolio-carol";
const START_FADE = 1.5;
const STOP_FADE = 0.6;
const WAKE_FADE = 1;
/** The medley opens with Jingle Bells: shown until the engine reports. */
const FIRST_TITLE = "Jingle Bells";

const SERVER_SNAPSHOT: CarolSnapshot = { playing: false, starting: false, title: "", supported: true };
let snapshot = SERVER_SNAPSHOT;
const listeners = new Set<() => void>();

let ctx: AudioContext | null = null;
let engine: CarolEngine | null = null;
let engineModule: Promise<typeof import("./synth")> | null = null;
/** Bumped by every start and stop, so a slow step of an older one bows out. */
let generation = 0;
/** Faded out because the tab is hidden; picks up again when it is visible. */
let hiddenPause = false;
let ready = false;

function update(patch: Partial<CarolSnapshot>) {
  const next = { ...snapshot, ...patch };
  if (
    next.playing === snapshot.playing &&
    next.starting === snapshot.starting &&
    next.title === snapshot.title &&
    next.supported === snapshot.supported
  )
    return;
  snapshot = next;
  for (const fn of listeners) fn();
}

const noop = () => {};

function audioContextClass(): typeof AudioContext | undefined {
  if (typeof window === "undefined") return undefined;
  const w = window as typeof window & { webkitAudioContext?: typeof AudioContext };
  return w.AudioContext ?? w.webkitAudioContext;
}

/**
 * Starts the engine's start-phase worker (see EngineHooks.worker in synth.ts). It is started from here
 * rather than from the engine's module, which the worker runs: a worker that leads back to its own
 * module sends Turbopack's production build round in an endless loop.
 */
const startTuner = () => new Worker(new URL("./tuner.worker.ts", import.meta.url), { type: "module" });

function loadEngine() {
  // a failed load is not kept, so the next start asks for the chunk again
  return (engineModule ??= import("./synth").catch((err: unknown) => {
    engineModule = null;
    throw err;
  }));
}

/** First use on the client: feature check, visibility handling, the development hook. */
function setup() {
  if (ready || typeof window === "undefined") return;
  ready = true;
  if (!audioContextClass()) update({ supported: false });
  document.addEventListener("visibilitychange", onVisibility);
  if (process.env.NODE_ENV !== "production") exposeDevHook();
}

export function readCarolPreference(): CarolPreference | null {
  try {
    const v = localStorage.getItem(PREF_KEY);
    return v === "on" || v === "off" ? v : null;
  } catch {
    return null;
  }
}

function writePreference(v: CarolPreference) {
  try {
    localStorage.setItem(PREF_KEY, v);
  } catch {
    // private mode or blocked storage: the choice just isn't remembered
  }
}

/** One silent sample, played inside the gesture: iOS only unlocks audio for a context that has played something there. */
function unlock(c: AudioContext) {
  try {
    const src = c.createBufferSource();
    src.buffer = c.createBuffer(1, 1, c.sampleRate);
    src.connect(c.destination);
    src.onended = () => src.disconnect();
    src.start(0);
  } catch {
    // nothing to unlock
  }
}

/** Starts the carols. Call it synchronously inside a user gesture. */
export function startCarol(): void {
  setup();
  const Ctor = audioContextClass();
  if (!Ctor) return;
  if (snapshot.playing) {
    // already on; a click is a good moment to wake a context the browser put to sleep
    if (ctx && ctx.state !== "running") ctx.resume().catch(noop);
    return;
  }
  const gen = ++generation;
  hiddenPause = false;

  if (!ctx || ctx.state === "closed") {
    engine = null;
    try {
      // "playback": bigger buffers, fewer wake-ups — background music needs no low latency
      ctx = new Ctor({ latencyHint: "playback" });
    } catch {
      try {
        ctx = new Ctor();
      } catch {
        update({ supported: false });
        return;
      }
    }
  }
  const c = ctx;
  c.resume().catch(noop);
  unlock(c);

  if (engine) {
    engine.play(START_FADE);
    update({ playing: true, starting: false });
    return;
  }
  update({ playing: true, starting: true, title: snapshot.title || FIRST_TITLE });
  loadEngine().then(
    (mod) => {
      if (gen !== generation || ctx !== c) return;
      engine = mod.createEngine(c, { onTitle, onEvent: devRing ? devRing.push : undefined, worker: startTuner });
      update({ starting: false });
      // the tab was hidden while the engine loaded: start when it is visible again
      if (document.hidden) hiddenPause = true;
      else engine.play(START_FADE);
    },
    () => {
      if (gen !== generation) return;
      update({ playing: false, starting: false });
      // nothing will play on this context: close it rather than leave it running silently
      // (the next click makes a new one inside its own gesture)
      if (ctx === c) ctx = null;
      if (c.state !== "closed") c.close().catch(noop);
    },
  );
}

/**
 * Stops the carols: fades out over 0.6 s and stops placing notes, then
 * suspends the AudioContext, or with close (leaving the Christmas theme)
 * closes it so no audio thread is left running.
 */
export function stopCarol({ close = false }: { close?: boolean } = {}): void {
  setup();
  const c = ctx;
  const e = engine;
  const wasOn = snapshot.playing;
  generation++;
  hiddenPause = false;
  if (wasOn) update({ playing: false, starting: false });
  if (!c) return;
  if (close) {
    ctx = null;
    engine = null;
    update({ title: "" });
  } else if (!wasOn) return;
  const gen = generation;
  (e ? e.halt(STOP_FADE) : Promise.resolve()).then(() => {
    if (close) {
      e?.dispose();
      if (c.state !== "closed") c.close().catch(noop);
    } else if (gen === generation && ctx === c) {
      c.suspend().catch(noop);
    }
  });
}

/** The nav toggle: flips the music and remembers the choice. Call it from the click. */
export function toggleCarol(): void {
  if (snapshot.playing) {
    writePreference("off");
    stopCarol();
  } else {
    writePreference("on");
    startCarol();
  }
}

function onTitle(title: string) {
  update({ title });
}

function onVisibility() {
  if (!engine || !snapshot.playing) return;
  if (document.hidden) {
    if (!hiddenPause && engine.playing) {
      hiddenPause = true;
      // the context keeps running: resuming it later might need a gesture we won't have
      engine.halt(STOP_FADE);
    }
  } else if (hiddenPause) {
    hiddenPause = false;
    const c = ctx;
    if (c && c.state !== "running") {
      // the browser suspended it anyway (iOS does in the background): try now, and on the next touch
      c.resume().catch(noop);
      resumeOnNextGesture(c);
    }
    engine.play(WAKE_FADE);
  }
}

function resumeOnNextGesture(c: AudioContext) {
  const wake = () => {
    window.removeEventListener("pointerdown", wake, true);
    window.removeEventListener("keydown", wake, true);
    if (ctx === c && snapshot.playing && c.state !== "running") c.resume().catch(noop);
  };
  window.addEventListener("pointerdown", wake, true);
  window.addEventListener("keydown", wake, true);
}

function subscribe(fn: () => void) {
  setup();
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

const getSnapshot = () => snapshot;
const getServerSnapshot = () => SERVER_SNAPSHOT;

export function getCarolSnapshot(): CarolSnapshot {
  return snapshot;
}

export function useCarol(): CarolSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

// ─── Development: window.__carol for tests ───────────────────────────────

/** A ring buffer of the last 300 events the live scheduler placed. */
class Ring {
  private buf: ScheduledEvent[] = [];
  private head = 0;
  constructor(private readonly size: number) {}
  push = (e: ScheduledEvent) => {
    if (this.buf.length < this.size) this.buf.push(e);
    else this.buf[this.head] = e;
    this.head = (this.head + 1) % this.size;
  };
  list(): ScheduledEvent[] {
    return this.buf.length < this.size ? this.buf.slice() : [...this.buf.slice(this.head), ...this.buf.slice(0, this.head)];
  }
}

let devRing: Ring | null = null;

export interface CarolDevHook {
  readonly snapshot: CarolSnapshot;
  /** the last ~300 events placed by the live scheduler, oldest first: { t (context time), voice, midi, dur, pos } */
  readonly events: ScheduledEvent[];
  /** "none" when no AudioContext exists */
  readonly contextState: AudioContextState | "none";
  readonly context: AudioContext | null;
  /** the live engine's position and the points where play-throughs came in */
  state(): ReturnType<CarolEngine["debug"]> | null;
  /** loop length, bar lines and the tune spans */
  info(): Promise<ReturnType<typeof medleyInfo>>;
  /** renders the medley offline (default: one whole loop); voices: lead, harmony, guitar, bass, bells, percussion */
  render(seconds?: number, opts?: { voices?: string[]; sampleRate?: number; upFront?: boolean }): Promise<RenderResult>;
}

declare global {
  interface Window {
    __carol?: CarolDevHook;
  }
}

function exposeDevHook() {
  devRing = new Ring(300);
  const ring = devRing;
  window.__carol = {
    get snapshot() {
      return snapshot;
    },
    get events() {
      return ring.list();
    },
    get contextState() {
      return ctx ? ctx.state : "none";
    },
    get context() {
      return ctx;
    },
    state: () => (engine ? engine.debug() : null),
    info: async () => (await loadEngine()).medleyInfo(),
    render: async (seconds, opts) => (await loadEngine()).renderOffline(seconds, opts),
  };
}
