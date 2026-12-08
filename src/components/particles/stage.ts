/**
 * ParticleStage: owns the WebGL particle engine for the whole site and runs
 * one page configuration at a time. Pages describe *what* the particles
 * mean (scenes made of shapes) and steer them per frame; the stage handles
 * input, the cursor lens, scene morphs, theme, quality and lifecycle.
 */

import { GLParticles, TEX_W } from "./engine";
import { TextOcclusion } from "./readability";
import { buildScene, writePart, type BuiltScene, type Part } from "./shapes";
import { MeshLayer } from "./mesh";

export type Layer = "back" | "front";

export interface SceneParams {
  /** base pull toward the shape, 0..1 */
  reveal: number;
  /** pull inside the cursor lens, 0..1 */
  lens: number;
  /** diffusion noise around targets, px */
  sigma: number;
  /** how much the lens removes the diffusion noise, 0..1 */
  sharpen: number;
  /** a mouse or pen passing through the shape parts its particles in a soft
   *  vortex, opening a path that closes behind it (the first hero's push,
   *  spring and damping): 0 (none) .. 1 (that hero's push; more pushes
   *  harder) */
  part: number;
  /** reach of that parting, px (0: the page's mouseRadius) */
  partRadius: number;
  /** push of that parting, px: how far it holds the particles off against
   *  the spring that brings them back (a resting pointer opens a hole of
   *  0.3 to 0.45 x this, wider with a wider reach; 0: the reach) */
  partPush: number;
  /** a line the parted particles keep above, page y in px (the top of the
   *  text set under the shape, say): 0 none */
  partFloor: number;
}

export interface BuildCtx {
  w: number;
  h: number;
  count: number;
  mobile: boolean;
  /** the site is in the white theme (particles render as dark ink) */
  light: boolean;
}

export interface SceneDef extends Partial<SceneParams> {
  id: string;
  parts: (ctx: BuildCtx) => Part[] | Promise<Part[]>;
}

export interface MouseState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** 0..1, eases in/out as the pointer enters/leaves */
  on: number;
  present: boolean;
  /** not a mouse: a finger or a pen */
  touch: boolean;
  /** a finger (whose drags scroll the page), not a mouse or pen */
  finger: boolean;
  /** seconds since the last pointer movement */
  idle: number;
  /** true once the visitor has moved a pointer at all */
  moved: boolean;
  /** set down where it is this frame rather than eased there: it came back after leaving, or a new touch landed */
  jump: boolean;
}

/**
 * Where snow gathered into shapes is (FrameCtl.gather): "forming" while its
 * front sweeps across them, "held" once they are whole, "releasing" while
 * they let go of the snow; "none" otherwise.
 */
export type GatherPhase = "none" | "forming" | "held" | "releasing";

export interface FrameCtl {
  readonly t: number;
  readonly dt: number;
  readonly w: number;
  readonly h: number;
  readonly scrollY: number;
  readonly scrollVel: number;
  readonly mouse: Readonly<MouseState>;
  readonly mobile: boolean;
  readonly reduced: boolean;
  readonly light: boolean;
  readonly ready: boolean;
  readonly scene: number;
  setScene(i: number): void;
  params(i: number, p: Partial<SceneParams>): void;
  gate(g: number, base: number, lens?: number): void;
  glow(g: number, v: number): void;
  readonly joints: Float32Array;
  /** snow is falling behind this page (the Christmas theme) */
  readonly snow: boolean;
  flash(hold?: number): void;
  /**
   * The snow gathers into the shapes of `scene`: a front sweeping from x0
   * to x1 (viewport px) pulls the particles in from where they are, crisp,
   * as the intro does; they hold for `hold` seconds, then let go one by one
   * and fall as snow again. Asked again while they are formed (or letting
   * go), they hold on for `hold` seconds from now. Only while it snows, and
   * not with reduced motion.
   */
  gather(scene: number, x0: number, x1: number, hold: number): void;
  /** how far the gathering has got (live: it follows gather() at once) */
  readonly gathered: GatherPhase;
  /**
   * Snow gathered into shapes that is still forming or whole holds on for
   * at least `hold` seconds from now (from when it is whole, if it is still
   * forming), e.g. while the visitor rests the pointer on it. Unlike
   * gather(), it leaves the pointer's parting alone, and once the shapes
   * let go of the snow it does nothing.
   */
  holdGather(hold: number): void;
  /**
   * The page's own snowfall takes over from shapes that held the particles
   * (another page's, another scene's, the other themes'): for the next few
   * seconds what they let go of leaves them at once, unseen, and fades in
   * again spread across the screen, so the snow lies evenly at once instead
   * of the shapes lingering, or falling as a curtain, where they were. Only
   * while it snows, and not with reduced motion.
   */
  refill(): void;
  pulse(x: number, y: number, strength?: number): void;
  /** a bright scan bar sweeping over revealed shapes: x, width, strength */
  scan(x: number, width: number, strength: number): void;
  /** swap one part of one scene in place */
  replace(scene: number, part: number, p: Part): void;
  /**
   * Render as dark ink (true) or as light (false) regardless of the site
   * theme, e.g. to follow the background of an embedded page; null resets.
   * Switches fade through transparent.
   */
  ink(v: boolean | null): void;
}

export type Rgb = [number, number, number];

export interface Palette {
  /** three tints for light particles (additive, on dark backgrounds), rgb 0..1 */
  light: [Rgb, Rgb, Rgb];
  /** two tints for dark ink (on light backgrounds) */
  ink: [Rgb, Rgb];
  /** what light particles warm up to along the cursor trail (see warmth) */
  glow?: Rgb;
}

const DEFAULT_PALETTE: Palette = {
  light: [
    [0.545, 0.361, 0.965],
    [0.22, 0.741, 0.973],
    [0.925, 0.47, 0.86],
  ],
  ink: [
    [0.32, 0.17, 0.74],
    [0.02, 0.38, 0.64],
  ],
  glow: [1, 1, 1],
};

/** Christmas theme: snow white, a cold blue and a few warm lights. */
const SNOW_PALETTE: Palette = {
  light: [
    [0.9, 0.95, 1],
    [0.68, 0.8, 1],
    [1, 0.84, 0.58],
  ],
  ink: [
    [0.36, 0.46, 0.62],
    [0.28, 0.38, 0.55],
  ],
  glow: [1, 0.93, 0.8],
};

function packPalette(p: Palette): Float32Array {
  return new Float32Array([...p.light[0], ...p.light[1], ...p.light[2], ...p.ink[0], ...p.ink[1]]);
}

/**
 * A page's own snowfall in the Christmas theme (the Home's heavy snow): how
 * its loose particles fall and look there. Unset fields keep the theme's
 * calm snowfall (SNOW below).
 */
export interface SnowLook {
  /** loose flakes drawn per 10,000 px² of screen, whatever the particle
   *  count (instead of a fixed share of the particles) */
  density?: number;
  /** size of a loose flake relative to a shape particle */
  size?: number;
  /** 0..1: how much a flake's size and brightness follow its depth (far
   *  ones small and dim, near ones large and bright; their fall already
   *  follows it) */
  depth?: number;
  /** a falling flake sways sideways by up to this many px (near ones most) */
  sway?: number;
  /** steady fall of loose particles, px/s² (scaled by depth) */
  fall?: number;
  /** how much faster near flakes fall than depth alone gives: the fall
   *  scales with depth^(1 + parallax) */
  parallax?: number;
  /** brightness of the nearest flakes, 0..1 (with `depth`; the far ones get
   *  a seventh of it) */
  alpha?: number;
  /** the air while it snows: flow field scale (1/px), speed, strength */
  flow?: [number, number, number];
  /** share of the shape particles that glint warm, 0..1 */
  glints?: number;
  /** the page answers clicks itself (see FrameCtl.gather): while it snows,
   *  no intro sweep, click ripple or click flash */
  quiet?: boolean;
}

export interface PageConfig {
  key: string;
  layer?: Layer;
  hue?: number;
  /** particle colours (default: the site's violet/sky) */
  palette?: Palette;
  /** share of the particles that is drawn, 0..1 (a sparser, calmer field;
   *  below 1 it is a density: the share on a 1440x900 screen at 32k particles) */
  population?: number;
  /** steady drift of loose particles, px/s^2 (e.g. a slow rise) */
  drift?: [number, number];
  /** scales the pointer forces (1 = default) */
  mouseStrength?: number;
  /** loose particles glow and warm up along the cursor trail, 0..1 */
  warmth?: number;
  /** seconds an ink/light switch takes to fade out (and again to fade in) */
  inkFade?: number;
  /** strength of the ripple a click sends through the particles (1 = default) */
  clickStrength?: number;
  /** 0 crisp dots .. 1 soft, bokeh-like motes */
  softness?: number;
  /** how much loose particles gather into nebula banks and lanes, 0 (even dust) .. 1 */
  clump?: number;
  /** 0 wake, 1 scatter, 2 orbit rings */
  mouseMode?: 0 | 1 | 2;
  mouseRadius?: number;
  /** flow field: scale (1/px), speed, strength */
  flow?: [number, number, number];
  size?: number;
  streak?: number;
  freeAlpha?: number;
  shapeAlpha?: number;
  /** cursor lens radius in px */
  lens?: number;
  /** how long the lens trail lingers, seconds */
  memory?: number;
  /** a moving pointer opens a clear road through the shapes along its path,
   *  0 (only the lens at the pointer) .. 1 */
  road?: number;
  /** an autonomous lens drifts while the pointer is idle */
  wander?: boolean;
  /** a click briefly completes every shape */
  clickFlash?: boolean;
  /** particle alpha over page text, 0..1 (1 = no dimming) */
  textDim?: number;
  /** render as dark ink regardless of the site theme (light pages) */
  ink?: boolean;
  /** how the front layer mixes with a light page while drawing ink:
   *  "multiply" (default, ink darkens the page) or "normal" (colour as is) */
  inkBlend?: "multiply" | "normal";
  /** 0 plain particles .. 1 twinkling star glints and soft orbs of light */
  sparkle?: number;
  /** this page's own snowfall in the Christmas theme */
  snow?: SnowLook;
  scenes: SceneDef[];
  /** canvas overlay: a fine web across the whole background (see mesh.ts) */
  web?: boolean;
  /** false: a mouse (or trackpad) is not followed: the page runs as on a
   *  touch screen nobody is touching (fingers still are, as they come and go) */
  cursor?: boolean;
  /** scroll/pointer source other than the main window (same-origin iframe) */
  frame?: () => HTMLIFrameElement | null;
  /** first appearance: sweep-in from left to right across [x0, x1] */
  intro?: () => { x0: number; x1: number; hold?: number } | null;
  onFrame?: (f: FrameCtl) => void;
  onReady?: () => void;
  /** the GPU context was lost: show any text the particles were carrying */
  onLost?: () => void;
}

const DEFAULTS: Required<
  Pick<
    PageConfig,
    | "layer"
    | "hue"
    | "mouseMode"
    | "mouseRadius"
    | "flow"
    | "size"
    | "streak"
    | "freeAlpha"
    | "shapeAlpha"
    | "lens"
    | "memory"
    | "wander"
    | "clickFlash"
    | "textDim"
    | "population"
    | "drift"
    | "mouseStrength"
    | "warmth"
    | "clickStrength"
    | "softness"
    | "clump"
    | "road"
  >
> = {
  softness: 0,
  clump: 1,
  road: 1,
  layer: "back",
  hue: 0.3,
  population: 1,
  drift: [0, 0],
  mouseStrength: 1,
  warmth: 0,
  clickStrength: 1,
  mouseMode: 0,
  mouseRadius: 150,
  flow: [0.0016, 0.07, 190],
  size: 1.6,
  streak: 0.022,
  freeAlpha: 0.42,
  shapeAlpha: 0.75,
  lens: 190,
  memory: 0.9,
  wander: true,
  clickFlash: true,
  textDim: 0.3,
};

const AMBIENT: PageConfig = { key: "__ambient", scenes: [] };

/**
 * Christmas theme: behind the page the loose particles fall as a calm
 * snowfall (the shapes still form, out of snow). The foreground snow, with
 * the drifts and the play, is a separate overlay (components/snow).
 */
const SNOW: Partial<typeof DEFAULTS> = {
  drift: [0, 120],
  clump: 0.06,
  streak: 0.004,
  softness: 0.6,
};
/** share of the loose particles that falls as snow, and their size */
const SNOW_FREE_POP = 0.16;
const SNOW_FREE_SIZE = 1.7;
const SNOW_PACKED = packPalette(SNOW_PALETTE);

/** Particle counts per quality tier (multiples of the texture width). */
const TIERS = [12288, 20480, 32768, 49152, 73728, 98304, 131072];
/** seconds a click wave runs (the glint light in DRAW_VS fades out just before) */
const CLICK_LIFE = 2.2;
/** a gathering: seconds its front takes across the shapes, and the particles take to let go */
const GATHER_SWEEP = 1.35;
const GATHER_RELEASE = 3.2;
/** seconds a page's snow takes over from shapes (FrameCtl.refill): what they let go of meanwhile turns up spread out */
const REFILL_WINDOW = 3;

function clamp(v: number, a: number, b: number) {
  return v < a ? a : v > b ? b : v;
}

class Mixer {
  /** the scene particles come from and the one they head to */
  a = 0;
  b = 0;
  /** share of the particles (by their seed threshold) that follow b */
  mix = 0;
  /** +1 morphing towards b, -1 returning to a, 0 settled on a */
  dir = 0;
  dur = 1.7;
  reset(i: number) {
    this.a = this.b = i;
    this.mix = 0;
    this.dir = 0;
  }
  get target() {
    return this.dir > 0 ? this.b : this.a;
  }
  request(i: number) {
    if (i === this.target) return;
    if (this.dir === 0) {
      this.b = i;
      this.mix = 0;
      this.dir = 1;
      return;
    }
    // Turning back: run the same morph the other way, so only the particles
    // that already switched return (swapping the ends would re-deal them).
    if (i === this.a || i === this.b) {
      this.dir = i === this.b ? 1 : -1;
      return;
    }
    // A third scene: continue from whichever side holds most particles.
    if (this.mix > 0.5) {
      this.a = this.b;
      this.mix = 0;
    }
    this.b = i;
    this.dir = 1;
  }
  step(dt: number) {
    if (!this.dir) return;
    this.mix += (this.dir * dt) / this.dur;
    if (this.mix >= 1) {
      this.a = this.b;
      this.mix = 0;
      this.dir = 0;
    } else if (this.mix <= 0) {
      this.b = this.a;
      this.mix = 0;
      this.dir = 0;
    }
  }
}

/* ------------------------------------------------------------------ stage */

export class ParticleStage {
  private gl: GLParticles | null = null;
  private net: MeshLayer;
  private cfg: PageConfig = AMBIENT;
  private built: BuiltScene[] = [];
  private sceneParams: SceneParams[] = [];
  private overrides: Partial<SceneParams>[] = [];
  private mixer = new Mixer();
  private buildToken = 0;
  private ready = false;
  private readyFired = false;
  /** an empty field has been cleared from the canvas: frames idle until a page asks for particles */
  private emptyShown = false;
  private raf = 0;
  private timer = 0;
  private last = 0;
  private t = 0;
  private cfgStart = 0;
  private w = 1;
  private h = 1;
  private dpr = 1;
  private tier = 3;
  private count = TIERS[3];
  private mobile = false;
  private reduced = false;
  private light = false;
  /** the Christmas theme is on (snowNow follows it through a fade) */
  private snowy = false;
  private snowNow = false;
  private forced: string | null = null;
  private disposed = false;
  private lost = false;
  private trail: HTMLCanvasElement;
  private tctx: CanvasRenderingContext2D;
  private fadeAcc = 0;
  private mouse: MouseState = { x: -9999, y: -9999, vx: 0, vy: 0, on: 0, present: false, touch: false, finger: false, idle: 999, moved: false, jump: false };
  private rawMouse = { x: -9999, y: -9999, t: 0, inside: false };
  /** where the pointer was over the last half second, a knot every 0.15 s
   *  (newest first), and when the newest knot was set: the parting holds
   *  the particles along that path while it closes behind the pointer */
  private partPath = new Float32Array(8);
  private partKnotT = 0;
  /** the pointer's own velocity, lightly smoothed, and where it was last frame */
  private partVel = { x: 0, y: 0, lx: 0, ly: 0 };
  /** the pointer's presence for the parting's push: it comes and goes within
   *  a tenth of a second, as the first hero's push did (`mouse.on` eases) */
  private partIn = 0;
  private lastMouse = { x: 0, y: 0 };
  private roadLast = { x: 0, y: 0, ok: false };
  /** the pointer came back (or a new touch landed) since the last frame */
  private reentry = false;
  private scanU: [number, number, number, number] = [0, 1, 0, 0];
  private scrollY = 0;
  private lastScroll = 0;
  private scrollVel = 0;
  private gates = new Float32Array(32).fill(1);
  private gateT = new Float32Array(32).fill(1);
  private glows = new Float32Array(16);
  private glowT = new Float32Array(16);
  private joints = new Float32Array(16);
  private clicks = new Float32Array(16);
  private clickAge = [9, 9, 9, 9];
  private clickHead = 0;
  private tap: { x: number; y: number; t: number; id: number } | null = null;
  private flashStart = -99;
  private flashHold = 0.25;
  private sweep = { x0: 0, x1: 0, start: -99, dur: 1.3 };
  /** the snow gathered into a scene's shapes (scene -1: none; see
   *  FrameCtl.gather); px, py: where the pointer was when it was asked for,
   *  open: the parting's way back in, 0..1 */
  private gath = { scene: -1, start: 0, x0: 0, x1: 0, releaseAt: 0, px: 0, py: 0, open: 1 };
  /** the gathering's phase as of the last frame (copy comes and goes with it) */
  private gathPhase: GatherPhase = "none";
  /** the page's snow takes over from shapes until then (FrameCtl.refill) */
  private refillUntil = -1;
  /** the theme has just turned to snow on a quiet page, or a quiet page has
   *  just been arrived at in the snow: the loose particles start again spread
   *  out (this frame) */
  private snowAfresh = false;
  private revealMul = 0;
  private perf = { acc: 0, n: 0, since: 0, settled: false, before: 0 };
  private frameWin: Window | null = null;
  private detachFrame: (() => void) | null = null;
  private rebuildTimer = 0;
  private lastSize = { w: 0, h: 0, docH: 0 };
  private ro: ResizeObserver | null = null;
  private mo: MutationObserver | null = null;
  private wanderSeed = Math.random() * 100;
  private onLost: (e: Event) => void;
  private onRestored: () => void;
  private text = new TextOcclusion();
  private inkOverride: boolean | null = null;
  private lightNow = false;
  private modeFade = 1;
  private textMo: MutationObserver | null = null;
  private ghostMo: MutationObserver | null = null;
  private motionQuery: MediaQueryList;
  private palette = packPalette(DEFAULT_PALETTE);
  private glowCol: Rgb = DEFAULT_PALETTE.glow ?? [1, 1, 1];

  constructor(readonly canvas: HTMLCanvasElement, readonly netCanvas: HTMLCanvasElement) {
    this.net = new MeshLayer(netCanvas);
    this.trail = document.createElement("canvas");
    const tctx = this.trail.getContext("2d", { willReadFrequently: false });
    if (!tctx) throw new Error("2d context unavailable");
    this.tctx = tctx;

    const q = new URLSearchParams(location.search).get("particles");
    this.forced = q;
    this.mobile = matchMedia("(pointer: coarse)").matches || window.innerWidth < 768;
    this.motionQuery = matchMedia("(prefers-reduced-motion: reduce)");
    this.reduced = this.motionQuery.matches;
    this.tier = this.pickTier();
    this.count = TIERS[this.tier];
    this.light = document.documentElement.classList.contains("theme-white");
    this.lightNow = this.light;
    this.snowy = document.documentElement.classList.contains("theme-christmas");
    this.snowNow = this.snowy;

    this.onLost = (e: Event) => {
      e.preventDefault();
      this.lost = true;
      this.stop();
      // Nothing is drawn any more: pages that hid text the particles were
      // carrying show it again until the context returns (onReady fires anew).
      this.ready = false;
      this.readyFired = false;
      try {
        this.cfg.onLost?.();
      } catch {
        /* page callback */
      }
    };
    this.onRestored = () => {
      this.lost = false;
      this.createEngine();
      this.text.schedule(0);
      this.rebuild();
      this.start();
    };
    canvas.addEventListener("webglcontextlost", this.onLost);
    canvas.addEventListener("webglcontextrestored", this.onRestored);

    this.measure();
    this.createEngine();
    this.bind();
    this.applyLayer();
    this.start();
  }

  private pickTier() {
    const f = this.forced;
    if (f === "full") return TIERS.length - 1;
    if (f === "low") return 0;
    if (f && /^\d+$/.test(f)) {
      const n = parseInt(f, 10);
      let best = 0;
      TIERS.forEach((c, i) => {
        if (c <= n) best = i;
      });
      return best;
    }
    if (this.reduced) return 1;
    const cores = navigator.hardwareConcurrency || 4;
    const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
    if (this.mobile) return cores >= 8 && mem >= 6 ? 2 : 1;
    if (cores >= 8 && mem >= 8) return 5;
    if (cores >= 6) return 4;
    return 3;
  }

  /** Fresh GL objects (first start or after a context restore). */
  private createEngine() {
    this.gl = new GLParticles(this.canvas);
    this.gl.resize(this.w, this.h, this.dpr);
    this.gl.init(this.count, this.w, this.h);
    this.net.resize(this.w, this.h, Math.min(this.dpr, 2));
  }

  private measure() {
    const w = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const h = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    this.w = w;
    this.h = h;
    const cap = this.tier >= 5 ? 1.75 : this.tier >= 3 ? 1.5 : 1.25;
    this.dpr = Math.min(window.devicePixelRatio || 1, cap);
    this.trail.width = Math.max(8, Math.ceil(w / 8));
    this.trail.height = Math.max(8, Math.ceil(h / 8));
    this.tctx.fillStyle = "#000";
    this.tctx.fillRect(0, 0, this.trail.width, this.trail.height);
  }

  /* ---------------------------------------------------------------- input */

  private handlers: Array<[EventTarget, string, EventListener, AddEventListenerOptions?]> = [];

  private on(target: EventTarget, type: string, fn: EventListener, opts?: AddEventListenerOptions) {
    target.addEventListener(type, fn, opts);
    this.handlers.push([target, type, fn, opts]);
  }

  /** `kind`: the pointer type ("mouse", "pen", "touch"). `fresh`: this input
   *  can bring the pointer back after it was gone (a press, a mouse or pen
   *  move, another finger); a finger that only drags on cannot (see touchAt). */
  private pointerAt(x: number, y: number, kind: string, fresh = true) {
    const now = performance.now();
    this.rawMouse.x = x;
    this.rawMouse.y = y;
    this.rawMouse.t = now;
    if (!this.rawMouse.inside && fresh) this.reentry = true;
    this.rawMouse.inside = true;
    this.mouse.touch = kind !== "mouse";
    this.mouse.finger = kind === "touch";
    if (!this.mouse.moved) {
      this.mouse.x = x;
      this.mouse.y = y;
      this.lastMouse.x = x;
      this.lastMouse.y = y;
    }
    this.mouse.moved = true;
  }

  /** the finger whose touchmoves steer the pointer */
  private touchId = -1;

  /**
   * A finger dragging on. A swipe that turns into a scroll cancels its
   * pointer (pointercancel, then pointerleave) while the finger stays down:
   * the same touch goes on and must not snap the lens a second time. Only
   * another finger taking over (the first one lifted) starts afresh.
   */
  private touchAt(t: Touch, ox: number, oy: number) {
    const fresh = t.identifier !== this.touchId;
    this.touchId = t.identifier;
    this.pointerAt(t.clientX + ox, t.clientY + oy, "touch", fresh);
  }

  /**
   * Mouse buttons click at once. Touch and pen only count as a tap: a press
   * that turns into a scroll swipe (pointercancel, or travel) is not a click.
   */
  private pressStart(e: PointerEvent, x: number, y: number) {
    if (e.button !== 0) return;
    if (e.pointerType === "mouse") this.click(x, y);
    else this.tap = { x, y, t: performance.now(), id: e.pointerId };
  }

  private pressEnd(e: PointerEvent, x: number, y: number) {
    const t = this.tap;
    this.tap = null;
    if (!t || t.id !== e.pointerId) return;
    if (Math.hypot(x - t.x, y - t.y) < 12 && performance.now() - t.t < 450) this.click(x, y);
  }

  private bind() {
    const passive = { passive: true } as AddEventListenerOptions;
    this.on(window, "pointermove", ((e: PointerEvent) => this.pointerAt(e.clientX, e.clientY, e.pointerType)) as EventListener, passive);
    this.on(window, "pointerdown", ((e: PointerEvent) => {
      // A new touch starts where the finger lands, even while a mouse rests
      // on the page (the pointer never left, so nothing else would snap it).
      // (Not a second finger, nor a hovering pen that touches down.)
      if (e.pointerType === "touch" && e.isPrimary) this.reentry = true;
      this.pointerAt(e.clientX, e.clientY, e.pointerType);
      this.pressStart(e, e.clientX, e.clientY);
    }) as EventListener, passive);
    this.on(window, "pointerup", ((e: PointerEvent) => this.pressEnd(e, e.clientX, e.clientY)) as EventListener, passive);
    this.on(window, "pointercancel", (() => (this.tap = null)) as EventListener, passive);
    this.on(window, "touchmove", ((e: TouchEvent) => {
      const t = e.touches[0];
      if (t) this.touchAt(t, 0, 0);
    }) as EventListener, passive);
    this.on(window, "touchend", (() => {
      this.rawMouse.inside = false;
    }) as EventListener, passive);
    this.on(document.documentElement, "pointerleave", (() => {
      this.rawMouse.inside = false;
    }) as EventListener, passive);
    this.on(window, "blur", (() => {
      this.rawMouse.inside = false;
    }) as EventListener, passive);
    this.on(window, "resize", (() => this.onResize()) as EventListener, passive);
    // The visit outlives a settings change (the stage is never re-created on
    // client navigation), so follow the reduced-motion preference live.
    this.on(this.motionQuery, "change", (() => {
      this.reduced = this.motionQuery.matches;
      this.flashStart = -99;
      this.sweep.start = -99;
      this.stop();
      this.start();
    }) as EventListener);
    this.on(document, "visibilitychange", (() => {
      if (document.hidden) {
        // a hidden page has no pointer: when it shows again the pointer
        // starts afresh where it is (not from where it was minutes ago)
        this.rawMouse.inside = false;
        this.stop();
      } else this.start();
    }) as EventListener);
    if (document.fonts?.ready)
      document.fonts.ready
        .then(() => {
          this.scheduleRebuild(50);
          this.text.schedule(this.t + 0.1);
        })
        .catch(() => {});
    // Page copy appears/disappears with client navigation and lazy content.
    // (Decorative live readouts are aria-hidden and do not count.)
    this.textMo = new MutationObserver((list) => {
      for (const rec of list) {
        const el = rec.target.nodeType === 1 ? (rec.target as Element) : rec.target.parentElement;
        if (el && !el.closest('[aria-hidden="true"]')) {
          this.text.schedule(this.t + 0.2);
          return;
        }
      }
    });
    this.textMo.observe(document.body, { childList: true, subtree: true, characterData: true });
    // Pages ghost DOM text that the particles are drawing (data-pghost);
    // re-map once its fade has finished.
    this.ghostMo = new MutationObserver(() => this.text.schedule(this.t + 0.7));
    this.ghostMo.observe(document.body, { attributes: true, subtree: true, attributeFilter: ["data-pghost"] });

    this.lastSize.docH = document.documentElement.scrollHeight;
    this.ro = new ResizeObserver(() => {
      const docH = document.documentElement.scrollHeight;
      if (Math.abs(docH - this.lastSize.docH) > 2) {
        this.lastSize.docH = docH;
        this.scheduleRebuild(260);
      }
    });
    this.ro.observe(document.body);

    this.mo = new MutationObserver(() => {
      // (the frame loop fades over to snow and back)
      this.snowy = document.documentElement.classList.contains("theme-christmas");
      const light = document.documentElement.classList.contains("theme-white");
      // The frame loop fades the particles out, switches mode, fades in.
      // Scenes may pick theme-specific sources (dark ink needs a light
      // photo), so rebuild while the layer is faded out.
      if (light !== this.light) {
        this.light = light;
        this.scheduleRebuild(60);
      }
    });
    this.mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  }

  private onResize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    // Mobile browser bars change the height constantly while scrolling;
    // only width changes or big height changes warrant new shapes.
    const big = Math.abs(w - this.w) > 1 || Math.abs(h - this.h) > 140;
    this.measure();
    this.gl?.resize(this.w, this.h, this.dpr);
    this.net.resize(this.w, this.h, Math.min(this.dpr, 2));
    this.text.schedule(this.t + 0.15);
    if (big) this.scheduleRebuild(220);
  }

  private click(x: number, y: number) {
    if (this.reduced || this.quiet) return;
    const k = this.clickHead;
    this.clickHead = (k + 1) % 4;
    this.clicks[k * 4] = x;
    this.clicks[k * 4 + 1] = y;
    this.clicks[k * 4 + 2] = 0;
    this.clicks[k * 4 + 3] = Math.max(0, this.opt("clickStrength"));
    this.clickAge[k] = 0;
    if (this.cfg.web) this.net.pulse(x, y);
    if (this.opt("clickFlash")) this.triggerFlash(0.3);
  }

  private triggerFlash(hold: number) {
    this.flashStart = this.t;
    this.flashHold = hold;
    this.sweep.start = -99;
  }

  /* --------------------------------------------------------------- config */

  private opt<K extends keyof typeof DEFAULTS>(k: K): (typeof DEFAULTS)[K] {
    if (this.snowing && SNOW[k] !== undefined) return SNOW[k] as (typeof DEFAULTS)[K];
    const v = this.cfg[k as keyof PageConfig];
    return (v === undefined ? DEFAULTS[k] : v) as (typeof DEFAULTS)[K];
  }

  /** snow is falling: the Christmas theme, on pages behind the content */
  private get snowing() {
    return this.snowNow && this.cfg.layer !== "front";
  }

  /** the page answers clicks itself while it snows (see SnowLook.quiet) */
  private get quiet() {
    return this.snowing && !!this.cfg.snow?.quiet;
  }

  /**
   * ...so no click wave or flash carries over into it from the click that
   * brought it (a nav link, a theme button): a wave still running would
   * sweep its snow into arcs, a flash hold the shapes it lets go of.
   */
  private hushClicks() {
    if (!this.quiet) return;
    for (let c = 0; c < 4; c++) this.clicks[c * 4 + 3] = 0;
    this.flashStart = -99;
    this.sweep.start = -99;
  }

  /** share of the loose particles drawn as snow */
  private freePop() {
    const d = this.cfg.snow?.density;
    if (d === undefined) return SNOW_FREE_POP;
    return clamp((d * this.w * this.h) / 1e4 / Math.max(1, this.count), 0.005, 1);
  }

  private startGather(scene: number, x0: number, x1: number, hold: number) {
    if (this.reduced || !this.snowing || !this.ready || scene < 0 || scene >= this.cfg.scenes.length) return;
    const g = this.gath;
    const t = this.t;
    hold = Math.max(0, hold);
    // A pointer resting where it clicked would hold a hole open in the
    // shapes it gathered: the parting waits until it moves on.
    g.px = this.rawMouse.x;
    g.py = this.rawMouse.y;
    g.open = 0;
    if (g.scene === scene && t < g.releaseAt + GATHER_RELEASE) {
      // formed, or still forming, or letting go: hold on (from when it is whole)
      g.releaseAt = Math.max(t, g.start + GATHER_SWEEP) + hold;
      return;
    }
    g.scene = scene;
    g.start = t;
    g.x0 = x0 - 60;
    g.x1 = x1 + 60;
    g.releaseAt = t + GATHER_SWEEP + hold;
  }

  private gatherPhase(): GatherPhase {
    const g = this.gath;
    if (g.scene < 0 || !this.snowing || this.reduced) return "none";
    const t = this.t;
    if (t >= g.releaseAt + GATHER_RELEASE) return "none";
    if (t >= g.releaseAt) return "releasing";
    return t < g.start + GATHER_SWEEP ? "forming" : "held";
  }

  private holdGather(hold: number) {
    const p = this.gatherPhase();
    if (p !== "forming" && p !== "held") return;
    const g = this.gath;
    g.releaseAt = Math.max(g.releaseAt, Math.max(this.t, g.start + GATHER_SWEEP) + Math.max(0, hold));
  }

  setConfig(cfg: PageConfig | null) {
    const next = cfg ?? AMBIENT;
    if (next === this.cfg) return;
    this.cfg = next;
    this.cfgStart = this.t;
    this.ready = false;
    this.readyFired = false;
    this.revealMul = 0;
    this.gates.fill(1);
    this.gateT.fill(1);
    this.glows.fill(0);
    this.glowT.fill(0);
    this.joints.fill(0);
    this.overrides = next.scenes.map(() => ({}));
    this.sceneParams = next.scenes.map((s) => ({
      reveal: s.reveal ?? 0.8,
      lens: s.lens ?? 1,
      sigma: s.sigma ?? 0,
      sharpen: s.sharpen ?? 0,
      part: s.part ?? 0,
      partRadius: s.partRadius ?? 0,
      partPush: s.partPush ?? 0,
      partFloor: s.partFloor ?? 0,
    }));
    this.mixer.reset(0);
    const pal = next.palette ?? DEFAULT_PALETTE;
    this.palette = packPalette(pal);
    this.glowCol = pal.glow ?? [1, 1, 1];
    // A flash from the click that navigated here must not pull particles
    // into the previous page's shapes while the new ones are being built.
    this.flashStart = -99;
    this.sweep.start = -99;
    this.gath.scene = -1;
    this.refillUntil = -1;
    // ...and its shock wave, still running, keeps no more than this page's
    // strength (a calm page would otherwise open with a full-strength ring).
    const cs = Math.max(0, next.clickStrength ?? DEFAULTS.clickStrength);
    for (let c = 0; c < 4; c++) this.clicks[c * 4 + 3] = Math.min(this.clicks[c * 4 + 3], cs);
    this.inkOverride = null;
    this.lightNow = this.wantLight();
    // a theme fade still running when the page changes ends here: the new
    // page starts in the final state, at full alpha
    this.snowNow = this.snowy;
    this.modeFade = 1;
    this.hushClicks();
    // (a quiet page arrived at in the snow starts its snow evenly spread,
    // unseen, as when the theme turns to snow: not in the shapes or lanes
    // the last page left the particles in; a first page starts so anyway)
    this.snowAfresh = this.t > 0 && this.quiet && !this.reduced;
    this.text.schedule(this.t + 0.25);
    this.attachFrame();
    this.applyLayer();
    if (next.web) this.net.start(next.mouseRadius ?? DEFAULTS.mouseRadius);
    else this.net.stop();
    this.rebuild();
  }

  /** what the page and theme ask for */
  private wantLight() {
    return this.inkOverride ?? (this.light || !!this.cfg.ink);
  }

  /** what is being rendered right now (lags wantLight during a fade) */
  private get isLight() {
    return this.lightNow;
  }

  private applyLayer() {
    const front = this.opt("layer") === "front";
    const parent = this.canvas.parentElement;
    if (parent) parent.style.zIndex = front ? "40" : "-1";
    const blend = front ? (this.isLight ? (this.cfg.inkBlend ?? "multiply") : "screen") : "normal";
    // The fixed layer is its own stacking context, so the blend has to sit on
    // the layer itself to mix with the page underneath (on the canvases it
    // would only blend with the empty layer).
    if (parent) parent.style.mixBlendMode = blend;
    this.canvas.style.mixBlendMode = "normal";
    this.netCanvas.style.mixBlendMode = "normal";
    this.netCanvas.style.display = this.cfg.web ? "block" : "none";
  }

  private attachFrame() {
    this.detachFrame?.();
    this.detachFrame = null;
    this.frameWin = null;
    this.text.setFrame(null);
    const getFrame = this.cfg.frame;
    if (!getFrame) {
      this.lastScroll = this.scrollY = window.scrollY;
      return;
    }
    const tryAttach = () => {
      const iframe = getFrame();
      const win = iframe?.contentWindow;
      if (!iframe || !win) return false;
      let doc: Document;
      try {
        doc = win.document;
        // A fresh iframe first holds an initial about:blank document that
        // already reports "complete"; wait for the real page.
        if (!doc || doc.readyState === "loading" || doc.URL === "about:blank") return false;
      } catch {
        return false;
      }
      const off = () => iframe.getBoundingClientRect();
      const move = (e: PointerEvent) => {
        const r = off();
        this.pointerAt(e.clientX + r.left, e.clientY + r.top, e.pointerType);
      };
      const down = (e: PointerEvent) => {
        const r = off();
        // (a new touch snaps, as on the page; in the frame this also covers
        // a finger lifted after a scroll, which nothing here reports)
        if (e.pointerType === "touch" && e.isPrimary) this.reentry = true;
        this.pointerAt(e.clientX + r.left, e.clientY + r.top, e.pointerType);
        this.pressStart(e, e.clientX + r.left, e.clientY + r.top);
      };
      const up = (e: PointerEvent) => {
        const r = off();
        this.pressEnd(e, e.clientX + r.left, e.clientY + r.top);
      };
      const cancel = () => (this.tap = null);
      const touch = (e: TouchEvent) => {
        const t = e.touches[0];
        const r = off();
        if (t) this.touchAt(t, r.left, r.top);
      };
      const leave = () => {
        this.rawMouse.inside = false;
      };
      win.addEventListener("pointermove", move, { passive: true });
      win.addEventListener("pointerdown", down, { passive: true });
      win.addEventListener("pointerup", up, { passive: true });
      win.addEventListener("pointercancel", cancel, { passive: true });
      win.addEventListener("touchmove", touch, { passive: true });
      doc.documentElement.addEventListener("pointerleave", leave, { passive: true });
      this.frameWin = win;
      this.lastScroll = this.scrollY = win.scrollY;
      this.text.setFrame(iframe);
      // A reload replaces the document (and drops these listeners).
      const reload = () => {
        if (this.cfg.frame !== getFrame) return;
        this.attachFrame();
        this.scheduleRebuild(0);
      };
      iframe.addEventListener("load", reload);
      this.detachFrame = () => {
        iframe.removeEventListener("load", reload);
        win.removeEventListener("pointermove", move);
        win.removeEventListener("pointerdown", down);
        win.removeEventListener("pointerup", up);
        win.removeEventListener("pointercancel", cancel);
        win.removeEventListener("touchmove", touch);
        doc.documentElement.removeEventListener("pointerleave", leave);
      };
      return true;
    };
    if (!tryAttach()) {
      let tries = 0;
      let watched: HTMLIFrameElement | null = null;
      const unwatch = () => watched?.removeEventListener("load", late);
      const attached = () => {
        window.clearInterval(iv);
        unwatch();
        // Scenes that read the frame document were built without it.
        this.scheduleRebuild(0);
      };
      // A slow page can take longer than the polling; its load still counts.
      const late = () => {
        if (this.cfg.frame === getFrame && !this.frameWin && tryAttach()) attached();
      };
      const iv = window.setInterval(() => {
        if (this.cfg.frame !== getFrame) {
          window.clearInterval(iv);
          unwatch();
          return;
        }
        if (!watched) {
          watched = getFrame();
          watched?.addEventListener("load", late);
        }
        if (tryAttach()) attached();
        else if (tries++ > 80) window.clearInterval(iv);
      }, 150);
      this.detachFrame = () => {
        window.clearInterval(iv);
        unwatch();
      };
    }
  }

  scheduleRebuild(delay = 200) {
    window.clearTimeout(this.rebuildTimer);
    this.rebuildTimer = window.setTimeout(() => this.rebuild(), delay);
  }

  /** (Re)build every scene of the current config and upload the targets. */
  async rebuild() {
    const gl = this.gl;
    if (!gl || this.disposed) return;
    const token = ++this.buildToken;
    const cfg = this.cfg;
    const texels = TEX_W * gl.rowsPerScene;
    const ctx: BuildCtx = { w: this.w, h: this.h, count: this.count, mobile: this.mobile, light: this.light };
    this.lastSize.docH = document.documentElement.scrollHeight;
    if (!cfg.scenes.length) {
      if (token !== this.buildToken) return;
      gl.setShapes(new Float32Array(texels * 4), 1);
      this.built = [];
      this.markReady();
      return;
    }
    const results: BuiltScene[] = [];
    for (const def of cfg.scenes) {
      let parts: Part[] = [];
      try {
        parts = await def.parts(ctx);
      } catch {
        parts = [];
      }
      if (token !== this.buildToken || cfg !== this.cfg) return;
      results.push(buildScene(this.count, texels, parts));
    }
    if (token !== this.buildToken || cfg !== this.cfg || this.gl !== gl) return;
    const all = new Float32Array(texels * 4 * results.length);
    results.forEach((r, i) => all.set(r.data, i * texels * 4));
    gl.setShapes(all, results.length);
    this.built = results;
    this.markReady();
  }

  private markReady() {
    if (this.ready) return;
    this.ready = true;
    // Pages hide their DOM text once the particles carry it.
    this.text.schedule(this.t + 0.15);
    const intro = this.cfg.intro?.();
    // (a quiet page in the snow starts out snowing)
    if (intro && !this.reduced && !this.quiet) {
      this.sweep = { x0: intro.x0 - 60, x1: intro.x1 + 60, start: this.t, dur: 1.35 };
      this.flashStart = this.t;
      this.flashHold = 1.35 + (intro.hold ?? 1.1);
    }
  }

  /** Swap one part of one scene (same particle ids) without a full rebuild. */
  replacePart(scene: number, part: number, p: Part) {
    const b = this.built[scene];
    const gl = this.gl;
    if (!b || !gl || !b.slots[part]) return;
    writePart(b.data, b.slots[part], p);
    gl.updateScene(scene, b.data);
  }

  /* ----------------------------------------------------------------- loop */

  start() {
    if (this.raf || this.timer || this.disposed || this.lost || document.hidden) return;
    this.last = performance.now();
    const tick = (now: number) => {
      this.raf = 0;
      this.timer = 0;
      this.frame(now);
      if (this.disposed || this.lost || document.hidden) return;
      if (this.reduced) this.timer = window.setTimeout(() => tick(performance.now()), 100);
      else this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    if (this.timer) window.clearTimeout(this.timer);
    this.raf = 0;
    this.timer = 0;
  }

  /** QA helper: advance the simulation by `seconds` of 60 Hz steps. */
  simulate(seconds: number) {
    const n = Math.max(1, Math.round(seconds * 60));
    for (let i = 0; i < n; i++) {
      const now = performance.now();
      this.last = now - 1000 / 60;
      this.frame(now, i < n - 1);
    }
  }

  /**
   * The web over the particles (if the page has one) moves on a frame and is
   * drawn, on its own canvas. `reveal`: how far the particles are called
   * into a shape, 0..1.
   */
  private stepNet(dt: number, m: MouseState, reduced: boolean, sd: number, reveal: number) {
    if (!this.cfg.web) return;
    this.net.snowy = this.snowing;
    // (particles called into a shape have left their orbit rings)
    this.net.orbit = 1 - clamp(reveal, 0, 1);
    // (it fades through a change of theme with the particles, and takes
    // the new colours while out of sight)
    this.net.step(this.t, dt, m, this.isLight, reduced, this.revealMul * this.modeFade, reduced ? 0 : sd);
  }

  private frame(now: number, skipDraw = false) {
    const gl = this.gl;
    if (!gl) return;
    const rawDt = (now - this.last) / 1000;
    this.last = now;
    const dt = clamp(rawDt, 0.001, 1 / 20);
    this.t += dt;
    const cfg = this.cfg;

    // ---- scroll
    const win = this.frameWin ?? window;
    let sy = 0;
    try {
      sy = win.scrollY;
    } catch {
      sy = window.scrollY;
    }
    const sd = clamp(sy - this.lastScroll, -240, 240);
    this.lastScroll = sy;
    this.scrollY = sy;
    this.scrollVel += (sd / dt - this.scrollVel) * Math.min(1, dt * 8);

    // ---- pointer
    const m = this.mouse;
    const raw = this.rawMouse;
    m.idle = (now - raw.t) / 1000;
    // (a page may leave the mouse alone: PageConfig.cursor)
    const unheeded = cfg.cursor === false && !m.touch;
    m.present = raw.inside && m.moved && !unheeded;
    const k = 1 - Math.exp(-dt * 30);
    const px = m.x;
    const py = m.y;
    let snapped = false;
    if (m.moved) {
      if (m.on < 0.02 || this.reentry) {
        // The pointer comes back after leaving (or a new touch lands): start
        // where it is instead of sweeping across from where it was last, and
        // open no road across the gap.
        snapped = true;
        m.x = raw.x;
        m.y = raw.y;
        m.vx = 0;
        m.vy = 0;
        this.roadLast.ok = false;
      } else {
        m.x += (raw.x - m.x) * k;
        m.y += (raw.y - m.y) * k;
      }
    }
    this.reentry = false;
    m.jump = snapped;
    const ivx = snapped ? 0 : (m.x - px) / dt;
    const ivy = snapped ? 0 : (m.y - py) / dt;
    m.vx += (clamp(ivx, -4000, 4000) - m.vx) * Math.min(1, dt * 12);
    m.vy += (clamp(ivy, -4000, 4000) - m.vy) * Math.min(1, dt * 12);
    // The path the pointer itself took over the last half second, for the
    // parting. A pointer that comes back starts a new one; one that left
    // keeps its last, which shrinks into the spot where it left.
    const pp = this.partPath;
    if (snapped || !m.moved) {
      for (let j = 0; j < 8; j += 2) {
        pp[j] = raw.x;
        pp[j + 1] = raw.y;
      }
      this.partKnotT = this.t;
    } else if (this.t - this.partKnotT >= 0.15) {
      pp.copyWithin(2, 0, 6);
      pp[0] = raw.x;
      pp[1] = raw.y;
      this.partKnotT = this.t;
    }
    // ... and its own velocity, only lightly smoothed (the eased one lags a
    // stop or a turn by a tenth of a second).
    const pv = this.partVel;
    if (snapped || !raw.inside) {
      pv.x = 0;
      pv.y = 0;
    } else {
      const rk = 1 - Math.exp(-dt * 30);
      pv.x += (clamp((raw.x - pv.lx) / dt, -4000, 4000) - pv.x) * rk;
      pv.y += (clamp((raw.y - pv.ly) / dt, -4000, 4000) - pv.y) * rk;
    }
    pv.lx = raw.x;
    pv.ly = raw.y;
    const target = m.present ? (m.touch && m.idle > 1.2 ? 0 : 1) : 0;
    m.on += (target - m.on) * Math.min(1, dt * (target > m.on ? 6 : 2.5));
    // (gone at once: no rings or parting form round it as such a page starts)
    if (unheeded) m.on = 0;
    this.partIn += (target - this.partIn) * Math.min(1, dt * 20);

    // ---- an empty field (population 0, as on Sleev): once it has been cleared
    // there is nothing to simulate or draw, so the frame stops here. The GPU
    // stays idle and the device is not measured by a page that shows no
    // particles (a heavy page would otherwise lower the tier for the whole
    // visit). Only the lens memory keeps fading, so that no stale wake waits
    // for the next page.
    const empty = clamp(this.opt("population"), 0, 1) <= 0 && !cfg.web;
    if (!empty) this.emptyShown = false;
    else if (this.emptyShown && (!this.ready || this.readyFired)) {
      this.updateTrail(dt);
      return;
    }

    // ---- lens trail (memory of where the cursor has been)
    this.updateTrail(dt);
    gl.uploadTrail(this.trail);
    // ---- where the copy is (page text is always in the main document)
    if (this.text.update(this.t, sy, this.w, this.h, Math.abs(this.scrollVel) > 40)) gl.uploadText(this.text.canvas);

    // ---- page logic
    // (read live: a page that asks for a gathering sees it at once)
    const phaseNow = () => this.gatherPhase();
    const ctl: FrameCtl = {
      t: this.t - this.cfgStart,
      dt,
      w: this.w,
      h: this.h,
      scrollY: sy,
      scrollVel: this.scrollVel,
      mouse: m,
      mobile: this.mobile,
      reduced: this.reduced,
      light: this.isLight,
      ready: this.ready,
      scene: this.mixer.target,
      setScene: (i: number) => {
        if (i >= 0 && i < cfg.scenes.length) this.mixer.request(i);
      },
      params: (i: number, p: Partial<SceneParams>) => {
        if (this.overrides[i]) Object.assign(this.overrides[i], p);
      },
      gate: (g: number, base: number, lens = base) => {
        if (g <= 0 || g > 15) return;
        this.gateT[g * 2] = base;
        this.gateT[g * 2 + 1] = lens;
      },
      glow: (g: number, v: number) => {
        if (g >= 0 && g < 16) this.glowT[g] = v;
      },
      joints: this.joints,
      snow: this.snowing,
      flash: (hold = 0.3) => {
        this.triggerFlash(hold);
      },
      gather: (scene: number, x0: number, x1: number, hold: number) => {
        this.startGather(scene, x0, x1, hold);
      },
      get gathered() {
        return phaseNow();
      },
      holdGather: (hold: number) => {
        this.holdGather(hold);
      },
      refill: () => {
        if (this.snowing && !this.reduced) this.refillUntil = this.t + REFILL_WINDOW;
      },
      pulse: (x: number, y: number) => {
        this.click(x, y);
      },
      scan: (x: number, width: number, strength: number) => {
        // A sweeping bar is motion: none with reduced motion.
        if (!this.reduced) this.scanU = [x, Math.max(1, width), strength, 0];
      },
      replace: (scene: number, part: number, p: Part) => {
        this.replacePart(scene, part, p);
      },
      ink: (v: boolean | null) => {
        this.inkOverride = v;
      },
    };
    this.scanU = [0, 1, 0, 0];
    if (cfg.onFrame) {
      try {
        cfg.onFrame(ctl);
      } catch (e) {
        if (process.env.NODE_ENV !== "production") console.error(e);
      }
    }

    // ---- light/ink mode changes fade through transparent
    const inkFade = cfg.inkFade && !this.reduced ? 1 / cfg.inkFade : 0;
    // snow only shows behind the page: front-layer pages follow the theme at once
    if (cfg.layer === "front") this.snowNow = this.snowy;
    const snowSwitch = this.snowy !== this.snowNow;
    if (this.wantLight() !== this.lightNow || snowSwitch) {
      const fadeK = snowSwitch ? 2.5 : inkFade || 6;
      this.modeFade = Math.max(0, this.modeFade - dt * fadeK);
      if (this.modeFade === 0) {
        this.lightNow = this.wantLight();
        this.snowNow = this.snowy;
        this.applyLayer();
        // (snow gathered into the shapes does not outlast the snow)
        if (!this.snowing) this.gath.scene = -1;
        this.hushClicks();
        // (out of sight now: a quiet page's snow starts evenly spread, not
        // where the other theme's dust lay or a click wave swept it)
        this.snowAfresh = this.quiet && !this.reduced;
      }
    } else {
      this.modeFade = Math.min(1, this.modeFade + dt * (inkFade || 4));
    }

    // ---- smoothing of controls
    const gk = 1 - Math.exp(-dt * 7);
    for (let i = 0; i < 32; i++) this.gates[i] += (this.gateT[i] - this.gates[i]) * gk;
    for (let i = 0; i < 16; i++) this.glows[i] += (this.glowT[i] - this.glows[i]) * gk;
    this.mixer.step(this.reduced ? 1 : dt);
    if (this.ready) this.revealMul = Math.min(1, this.revealMul + dt / 0.9);

    for (let c = 0; c < 4; c++) {
      this.clickAge[c] += dt;
      this.clicks[c * 4 + 2] = this.clickAge[c];
      if (this.clickAge[c] > CLICK_LIFE) this.clicks[c * 4 + 3] = 0;
    }

    // Flash: rises instantly, holds, then fades.
    const fe = this.t - this.flashStart;
    let flash = 0;
    if (fe >= 0 && fe < this.flashHold + 1.5) flash = fe < this.flashHold ? 1 : 1 - (fe - this.flashHold) / 1.5;
    flash = flash * flash * (3 - 2 * flash);
    let sweepX = 1e6;
    const se = this.t - this.sweep.start;
    if (se >= 0 && se < this.sweep.dur + 0.1) {
      const u = clamp(se / this.sweep.dur, 0, 1);
      const e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
      sweepX = this.sweep.x0 + (this.sweep.x1 - this.sweep.x0) * e;
    }
    // Snow gathered into a scene's shapes: its front (eased out, so the snow
    // takes off at the click), how far the release has got, and the scene
    // (+1; 0 none).
    const gather: [number, number, number, number] = [0, 70, 0, 0];
    const gs = this.gath;
    if (gs.scene >= 0) {
      if (!this.snowing || this.reduced || this.t >= gs.releaseAt + GATHER_RELEASE) gs.scene = -1;
      else {
        const u = clamp((this.t - gs.start) / GATHER_SWEEP, 0, 1);
        const e = 1 - (1 - u) * (1 - u);
        gather[0] = gs.x0 + (gs.x1 - gs.x0) * e;
        gather[2] = clamp((this.t - gs.releaseAt) / GATHER_RELEASE, 0, 1);
        gather[3] = gs.scene + 1;
      }
    }
    // Copy that comes and goes with a gathering (the Christmas Home's lines
    // and buttons) has faded in or out a moment after its phase changes: map
    // the copy again then, so the snow is dimmed behind what shows and only there.
    const phase = this.gatherPhase();
    if (phase !== this.gathPhase) {
      this.gathPhase = phase;
      this.text.schedule(this.t + 0.9);
    }
    // (the parting comes back in once the pointer has moved on from where it clicked)
    let partGate = 1;
    if (gs.scene >= 0) {
      if (gs.open === 0 && Math.hypot(raw.x - gs.px, raw.y - gs.py) > 24) gs.open = 0.001;
      if (gs.open > 0) gs.open = Math.min(1, gs.open + dt * 2.5);
      partGate = gs.open;
    }
    // this page's own snowfall, if it has one
    const look = this.snowing ? this.cfg.snow : undefined;
    // ...taking over from shapes (FrameCtl.refill)
    const refillOn = this.snowing && !this.reduced && this.t < this.refillUntil ? 1 : 0;

    const pa = this.paramsFor(this.mixer.a);
    const pb = this.paramsFor(this.mixer.b);
    // Parting follows a mouse or pen: a finger drag is a page scroll, and
    // reduced motion keeps the shapes still.
    const partOn = this.reduced || m.finger ? 0 : 1;
    const qa = this.partFor(this.mixer.a);
    const qb = this.partFor(this.mixer.b);
    // A wide parting centres a little ahead of a moving pointer (7.5 ms
    // along its velocity): the particles need a moment to give way, and a
    // quick sweep would find the letters still standing where the pointer
    // is. With the short reach of a narrow window (140 px or less; the lead
    // comes in over the next 10) it does not: there the hole a resting
    // pointer keeps is too small to cover that lead, and the front of a
    // pointer that stops dead would stay open.
    const lead = this.reduced ? 0 : 0.0075 * clamp(((qa[0] > 0 ? qa[1] : qb[1]) - 140) / 10, 0, 1);
    let flow = this.opt("flow");
    // A phone sees a narrow slice of the noise field, so the loose particles
    // would pile into one or two banks; a finer field keeps several filaments.
    const fscale = clamp(1300 / Math.max(this.w, this.h, 1), 1, 1.7);
    const reduced = this.reduced;
    const mm = this.opt("mouseMode");
    // Snow sways rather than swirls.
    if (this.snowing) flow = look?.flow ?? [flow[0], flow[1] * 0.8, Math.min(flow[2], 70)];
    // Orbit rings: about the same few hundred ring particles whatever the
    // tier (a fixed share would turn the rings into solid hoops on big ones).
    const full0 = this.count * clamp(this.opt("population"), 0, 1);
    const orbit: [number, number, number, number] = [clamp(700 / Math.max(1, full0), 0, 0.2), 240, 1.6, 0];

    gl.step({
      dt: reduced ? 0.016 : dt,
      time: reduced ? 0 : this.t,
      scroll: sy,
      scrollDelta: reduced ? 0 : sd,
      mouse: [m.x, m.y],
      mouseVel: reduced ? [0, 0] : [m.vx, m.vy],
      mouseOn: reduced ? 0 : m.on,
      mouseRadius: this.opt("mouseRadius"),
      mouseMode: mm,
      sceneA: this.mixer.a,
      sceneB: this.mixer.b,
      mix: this.mixer.mix,
      paramA: pa,
      paramB: pb,
      groups: this.gates,
      glow: this.glows,
      joints: this.joints,
      flash: reduced || !this.ready ? 0 : flash,
      clicks: this.clicks,
      flow: reduced ? [flow[0] * fscale, 0, 0] : [flow[0] * fscale, flow[1], flow[2]],
      drift: reduced ? [0, 0] : look?.fall !== undefined ? [0, look.fall] : this.opt("drift"),
      fallPow: 1 + Math.max(0, look?.parallax ?? 0),
      mouseK: this.opt("mouseStrength"),
      clump: clamp(this.opt("clump"), 0, 1),
      orbit,
      part: [qa[0] * partOn * partGate, qb[0] * partOn * partGate, qa[1], qb[1]],
      // (the eased pointer trails a quick sweep by tens of px: a path must
      // open where the pointer is)
      partAt: [raw.x + this.partVel.x * lead, raw.y + this.partVel.y * lead],
      partX: [qa[2], qb[2], qa[3], qb[3]],
      partPath: this.partPath,
      partOn: reduced ? 0 : this.partIn,
      teleport: reduced,
      sweep: [sweepX, 70],
      gather,
      refill: [refillOn, look && !reduced ? 1 : 0, this.snowAfresh ? 1 : 0],
    });
    this.snowAfresh = false;

    if (skipDraw) {
      // (the web has its own canvas: it moves on all the same)
      this.stepNet(dt, m, reduced, sd, pa[0] + (pb[0] - pa[0]) * this.mixer.mix);
      return;
    }
    // Additive light grows with particle density, so dense set-ups (high
    // tiers, small screens) dim each particle to keep the field from blowing
    // out. Reference: 32k particles on 1440x900.
    const full = this.count / Math.max(1, this.w * this.h);
    // A sparse field (population < 1) keeps the density it has at the
    // reference: a phone holds fewer particles, but on far less area.
    const pop0 = clamp(this.opt("population"), 0, 1);
    const pop = pop0 < 1 ? pop0 * Math.min(1, 0.0253 / full) : 1;
    const density = full * pop;
    const dk = clamp(Math.pow(0.0253 / density, 0.4), 0.6, 1);
    const dks = clamp(Math.pow(0.0253 / density, 0.25), 0.72, 1);
    const soft = clamp(this.opt("softness"), 0, 1);
    gl.render({
      // phones get slightly larger dots to stay visible; soft motes are
      // already large and would turn into blotches
      size: this.opt("size") * (this.mobile ? 1.15 - 0.35 * soft : 1),
      streak: reduced ? 0 : this.opt("streak"),
      hue: this.opt("hue"),
      light: this.isLight,
      alpha: this.modeFade,
      freeAlpha: this.opt("freeAlpha") * (this.isLight ? 1.1 : 1) * dk,
      shapeAlpha: this.opt("shapeAlpha") * dks,
      scan: this.scanU,
      textDim: this.opt("textDim"),
      palette: this.snowing ? SNOW_PACKED : this.palette,
      pop,
      warm: clamp(this.opt("warmth"), 0, 1),
      warmCol: this.snowing ? (SNOW_PALETTE.glow as Rgb) : this.glowCol,
      soft,
      time: reduced ? 0 : this.t,
      sparkle: clamp(this.cfg.sparkle ?? 0, 0, 1),
      freePop: this.snowing ? this.freePop() : 1,
      freeSize: this.snowing ? (look?.size ?? SNOW_FREE_SIZE) : 1,
      snow: look ? [clamp(look.depth ?? 0, 0, 1), reduced ? 0 : Math.max(0, look.sway ?? 0), clamp(look.glints ?? 0, 0, 1), clamp(look.alpha ?? 0.8, 0, 1)] : [0, 0, 0, 0],
      refillOn,
      clicks: this.clicks,
    });
    // (with population 0 that render cleared the canvas)
    if (empty) this.emptyShown = true;

    this.stepNet(dt, m, reduced, sd, pa[0] + (pb[0] - pa[0]) * this.mixer.mix);

    if (this.ready && !this.readyFired) {
      this.readyFired = true;
      try {
        cfg.onReady?.();
      } catch {
        /* page gone */
      }
      // Pages fade out the text the particles now carry; map the copy again
      // once that fade is over so the particle text is not dimmed as copy.
      this.text.schedule(this.t + 0.85);
    }
    this.adapt(rawDt);
  }

  private paramsFor(i: number): [number, number, number, number] {
    const base = this.sceneParams[i];
    if (!base) return [0, 0, 0, 0];
    const o = this.overrides[i] ?? {};
    const lens = o.lens ?? base.lens;
    // Reduced motion: no intro sweep or wandering lens, so shapes that are
    // normally found with the lens stand plainly visible instead.
    const reveal = Math.max(o.reveal ?? base.reveal, this.reduced ? 0.6 * lens : 0);
    const r = reveal * this.revealMul;
    const l = lens * this.revealMul;
    return [r, l, o.sigma ?? base.sigma, o.sharpen ?? base.sharpen];
  }

  /** pointer parting of scene i: strength, radius (px), push (px), floor (page y, px; 0 none) */
  private partFor(i: number): [number, number, number, number] {
    const base = this.sceneParams[i];
    if (!base) return [0, 1, 1, 0];
    const o = this.overrides[i] ?? {};
    const k = Math.max(0, o.part ?? base.part);
    let r = o.partRadius ?? base.partRadius;
    r = r > 0 ? r : Math.max(1, this.opt("mouseRadius"));
    const push = o.partPush ?? base.partPush;
    return [k, r, push > 0 ? push : r, Math.max(0, o.partFloor ?? base.partFloor)];
  }

  private updateTrail(dt: number) {
    const c = this.tctx;
    const tw = this.trail.width;
    const th = this.trail.height;
    const memory = Math.max(0.15, this.opt("memory"));
    this.fadeAcc += dt;
    if (this.fadeAcc >= 0.05) {
      const k = 1 - Math.exp((-this.fadeAcc * 2.3) / memory);
      this.fadeAcc = 0;
      c.globalCompositeOperation = "source-over";
      c.fillStyle = `rgba(0,0,0,${k})`;
      c.fillRect(0, 0, tw, th);
    }
    const sx = tw / this.w;
    const sy = th / this.h;
    const R = this.opt("lens") * (this.mobile ? 0.8 : 1);
    const m = this.mouse;
    // The memory keeps the brightest value seen ("lighten"), not a sum: summed
    // every frame, a resting lens saturated into a flat disc with a hard rim,
    // so shapes showed up inside a clean circle like a clipping bug. Taking the
    // maximum keeps the soft profile, and a moving lens leaves a fading wake.
    // (Opaque grey stops: with "lighten" a translucent white would still
    // add up frame after frame; an opaque grey gives exactly max(old, new).)
    c.globalCompositeOperation = "lighten";
    const grey = (v: number) => {
      const q = Math.round(clamp(v, 0, 1) * 255);
      return `rgb(${q},${q},${q})`;
    };
    const blob = (x: number, y: number, r: number, a: number) => {
      if (a <= 0.01) return;
      const g = c.createRadialGradient(x * sx, y * sy, 0, x * sx, y * sy, r * sx);
      // a soft bell: full in the middle, fading over the outer half, no rim
      g.addColorStop(0, grey(a));
      g.addColorStop(0.25, grey(a * 0.92));
      g.addColorStop(0.5, grey(a * 0.62));
      g.addColorStop(0.72, grey(a * 0.3));
      g.addColorStop(0.88, grey(a * 0.1));
      g.addColorStop(1, "rgb(0,0,0)");
      c.fillStyle = g;
      c.beginPath();
      c.arc(x * sx, y * sy, r * sx, 0, Math.PI * 2);
      c.fill();
    };
    // A soft core with lobes drifting around it: the patch of focus keeps
    // changing its outline, so it reads as a living lens rather than a disc.
    const t = this.reduced ? 0 : this.t;
    const lens = (x: number, y: number, r: number, a: number, seed: number) => {
      blob(x, y, r * 0.78, a);
      for (let i = 0; i < 5; i++) {
        const ph = seed + i * 2.39996;
        const ang = ph + t * (0.21 + 0.06 * i) * (i % 2 ? 1 : -1) + 0.7 * Math.sin(t * 0.29 + ph * 1.7);
        const d = r * (0.36 + 0.2 * Math.sin(t * 0.41 + ph * 2.3));
        const rr = r * (0.5 + 0.16 * Math.sin(t * 0.35 + ph * 0.8));
        blob(x + Math.cos(ang) * d, y + Math.sin(ang) * d * 0.9, rr, a * (0.62 + 0.18 * Math.sin(t * 0.5 + ph)));
      }
    };
    if (m.on > 0.01) lens(m.x, m.y, R * 1.2, m.on, 0.7);
    // A moving pointer opens a road: a flat-topped band along its path, so
    // the shapes it crosses come into full focus behind it and close again
    // as the memory fades. Only motion draws it; a resting pointer keeps the
    // soft lens above (a flat disc under a still pointer read as a clipped
    // window). Finger drags are page scrolls, so touch draws no road.
    const roadK = clamp(this.opt("road"), 0, 1) * m.on * (m.touch || this.reduced ? 0 : 1);
    const sp = Math.hypot(m.vx, m.vy);
    const ramp = clamp((sp - 40) / 220, 0, 1);
    const rk = roadK * ramp * ramp * (3 - 2 * ramp);
    const last = this.roadLast;
    if (rk > 0.01 && last.ok) {
      const dx = m.x - last.x;
      const dy = m.y - last.y;
      const len = Math.hypot(dx, dy);
      // (a pointer that comes back, after leaving the window or a hidden
      // tab, is snapped and skips a segment, so a segment is always a path
      // the pointer took; this only guards against hitches)
      if (len < R * 2.5) {
        const rr = R * 0.95;
        const n = Math.max(1, Math.ceil(len / (rr * 0.16)));
        for (let i = 1; i <= n; i++) {
          const x = (last.x + (dx * i) / n) * sx;
          const y = (last.y + (dy * i) / n) * sy;
          const g = c.createRadialGradient(x, y, 0, x, y, rr * sx);
          g.addColorStop(0, grey(rk));
          g.addColorStop(0.5, grey(rk));
          g.addColorStop(0.66, grey(rk * 0.86));
          g.addColorStop(0.78, grey(rk * 0.55));
          g.addColorStop(0.89, grey(rk * 0.24));
          g.addColorStop(1, "rgb(0,0,0)");
          c.fillStyle = g;
          c.beginPath();
          c.arc(x, y, rr * sx, 0, Math.PI * 2);
          c.fill();
        }
      }
    }
    last.x = m.x;
    last.y = m.y;
    last.ok = m.on > 0.01;
    // Autonomous lens while nobody is steering (always on touch screens): a
    // broad, faint drift of focus rather than a second cursor.
    const idle = !m.present || m.idle > 5;
    if (this.opt("wander") && idle && !this.reduced) {
      const wt = this.t * 0.11 + this.wanderSeed;
      const x = this.w * (0.5 + 0.38 * Math.sin(wt * 1.3) * Math.cos(wt * 0.47));
      const y = this.h * (0.5 + 0.34 * Math.sin(wt * 0.9 + 1.1));
      lens(x, y, R * 1.5, 0.5, 3.1);
    }
    c.globalCompositeOperation = "source-over";
  }

  private adapt(rawDt: number) {
    if (this.forced || this.reduced) return;
    const p = this.perf;
    if (p.settled) return;
    p.since += rawDt;
    if (p.since < 2.5 || rawDt > 0.25) return; // warm-up, ignore hitches/tab switches
    p.acc += rawDt;
    p.n++;
    if (p.n < 120) return;
    const avg = p.acc / p.n;
    p.acc = 0;
    p.n = 0;
    if (avg <= 1 / 42) {
      p.before = 0;
      return;
    }
    // A slow cadence that a lighter tier did not speed up is a refresh cap
    // (power saving, 30 Hz displays), not GPU load: stop stepping down.
    if (p.before && avg > p.before * 0.88) {
      p.settled = true;
      return;
    }
    if (this.tier === 0 || !this.gl) return;
    p.before = avg;
    this.tier -= avg > 1 / 24 && this.tier > 1 ? 2 : 1;
    this.count = TIERS[this.tier];
    // Keep every particle where it is and simply run fewer of them (parts
    // take shuffled ids, so shapes thin out evenly), then rebuild targets.
    this.gl.setActiveCount(this.count);
    this.rebuild();
    p.since = 0;
  }


  dispose() {
    this.disposed = true;
    this.stop();
    // Hand the layer back in its resting (back, unblended) style: a 2D
    // fallback field must not inherit a front page's stacking and blend.
    const layer = this.canvas.parentElement;
    if (layer) {
      layer.style.zIndex = "-1";
      layer.style.mixBlendMode = "normal";
    }
    window.clearTimeout(this.rebuildTimer);
    for (const [t, type, fn, opts] of this.handlers) t.removeEventListener(type, fn, opts);
    this.handlers = [];
    this.detachFrame?.();
    this.ro?.disconnect();
    this.mo?.disconnect();
    this.textMo?.disconnect();
    this.ghostMo?.disconnect();
    this.canvas.removeEventListener("webglcontextlost", this.onLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onRestored);
    try {
      this.gl?.dispose();
    } catch {
      /* ignore */
    }
    this.gl = null;
  }

  /** for debugging and QA */
  get info() {
    const g = this.gath;
    return {
      count: this.count,
      tier: this.tier,
      dpr: this.dpr,
      ready: this.ready,
      scene: this.mixer.target,
      key: this.cfg.key,
      idle: this.emptyShown,
      snowing: this.snowing,
      // seconds into the gathering and until it lets go (null: none)
      gather: g.scene < 0 ? null : { scene: g.scene, age: +(this.t - g.start).toFixed(2), release: +(g.releaseAt - this.t).toFixed(2) },
      phase: this.gatherPhase(),
      // seconds the snow still takes over from shapes (0: not now)
      refill: +Math.max(0, this.refillUntil - this.t).toFixed(2),
    };
  }
}
