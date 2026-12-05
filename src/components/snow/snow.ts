/**
 * Christmas theme: the snow in front of the page.
 *
 * The GPU field behind the page carries the faint, distant snowfall; this
 * layer is the near air. Larger flakes fall, sway and lean with a slow
 * breeze, swirl away from the cursor and lag a little behind the page when
 * it scrolls, as if they hung in the air between the reader and the page.
 *
 * Snow settles in two places: a drift along the bottom of the window, and
 * small caps on the top edges of headings, images and buttons, which ride
 * along with their elements as the page scrolls. People can sweep a groove
 * through the drift, hold the button to gather a snowball and flick it, and
 * three balls dropped on one spot make a snowman. On touch screens a tap
 * makes a flurry instead: finger drags are page scrolls there.
 *
 * Coordinates are CSS pixels of the viewport. Cap positions are cached
 * relative to the document whenever the page is measured (about once a
 * second) and placed with the current scroll offset every frame, so they
 * follow their elements without reading layout in the frame loop.
 */

const TAU = Math.PI * 2;

/** drift and cap columns, CSS px apart */
const DRIFT_COL = 4;
const CAP_COL = 3;

const MAX_PARTICLES = 600;
const MAX_SURFACES = 40;
const MAX_BALLS = 8;
const MAX_SNOWMEN = 3;
const MAX_SPLATS = 8;

const WIND_RADIUS = 160;
const GATHER_RADIUS = 140;
const BALL_GRAVITY = 1600;
const MAX_THROW = 2200;

const SURFACE_SELECTOR = "[data-snow], h1, h2, h3, img, video, button, [data-pword]";
const TEXT_SELECTOR = "h1, h2, h3, [data-pword]";
const SKIP_SURFACE = "nav, [data-nosnow]";
/**
 * Pressing on any of these is ordinary use of the page, never a snowball;
 * nor is a press on the navigation or a dialog, which sit above the snow.
 */
const NO_SNOWBALL =
  "a,button,input,textarea,select,label,summary,[role=button],[contenteditable],p,li,h1,h2,h3,h4,h5,h6,[data-nosnow],nav,dialog,[role=dialog],[aria-modal=true]";
/** The canvas's z-index: positioned things stacked higher cover the snow. */
const SNOW_Z = 15;
/**
 * Milliseconds per query for measuring new headings. A glyph seen for the
 * first time is the slow part (one that needs a fallback font can take a
 * millisecond), so the deadline is checked glyph by glyph.
 */
const MEASURE_MS = 1;

/* transient particle kinds */
/** a loose flake: drifts down and sways (flurries, flakes a snowball let go) */
const P_FLAKE = 0;
/** a bit of packed snow: thrown, falls under gravity, joins the drift */
const P_CLUMP = 1;
/** sparkles: no gravity, fade quickly */
const P_STAR = 2;
const P_GOLD = 3;
/** a soft cloud that swells and fades */
const P_PUFF = 4;
/** a flake spiralling into the snowball being gathered */
const P_VORTEX = 5;

const SNOW_TOP = "#ffffff";
const SNOW_MID = "#e6eef8";
const SNOW_LOW = "#c9d6e8";
const CAP_EDGE = "rgba(120,140,170,0.25)";
const BALL_EDGE = "rgba(150,170,200,0.4)";
const SPLAT_FILL = "#f6f9fe";
const SPLAT_EDGE = "rgba(150,170,200,0.45)";
const SPLAT_TRAIL = "rgba(226,236,250,1)";
const COAL = "#1a1a1a";
const CARROT = "#ff8c1a";
const CARROT_SHADE = "#d96d0c";
const TWIG = "#5b3a1e";
const SCARF = "#d63a3a";
const SCARF_SHADE = "#a82c2c";

/** how a plough ridge spreads over the columns ahead of a sweep */
const RIDGE = [0.34, 0.3, 0.22, 0.14];

/** Text in the case the page shows it in (text-transform), for measuring. */
function cased(text: string, tt: string) {
  return tt === "uppercase" ? text.toUpperCase() : tt === "lowercase" ? text.toLowerCase() : text;
}

const CJK = /[㐀-䶿一-鿿가-힣豈-﫿]/g;

/**
 * Text for measuring. CJK ideographs fill one design box and top out
 * within a pixel or two, so each is read as 国. Hangul syllables do not
 * (고 tops out about 0.08 em under 가): the initial, the vowel and whether
 * there is a final move the top, while which final it is hardly matters
 * (within the 0.035 em measureLines allows). So each is read as the
 * syllable with its initial and vowel and ㄱ for any final: at most 798
 * for a font to measure, not 11,172, each new one a font fallback lookup.
 */
function sampled(text: string) {
  return text.replace(CJK, (c) => {
    const i = c.charCodeAt(0) - 0xac00;
    if (i < 0 || i > 11171) return "国";
    return String.fromCharCode(0xac00 + i - (i % 28) + (i % 28 ? 1 : 0));
  });
}

function clamp(v: number, a: number, b: number) {
  return v < a ? a : v > b ? b : v;
}

function smoothstep(e0: number, e1: number, x: number) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function rand(a: number, b: number) {
  return a + Math.random() * (b - a);
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth 1D value noise in -1..1 on a seeded lattice. */
function makeNoise(seed: number) {
  const rnd = mulberry32(seed);
  const v = new Float32Array(256);
  for (let i = 0; i < 256; i++) v[i] = rnd() * 2 - 1;
  return (x: number) => {
    const i = Math.floor(x);
    const f = x - i;
    const a = v[i & 255];
    const b = v[(i + 1) & 255];
    return a + (b - a) * f * f * (3 - 2 * f);
  };
}

/**
 * Loose snow settles: crests and dips between neighbouring columns (of
 * a..b) soften a little each step, small ones fast, a wide groove slowly.
 */
function soften(h: Float32Array, a: number, b: number, k: number) {
  let prev = h[a];
  for (let i = a + 1; i < b; i++) {
    const cur = h[i];
    h[i] = cur + k * (prev + h[i + 1] - 2 * cur);
    prev = cur;
  }
}

/**
 * Angle of repose: wherever neighbouring columns (of a..b) differ by more
 * than `slope`, part of the difference slides down. Volume is kept;
 * alternating the sweep direction keeps the slide from drifting one way.
 */
function relax(h: Float32Array, a: number, b: number, slope: number, k: number, backwards: boolean) {
  for (let j = a; j < b; j++) {
    const i = backwards ? a + b - 1 - j : j;
    const d = h[i] - h[i + 1];
    if (d > slope) {
      const m = (d - slope) * k;
      h[i] -= m;
      h[i + 1] += m;
    } else if (d < -slope) {
      const m = (-d - slope) * k;
      h[i] += m;
      h[i + 1] -= m;
    }
  }
}

/** distance from (px, py) to the segment a-b */
function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1) : 0;
  return Math.hypot(px - ax - dx * t, py - ay - dy * t);
}

function isVisible(el: Element) {
  if (typeof el.checkVisibility === "function") return el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const cs = getComputedStyle(el);
  return cs.visibility !== "hidden" && cs.opacity !== "0" && cs.display !== "none";
}

/* ------------------------------------------------------------------ sprites */

function makeSprite(size: number, paint: (x: CanvasRenderingContext2D, s: number) => void) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const x = c.getContext("2d");
  if (x) paint(x, size);
  return c;
}

/** Sprite size per unit flake radius: the bright core fills 0.3 of the sprite. */
const ROUND_SCALE = 2 / 0.3;

/** A soft round flake: bright core, a faint blue glow around it. */
function roundSprite() {
  return makeSprite(64, (x, s) => {
    const c = s / 2;
    const g = x.createRadialGradient(c, c, 0, c, c, c);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.2, "rgba(252,253,255,1)");
    g.addColorStop(0.32, "rgba(238,245,255,0.82)");
    g.addColorStop(0.45, "rgba(214,229,255,0.3)");
    g.addColorStop(0.68, "rgba(190,212,255,0.09)");
    g.addColorStop(1, "rgba(190,212,255,0)");
    x.fillStyle = g;
    x.fillRect(0, 0, s, s);
  });
}

/** Sprite size per unit flake radius for crystals (arms reach ~2 radii). */
const CRYSTAL_SCALE = 5;
const CRYSTAL_ARM = 26;

/** Six-armed crystals: fern, stellar plate, studded star, sectored. */
function crystalSprite(variant: number) {
  return makeSprite(64, (x, s) => {
    const c = s / 2;
    const glow = x.createRadialGradient(c, c, 0, c, c, c);
    glow.addColorStop(0, "rgba(225,238,255,0.42)");
    glow.addColorStop(0.35, "rgba(205,224,255,0.14)");
    glow.addColorStop(1, "rgba(205,224,255,0)");
    x.fillStyle = glow;
    x.fillRect(0, 0, s, s);
    x.translate(c, c);
    x.strokeStyle = "#f7fbff";
    x.fillStyle = "#f7fbff";
    x.lineCap = "round";
    x.lineJoin = "round";
    const L = CRYSTAL_ARM;
    // a pair of side branches leaving the arm at `at`, angled towards the tip
    const branch = (at: number, len: number) => {
      x.moveTo(0, -at);
      x.lineTo(-len * 0.866, -at - len * 0.5);
      x.moveTo(0, -at);
      x.lineTo(len * 0.866, -at - len * 0.5);
    };
    for (let k = 0; k < 6; k++) {
      x.save();
      x.rotate((k * Math.PI) / 3);
      x.beginPath();
      x.lineWidth = variant === 2 ? 3.8 : 3;
      x.moveTo(0, 0);
      x.lineTo(0, -L);
      if (variant === 0) {
        branch(L * 0.36, L * 0.32);
        branch(L * 0.6, L * 0.28);
        branch(L * 0.82, L * 0.16);
      } else if (variant === 1) {
        branch(L * 0.62, L * 0.26);
      } else if (variant === 2) {
        branch(L * 0.5, L * 0.22);
      } else {
        branch(L * 0.4, L * 0.24);
        branch(L * 0.7, L * 0.2);
      }
      x.stroke();
      if (variant === 1) {
        x.beginPath();
        x.moveTo(0, -L - 3.5);
        x.lineTo(3, -L + 0.5);
        x.lineTo(0, -L + 4);
        x.lineTo(-3, -L + 0.5);
        x.closePath();
        x.fill();
      } else if (variant === 2) {
        x.beginPath();
        x.arc(0, -L, 3, 0, TAU);
        x.fill();
      }
      x.restore();
    }
    x.beginPath();
    if (variant === 1) {
      for (let k = 0; k < 6; k++) {
        const a = (k * Math.PI) / 3 + Math.PI / 6;
        const px = Math.cos(a) * L * 0.32;
        const py = Math.sin(a) * L * 0.32;
        if (k === 0) x.moveTo(px, py);
        else x.lineTo(px, py);
      }
      x.closePath();
      x.globalAlpha = 0.6;
      x.fill();
      x.globalAlpha = 1;
      x.lineWidth = 1.8;
      x.stroke();
    } else {
      x.arc(0, 0, 3.4, 0, TAU);
      x.fill();
    }
  });
}

/** Sprite size per unit radius for packed bits of snow. */
const CLUMP_SCALE = 2 / 0.72;

function clumpSprite() {
  return makeSprite(32, (x, s) => {
    const c = s / 2;
    const g = x.createRadialGradient(c - 2.5, c - 3, 0, c, c, c);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.5, "rgba(248,251,255,1)");
    g.addColorStop(0.72, "rgba(226,235,248,0.95)");
    g.addColorStop(0.85, "rgba(206,220,240,0.35)");
    g.addColorStop(1, "rgba(206,220,240,0)");
    x.fillStyle = g;
    x.fillRect(0, 0, s, s);
  });
}

/** Sprite size per unit ray length for the four-point glints. */
const STAR_SCALE = 32 / 15;

function starSprite(rgb: string) {
  return makeSprite(32, (x, s) => {
    const c = s / 2;
    const g = x.createRadialGradient(c, c, 0, c, c, c);
    g.addColorStop(0, `rgba(${rgb},0.95)`);
    g.addColorStop(0.12, `rgba(${rgb},0.5)`);
    g.addColorStop(0.34, `rgba(${rgb},0.09)`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    x.fillStyle = g;
    x.fillRect(0, 0, s, s);
    x.translate(c, c);
    x.fillStyle = `rgba(${rgb},1)`;
    for (let k = 0; k < 4; k++) {
      const len = k % 2 === 0 ? 15 : 10.5;
      x.save();
      x.rotate((k * Math.PI) / 2);
      x.beginPath();
      x.moveTo(0, -len);
      x.lineTo(1.5, -1.2);
      x.lineTo(-1.5, -1.2);
      x.closePath();
      x.fill();
      x.restore();
    }
  });
}

const BALL_SPRITE = 128;
const BALL_R = 58;
/** Sprite size per unit ball radius. */
const BALL_SCALE = BALL_SPRITE / BALL_R;

/** Snowball shading: light from the top left, a bluish shadow bottom right. */
function ballShade() {
  return makeSprite(BALL_SPRITE, (x, s) => {
    const c = s / 2;
    const g = x.createRadialGradient(c - BALL_R * 0.36, c - BALL_R * 0.4, BALL_R * 0.05, c + BALL_R * 0.05, c + BALL_R * 0.06, BALL_R * 1.04);
    g.addColorStop(0, "#ffffff");
    g.addColorStop(0.4, "#f5f8fd");
    g.addColorStop(0.7, "#dfe7f3");
    g.addColorStop(0.9, "#c2d0e4");
    g.addColorStop(1, "#b0c1d9");
    x.fillStyle = g;
    x.beginPath();
    x.arc(c, c, BALL_R, 0, TAU);
    x.fill();
    x.strokeStyle = BALL_EDGE;
    x.lineWidth = 2.6;
    x.stroke();
  });
}

/** Packed-snow speckle that turns with the ball (the shading stays put). */
function ballTexture() {
  return makeSprite(BALL_SPRITE, (x, s) => {
    const c = s / 2;
    const rnd = mulberry32(11);
    x.beginPath();
    x.arc(c, c, BALL_R - 2, 0, TAU);
    x.clip();
    for (let i = 0; i < 90; i++) {
      const a = rnd() * TAU;
      const d = Math.sqrt(rnd()) * (BALL_R - 4);
      const r = 1.2 + rnd() * 3.4;
      x.fillStyle = rnd() < 0.55 ? "rgba(255,255,255,0.55)" : "rgba(120,145,185,0.14)";
      x.beginPath();
      x.arc(c + Math.cos(a) * d, c + Math.sin(a) * d, r, 0, TAU);
      x.fill();
    }
  });
}

/** Soft contact shadow where a snowman stands in the drift. */
function shadowSprite() {
  return makeSprite(64, (x, s) => {
    const c = s / 2;
    const g = x.createRadialGradient(c, c, 0, c, c, c);
    g.addColorStop(0, "rgba(92,118,158,0.55)");
    g.addColorStop(0.55, "rgba(110,135,172,0.2)");
    g.addColorStop(1, "rgba(110,135,172,0)");
    x.fillStyle = g;
    x.fillRect(0, 0, s, s);
  });
}

/* -------------------------------------------------------------------- types */

interface Flake {
  /** physics position; the sway is added when the flake is drawn */
  x: number;
  y: number;
  /** wind-driven velocity; vy comes on top of the steady fall */
  vx: number;
  vy: number;
  /** depth: 0.3 far .. 1 near */
  z: number;
  r: number;
  fall: number;
  amp: number;
  freq: number;
  ph: number;
  /** sway strength 0..1, eased out while a snowball pulls the flake in */
  sway: number;
  rot: number;
  spin: number;
  /** 0 round, 1..4 crystal variant */
  kind: number;
  alpha: number;
  /** below 0.5 the flake settles on caps it crosses; otherwise it passes in front */
  stick: number;
  /** where it is drawn this frame (sway applied) */
  sx: number;
}

interface Cap {
  /** snow height per column */
  h: Float32Array;
  /** fill target per column: pillowed stretches, soft lumps, nothing between them */
  lim: Float32Array;
  n: number;
  w: number;
  maxH: number;
  peak: number;
  /** identifies the word gaps the profile was built for */
  key: number;
  /** first and last column of each stretch that holds snow */
  runs: Int32Array;
  /** how far below the surface line each column's stretch sits */
  base: Float32Array;
}

interface Surface {
  el: Element;
  cap: Cap;
  /** document-relative left edge and the line the snow sits on */
  x: number;
  y: number;
  w: number;
  /** viewport position this frame */
  sx: number;
  sy: number;
}

interface Ball {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  rot: number;
  spin: number;
}

interface Snowman {
  x: number;
  balls: { r: number; y: number; rot: number }[];
  done: boolean;
  /** which way the carrot points: towards the middle of the screen */
  dir: number;
}

interface Splat {
  live: boolean;
  x: number;
  y: number;
  y0: number;
  r: number;
  age: number;
  speed: number;
  rot: number;
  n: number;
  lobes: Float32Array;
  nd: number;
  /** droplets: dx, dy, radius */
  drops: Float32Array;
}

interface Candidate {
  el: Element;
  left: number;
  top: number;
  right: number;
  bottom: number;
  d: number;
}

/** A viewport rectangle that clipping ancestors leave visible. */
interface Clip {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface LineBox {
  top: number;
  bottom: number;
  /** largest font size on the line */
  fs: number;
  /** the ink of each glyph on the line: left, right, top (viewport) */
  ink: number[];
}

/** Where snow can sit on one line of a heading, relative to its element. */
interface TextLine {
  fs: number;
  /** stretches of glyphs that top out together: left, right, top */
  segs: number[];
}

interface TextMemo {
  sig: string;
  lines: TextLine[];
}

export interface SnowStats {
  active: boolean;
  running: boolean;
  reduced: boolean;
  flakes: number;
  particles: number;
  balls: number;
  snowmen: number[];
  splats: number;
  surfaces: number;
  capsOnScreen: number;
  driftMean: number;
  driftPeak: number;
  driftMax: number;
  frameMs: number;
  gathering: boolean;
}

/* -------------------------------------------------------------------- scene */

export class SnowScene {
  private readonly ctx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private mobile = false;
  private reduced = false;
  /** listeners bound and canvas shown (also while fading out) */
  private live = false;
  /** switched on, and not switched off since */
  private on = false;
  /** keep the drift and the rest when the coming fade-out completes */
  private keep = false;
  private disposed = false;
  private raf = 0;
  private staticRaf = 0;
  private staticTimer = 0;
  private offTimer = 0;
  private last = 0;
  private t = 0;
  private cost = 0;
  private flip = false;
  private readonly noise = makeNoise(1225);

  /* sprites */
  private readonly sRound = roundSprite();
  private readonly sCrystal = [0, 1, 2, 3].map(crystalSprite);
  private readonly sClump = clumpSprite();
  private readonly sStar = starSprite("255,255,255");
  private readonly sGold = starSprite("255,236,190");
  private readonly sBall = ballShade();
  private readonly sBallTex = ballTexture();
  private readonly sShadow = shadowSprite();

  /* air */
  private flakes: Flake[] = [];
  private breeze = 0;
  private readonly breezePh = [Math.random() * TAU, Math.random() * TAU, Math.random() * TAU];

  /* drift */
  private hMax = 40;
  private dn = 0;
  private dh = new Float32Array(0);
  private dTarget = new Float32Array(0);
  private driftPeak = 0;
  private driftMean = 0;
  private dGrad: CanvasGradient | null = null;
  private gradTop = -1;
  private sparkX = new Float32Array(0);
  private sparkD = new Float32Array(0);
  private sparkPh = new Float32Array(0);
  private sparkRate = new Float32Array(0);
  private sparkSize = new Float32Array(0);

  /* caps */
  private surfaces: Surface[] = [];
  private caps = new WeakMap<Element, Cap[]>();
  private floatMemo = new WeakMap<Element, boolean>();
  private clipMemo = new WeakMap<Element, Element | null>();
  private measurer: CanvasRenderingContext2D | null = null;
  private textMemo = new WeakMap<Element, TextMemo>();
  private readonly glyphMemo = new Map<string, number[]>();
  private readonly segBuf: number[] = [];
  private readonly boxSeg = [0, 0, 0];
  private selLocked = false;
  /** measuring new headings stops for this query past this time (0: not started) */
  private measureBy = 0;
  /** glyphs measured for the first time in this query */
  private fresh = 0;
  private measureLeft = false;
  private selPrev = "";
  private selPrevWebkit = "";
  private readonly onScreen: Surface[] = [];
  private onCount = 0;
  private readonly capGrads = new Map<number, CanvasGradient>();
  private splatGrad: CanvasGradient | null = null;
  private readonly range: Range;
  private readonly lineBuf: LineBox[] = [];
  private nextQuery = 0;
  private lastQuery = -1e9;
  private queryScroll = 0;
  private lastShake = -9;

  /* scroll */
  private scrollY = 0;
  private scrollSpeed = 0;
  private scrollJump = true;

  /* pointer (mouse and pen; touch only taps) */
  private readonly ptr = { x: 0, y: 0, lx: 0, ly: 0, vx: 0, vy: 0, seg: 0, present: false };
  private readonly hx = new Float32Array(32);
  private readonly hy = new Float32Array(32);
  private readonly ht = new Float64Array(32);
  private hHead = 0;
  private hCount = 0;
  /** phase 0 idle, 1 pressed (waiting to tell a hold from a click or drag), 2 gathering */
  private readonly press = { id: -1, x: 0, y: 0, t: 0, phase: 0 };
  private readonly gather = { x: 0, y: 0, r: 4, t: 0, rot: 0, acc: 0 };
  private readonly tap = { id: -1, x: 0, y: 0, t: 0 };
  private readonly vel = new Float32Array(2);
  private sprayAcc = 0;

  /* snowballs, snowmen, splats */
  private balls: Ball[] = [];
  private snowmen: Snowman[] = [];
  private readonly splats: Splat[] = [];
  private readonly pts = new Float32Array(32);

  /* transient particles, pooled */
  private pn = 0;
  private readonly pk = new Uint8Array(MAX_PARTICLES);
  private readonly px = new Float32Array(MAX_PARTICLES);
  private readonly py = new Float32Array(MAX_PARTICLES);
  private readonly pvx = new Float32Array(MAX_PARTICLES);
  private readonly pvy = new Float32Array(MAX_PARTICLES);
  private readonly pr = new Float32Array(MAX_PARTICLES);
  private readonly plife = new Float32Array(MAX_PARTICLES);
  private readonly pmax = new Float32Array(MAX_PARTICLES);
  private readonly pdep = new Float32Array(MAX_PARTICLES);
  private readonly pa = new Float32Array(MAX_PARTICLES);
  private readonly pph = new Float32Array(MAX_PARTICLES);

  private ro: ResizeObserver | null = null;
  private dprQuery: MediaQueryList | null = null;

  constructor(readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2d context unavailable");
    this.ctx = ctx;
    this.range = document.createRange();
    for (let i = 0; i < MAX_SPLATS; i++) {
      this.splats.push({ live: false, x: 0, y: 0, y0: 0, r: 0, age: 0, speed: 0, rot: 0, n: 0, lobes: new Float32Array(12), nd: 0, drops: new Float32Array(15) });
    }
  }

  /* ------------------------------------------------------------- lifecycle */

  /**
   * Fade in and run, or fade out. Once the fade-out completes the loop stops
   * and, unless `keepState`, the drift, caps and snowballs start over next
   * time (a detour to a page without snow keeps them).
   */
  setActive(on: boolean, keepState = false) {
    if (this.disposed) return;
    if (!on) {
      this.keep = keepState;
      if (this.on) {
        this.on = false;
        this.endPress(true);
        this.canvas.style.opacity = "0";
        window.clearTimeout(this.offTimer);
        this.offTimer = window.setTimeout(() => this.goDark(), this.reduced ? 0 : 850);
      } else if (!this.live && !keepState) {
        this.resetState();
      }
      return;
    }
    if (this.on) return;
    this.on = true;
    window.clearTimeout(this.offTimer);
    this.offTimer = 0;
    const st = this.canvas.style;
    st.transition = this.reduced ? "none" : "opacity 0.8s ease";
    st.display = "block";
    if (!this.live) this.goLive();
    // Commit the transparent state first so the change to 1 fades.
    this.canvas.getBoundingClientRect();
    st.opacity = "1";
  }

  /** Follow prefers-reduced-motion: one still picture instead of the loop. */
  setReduced(on: boolean) {
    if (this.disposed || on === this.reduced) return;
    this.reduced = on;
    if (!this.live) return;
    this.canvas.style.transition = on ? "none" : "opacity 0.8s ease";
    if (on) {
      this.stop();
      this.endPress(false);
      this.clearMotion();
      this.query();
      this.buildStatic();
      this.drawStatic();
    } else {
      for (let i = 0; i < this.flakes.length; i++) this.respawn(this.flakes[i], true);
      this.start();
    }
  }

  /** The page under the snow changed: measure the new one (the drift stays). */
  routeChanged() {
    this.floatMemo = new WeakMap();
    this.clipMemo = new WeakMap();
    this.textMemo = new WeakMap();
    this.scrollJump = true;
    if (!this.live) return;
    const now = performance.now();
    // The new page is in the DOM already; images settle a moment later and
    // the regular re-measure picks those up.
    this.nextQuery = now + 60;
    if (this.reduced) {
      this.scheduleStatic(80);
      window.setTimeout(() => this.scheduleStatic(0), 700);
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();
    this.unbind();
    window.clearTimeout(this.offTimer);
    window.clearTimeout(this.staticTimer);
    if (this.staticRaf) cancelAnimationFrame(this.staticRaf);
    this.live = false;
    this.on = false;
    const st = this.canvas.style;
    st.opacity = "0";
    st.display = "none";
    // free the backing store
    this.canvas.width = 0;
    this.canvas.height = 0;
  }

  private goLive() {
    this.live = true;
    this.bind();
    this.resize(true);
    this.scrollY = window.scrollY;
    this.scrollJump = true;
    if (this.reduced) {
      this.query();
      this.buildStatic();
      this.drawStatic();
    } else {
      this.nextQuery = 0;
      this.start();
    }
  }

  private goDark() {
    this.offTimer = 0;
    this.stop();
    this.unbind();
    this.live = false;
    this.canvas.style.display = "none";
    if (!this.keep) this.resetState();
  }

  /** Everything back to a fresh start: empty drift, no caps, no snowballs. */
  private resetState() {
    this.clearMotion();
    this.dh.fill(0);
    this.driftPeak = 0;
    this.driftMean = 0;
    this.caps = new WeakMap();
    this.surfaces = [];
    this.onCount = 0;
    // the clock starts over, and so does everything timed by it
    this.t = 0;
    this.lastShake = -9;
    this.scrollSpeed = 0;
    for (let i = 0; i < this.flakes.length; i++) this.respawn(this.flakes[i], true);
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  /** Drop everything that moves: particles, flying balls, snowmen, splats. */
  private clearMotion() {
    this.pn = 0;
    this.balls = [];
    this.snowmen = [];
    for (let i = 0; i < MAX_SPLATS; i++) this.splats[i].live = false;
    this.press.phase = 0;
    this.lockSelection(false);
    this.sprayAcc = 0;
  }

  private start() {
    if (this.raf || !this.live || this.reduced || this.disposed || document.hidden) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  private stop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private frame = (now: number) => {
    this.raf = 0;
    if (!this.live || this.reduced) return;
    // a move to a screen of another pixel density, which not every browser
    // reports with an event (the still picture relies on watchDpr)
    if (Math.min(window.devicePixelRatio || 1, 2) !== this.dpr) this.resize(false);
    // Clamp the step: a long frame (or a return to the tab) must not throw
    // everything across the screen.
    const dt = clamp((now - this.last) / 1000, 0, 0.05);
    this.last = now;
    const t0 = performance.now();
    this.step(dt, now);
    this.draw();
    this.cost += (performance.now() - t0 - this.cost) * 0.05;
    this.raf = requestAnimationFrame(this.frame);
  };

  /* ---------------------------------------------------------------- events */

  private bind() {
    const o: AddEventListenerOptions = { passive: true };
    window.addEventListener("pointermove", this.onMove, o);
    window.addEventListener("pointerdown", this.onDown, o);
    window.addEventListener("pointerup", this.onUp, o);
    window.addEventListener("pointercancel", this.onCancel, o);
    window.addEventListener("scroll", this.onScroll, o);
    document.addEventListener("scroll", this.onInnerScroll, { passive: true, capture: true });
    window.addEventListener("resize", this.onResize, o);
    window.addEventListener("blur", this.onBlur, o);
    document.addEventListener("visibilitychange", this.onVisibility, o);
    document.addEventListener("selectionchange", this.onSelection, o);
    document.documentElement.addEventListener("pointerleave", this.onLeave, o);
    document.fonts?.addEventListener("loadingdone", this.onFonts);
    if (typeof ResizeObserver !== "undefined") {
      this.ro = new ResizeObserver(this.onObserve);
      this.ro.observe(document.body);
      // the canvas itself: a page scrollbar that comes or goes changes its
      // width without a resize event
      this.ro.observe(this.canvas);
    }
    this.watchDpr();
  }

  private unbind() {
    window.removeEventListener("pointermove", this.onMove);
    window.removeEventListener("pointerdown", this.onDown);
    window.removeEventListener("pointerup", this.onUp);
    window.removeEventListener("pointercancel", this.onCancel);
    window.removeEventListener("scroll", this.onScroll);
    document.removeEventListener("scroll", this.onInnerScroll, { capture: true });
    window.removeEventListener("resize", this.onResize);
    window.removeEventListener("blur", this.onBlur);
    document.removeEventListener("visibilitychange", this.onVisibility);
    document.removeEventListener("selectionchange", this.onSelection);
    document.documentElement.removeEventListener("pointerleave", this.onLeave);
    document.fonts?.removeEventListener("loadingdone", this.onFonts);
    this.ro?.disconnect();
    this.ro = null;
    this.dprQuery?.removeEventListener("change", this.onDpr);
    this.dprQuery = null;
    this.ptr.present = false;
    this.press.phase = 0;
    this.lockSelection(false);
  }

  private interactive() {
    return this.on && this.live && !this.reduced;
  }

  private onMove = (e: PointerEvent) => {
    if (!this.interactive() || !e.isPrimary) return;
    const x = e.clientX;
    const y = e.clientY;
    if (e.pointerType === "touch") {
      // a finger that moves is scrolling, not tapping
      if (this.tap.id === e.pointerId && Math.hypot(x - this.tap.x, y - this.tap.y) > 10) this.tap.id = -1;
      return;
    }
    this.pointerAt(x, y, e.timeStamp);
    const pr = this.press;
    if (pr.phase === 1 && pr.id === e.pointerId && Math.hypot(x - pr.x, y - pr.y) >= 8) pr.phase = 0;
  };

  private onDown = (e: PointerEvent) => {
    if (!this.interactive() || !e.isPrimary) return;
    if (e.pointerType === "touch") {
      this.tap.id = e.pointerId;
      this.tap.x = e.clientX;
      this.tap.y = e.clientY;
      this.tap.t = performance.now();
      return;
    }
    this.pointerAt(e.clientX, e.clientY, e.timeStamp);
    if (e.button !== 0 || this.press.phase !== 0) return;
    const target = e.target;
    if (target instanceof Element) {
      if (target.closest(NO_SNOWBALL) || this.overSnow(target)) return;
      // a native image drag would swallow the flick
      const img = target.closest("img");
      if ((img && img.draggable) || target.closest("[draggable=true], video")) return;
      // a scrollbar is being dragged, or a selection started in loose text
      if (this.onScrollbar(target, e.clientX, e.clientY) || this.onText(target, e.clientX, e.clientY)) return;
    }
    const pr = this.press;
    pr.id = e.pointerId;
    pr.x = e.clientX;
    pr.y = e.clientY;
    pr.t = performance.now();
    pr.phase = 1;
  };

  private onUp = (e: PointerEvent) => {
    if (e.pointerType === "touch") {
      const tp = this.tap;
      if (tp.id === e.pointerId && this.interactive() && performance.now() - tp.t < 350) this.flurry(tp.x, tp.y);
      tp.id = -1;
      return;
    }
    const pr = this.press;
    if (pr.id !== e.pointerId) return;
    if (pr.phase === 2) this.release(e.timeStamp, false);
    pr.phase = 0;
    this.lockSelection(false);
  };

  /**
   * Inside something positioned and stacked above the canvas (the
   * navigation bar, a lightbox, the Home controls): a snowball gathered
   * there would be hidden under it. A z-index is taken at its word; one
   * that a lower stacking context keeps under the snow only costs a
   * snowball.
   */
  private overSnow(el: Element) {
    for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.position !== "static" && parseInt(cs.zIndex, 10) > SNOW_Z) return true;
    }
    return false;
  }

  /**
   * On a scrollbar: the page's, or one of el's own (browsers send a press
   * on a scroller's bar to the scroller itself).
   */
  private onScrollbar(el: Element, x: number, y: number) {
    const de = document.documentElement;
    if (x >= de.clientWidth || y >= de.clientHeight) return true;
    if (el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight) return false;
    const r = el.getBoundingClientRect();
    return x - r.left - el.clientLeft >= el.clientWidth || y - r.top - el.clientTop >= el.clientHeight;
  }

  /**
   * On a character of text that el holds itself: text in a span or a div,
   * which the element list does not cover. A press there may be the start
   * of a selection, and a short pause before the drag must not turn it
   * into a snowball. (Text under something that lets presses through
   * belongs to another element and does not count.)
   */
  private onText(el: Element, x: number, y: number) {
    let node: Node | null = null;
    let at = 0;
    if (typeof document.caretPositionFromPoint === "function") {
      const p = document.caretPositionFromPoint(x, y);
      if (p) {
        node = p.offsetNode;
        at = p.offset;
      }
    } else if (typeof document.caretRangeFromPoint === "function") {
      const r = document.caretRangeFromPoint(x, y);
      if (r) {
        node = r.startContainer;
        at = r.startOffset;
      }
    }
    if (!node || node.nodeType !== Node.TEXT_NODE || node.parentElement !== el) return false;
    const len = (node as Text).length;
    const range = this.range;
    // the caret falls between two characters; either may be under the point
    for (let i = Math.max(0, at - 1); i <= at && i < len; i++) {
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const r = range.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return true;
    }
    return false;
  }

  private onCancel = (e: PointerEvent) => {
    if (this.tap.id === e.pointerId) this.tap.id = -1;
    if (this.press.id === e.pointerId) this.endPress(true);
  };

  private onBlur = () => {
    this.endPress(true);
    this.ptr.present = false;
    this.tap.id = -1;
  };

  private onLeave = () => {
    this.ptr.present = false;
  };

  /**
   * Selecting text wins over a snowball that has not started yet. Once one
   * is being gathered the press is a snowball: the flick must not drag a
   * selection across the page, so any that slipped through is cleared.
   */
  private onSelection = () => {
    const phase = this.press.phase;
    if (phase === 0) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    if (phase === 1) this.press.phase = 0;
    else sel.removeAllRanges();
  };

  /**
   * While a snowball is in hand the page does not select text (the only
   * style the engine ever touches outside its canvas; put back on release).
   */
  private lockSelection(on: boolean) {
    if (on === this.selLocked) return;
    this.selLocked = on;
    const st = document.documentElement.style;
    if (on) {
      this.selPrev = st.getPropertyValue("user-select");
      this.selPrevWebkit = st.getPropertyValue("-webkit-user-select");
      st.setProperty("user-select", "none");
      st.setProperty("-webkit-user-select", "none");
    } else {
      if (this.selPrev) st.setProperty("user-select", this.selPrev);
      else st.removeProperty("user-select");
      if (this.selPrevWebkit) st.setProperty("-webkit-user-select", this.selPrevWebkit);
      else st.removeProperty("-webkit-user-select");
    }
  }

  private onScroll = () => {
    if (this.reduced && this.live) this.scheduleStatic(-1);
  };

  /**
   * A scroller inside the page (a carousel) moved its caps with it; scroll
   * events from it do not bubble, so they are caught on the way down.
   */
  private onInnerScroll = (e: Event) => {
    const t = e.target;
    // the page's own scroll comes from the document: onScroll's
    if (!this.live || !(t instanceof Element)) return;
    if (!this.surfaces.some((s) => t.contains(s.el))) return;
    if (this.reduced) this.scheduleStatic(60);
    else this.nextQuery = Math.min(this.nextQuery, performance.now() + 60);
  };

  private onResize = () => {
    if (!this.live || !this.resize(false)) return;
    if (!this.reduced) {
      // resizing cleared the canvas, possibly after this frame was drawn
      this.draw();
      return;
    }
    this.query();
    this.buildStatic();
    this.drawStatic();
  };

  /**
   * Moving the window to a screen of another pixel density changes no CSS
   * size, so it is watched for on its own (the running loop also checks).
   */
  private watchDpr() {
    this.dprQuery?.removeEventListener("change", this.onDpr);
    this.dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    this.dprQuery.addEventListener("change", this.onDpr);
  }

  private onDpr = () => {
    this.watchDpr();
    this.onResize();
  };

  /** A web font arrived: glyphs measured with its fallback are off. */
  private onFonts = () => {
    this.glyphMemo.clear();
    this.textMemo = new WeakMap();
    this.onBodyResize();
  };

  private onObserve = (entries: ResizeObserverEntry[]) => {
    for (let i = 0; i < entries.length; i++) {
      if (entries[i].target === this.canvas) this.onResize();
      else this.onBodyResize();
    }
  };

  private onBodyResize = () => {
    if (!this.live) return;
    // the page grew or shrank: measure again soon
    if (this.reduced) this.scheduleStatic(150);
    else this.nextQuery = Math.min(this.nextQuery, performance.now() + 150);
  };

  private onVisibility = () => {
    if (document.hidden) this.stop();
    else this.start();
  };

  private pointerAt(x: number, y: number, ts: number) {
    const p = this.ptr;
    if (!p.present) {
      // coming back in: no stroke from wherever it left
      p.lx = x;
      p.ly = y;
      p.present = true;
    }
    p.x = x;
    p.y = y;
    const i = this.hHead;
    this.hx[i] = x;
    this.hy[i] = y;
    this.ht[i] = ts > 0 ? ts : performance.now();
    this.hHead = (i + 1) & 31;
    if (this.hCount < 32) this.hCount++;
  }

  /** Stop a press; a snowball being gathered drops where it is (or dissolves). */
  private endPress(drop: boolean) {
    const pr = this.press;
    if (pr.phase === 2) {
      if (drop) this.release(performance.now(), true);
      else this.puff(this.gather.x, this.gather.y, this.gather.r, 8);
    }
    pr.phase = 0;
    this.lockSelection(false);
  }

  /* --------------------------------------------------------------- measure */

  /** Fit the canvas to its box and the screen's pixel density; false if nothing changed. */
  private resize(force: boolean) {
    const W = Math.max(1, this.canvas.clientWidth || document.documentElement.clientWidth || window.innerWidth);
    const H = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (!force && W === this.w && H === this.h && dpr === this.dpr) return false;
    const oldW = this.w || W;
    this.w = W;
    this.h = H;
    this.dpr = dpr;
    this.canvas.width = Math.round(W * dpr);
    this.canvas.height = Math.round(H * dpr);
    this.mobile = window.matchMedia("(pointer: coarse)").matches || W < 768;
    this.hMax = this.mobile ? clamp(0.045 * H, 20, 34) : clamp(0.055 * H, 28, 52);
    this.fitDrift(oldW);
    this.fitFlakes(oldW);
    this.fitSparkles();
    const k = W / oldW;
    for (let i = 0; i < this.snowmen.length; i++) this.snowmen[i].x *= k;
    this.gradTop = -1;
    this.nextQuery = Math.min(this.nextQuery, performance.now() + 120);
    return true;
  }

  /** Columns across the new width; existing snow is stretched to fit. */
  private fitDrift(oldW: number) {
    const n = Math.ceil(this.w / DRIFT_COL) + 2;
    const old = this.dh;
    const on = this.dn;
    const h = new Float32Array(n);
    if (on > 1) {
      const k = this.w / oldW;
      for (let i = 0; i < n; i++) {
        const u = (i * DRIFT_COL) / k / DRIFT_COL;
        const j = Math.min(on - 2, Math.max(0, Math.floor(u)));
        const f = clamp(u - j, 0, 1);
        h[i] = old[j] + (old[j + 1] - old[j]) * f;
      }
    }
    const T = new Float32Array(n);
    const W = this.w;
    for (let i = 0; i < n; i++) {
      const x = i * DRIFT_COL;
      const wave = 0.65 * this.noise(x / 230 + 3.1) + 0.35 * this.noise(x / 87 + 41.7);
      // snow banks up a little in the corners of the window
      const corner = Math.exp(-x / 70) + Math.exp(-(W - x) / 70);
      T[i] = this.hMax * clamp(0.74 + 0.22 * wave + 0.2 * corner, 0.4, 1);
      if (h[i] > this.hMax * 1.1) h[i] = this.hMax * 1.1;
    }
    this.dn = n;
    this.dh = h;
    this.dTarget = T;
  }

  private fitFlakes(oldW: number) {
    const W = this.w;
    const H = this.h;
    let n = Math.round(W * H * 1.08e-4);
    n = this.mobile ? clamp(Math.round(n * 1.7), 50, 70) : clamp(n, 50, 180);
    const fl = this.flakes;
    const k = W / oldW;
    for (let i = 0; i < fl.length; i++) fl[i].x *= k;
    if (fl.length > n) fl.length = n;
    while (fl.length < n) {
      const f = this.makeFlake();
      f.y = rand(-0.1, 1) * H;
      fl.push(f);
    }
  }

  private fitSparkles() {
    const n = Math.max(4, Math.round(this.w / 30));
    this.sparkX = new Float32Array(n);
    this.sparkD = new Float32Array(n);
    this.sparkPh = new Float32Array(n);
    this.sparkRate = new Float32Array(n);
    this.sparkSize = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      this.sparkX[i] = ((i + Math.random()) / n) * this.w;
      this.sparkD[i] = rand(-0.5, 5);
      this.sparkPh[i] = Math.random() * TAU;
      this.sparkRate[i] = rand(0.35, 1.1);
      this.sparkSize[i] = rand(3, 6);
    }
  }

  private makeFlake(): Flake {
    // more far flakes than near ones
    const z = 0.3 + 0.7 * Math.pow(Math.random(), 1.35);
    const zn = (z - 0.3) / 0.7;
    const crystal = zn > 0.5 && Math.random() < 0.25;
    const f: Flake = {
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      z,
      r: (1.2 + 3.3 * zn) * rand(0.85, 1.15),
      fall: (30 + 60 * zn) * rand(0.85, 1.15),
      amp: 0,
      freq: 0,
      ph: 0,
      sway: 1,
      rot: Math.random() * TAU,
      spin: rand(-1.2, 1.2),
      kind: crystal ? 1 + Math.floor(Math.random() * 4) : 0,
      alpha: 0.55 + 0.4 * zn,
      stick: 0,
      sx: 0,
    };
    this.respawn(f, true);
    return f;
  }

  /** Back to the top with a new sway; size and depth stay with the flake. */
  private respawn(f: Flake, anywhere: boolean) {
    f.x = rand(-60, this.w + 60);
    f.y = anywhere ? rand(-0.1, 1) * this.h : rand(-52, -12);
    f.vx = this.breeze;
    f.vy = 0;
    f.amp = rand(10, 35);
    f.freq = TAU * rand(0.1, 0.3);
    f.ph = Math.random() * TAU;
    f.sway = 1;
    f.stick = Math.random();
    f.sx = f.x;
  }

  /**
   * Find the edges snow can settle on: headings line by line, images, video,
   * buttons and anything marked data-snow, nearest the viewport first.
   * Positions are kept relative to the document.
   */
  private query(now = performance.now()) {
    this.nextQuery = now + 1000;
    this.lastQuery = now;
    const sx = window.scrollX;
    const sy = window.scrollY;
    this.queryScroll = sy;
    const W = this.w;
    const H = this.h;
    const list = document.querySelectorAll(SURFACE_SELECTOR);
    const cands: Candidate[] = [];
    const byEl = new Map<Element, Candidate>();
    for (let i = 0; i < list.length; i++) {
      const el = list[i];
      if (el === this.canvas || el.closest(SKIP_SURFACE)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 48 || r.height < 4 || r.right < 0 || r.left > W) continue;
      const d = r.bottom < 0 ? -r.bottom : r.top > H ? r.top - H : 0;
      if (d > H) continue;
      const c = { el, left: r.left, top: r.top, right: r.right, bottom: r.bottom, d };
      cands.push(c);
      byEl.set(el, c);
    }
    cands.sort((a, b) => a.d - b.d);
    // New headings are measured glyph by glyph; a page full of them is
    // spread over a few queries, nearest first (the clock starts with the
    // first one measured).
    this.measureBy = 0;
    this.fresh = 0;
    this.measureLeft = false;
    const out: Surface[] = [];
    const boxH = this.mobile ? 9 : 12;
    const clips = new Map<Element, Clip>();
    for (let i = 0; i < cands.length && out.length < MAX_SURFACES; i++) {
      const c = cands[i];
      if (!isVisible(c.el) || this.floating(c.el)) continue;
      // inside something that clips (a card, a carousel) only the part
      // that shows counts; an edge cut off above sits on the clip's edge
      const clip = this.clipBox(c.el, clips) ?? undefined;
      if (clip && (clip.right - clip.left < 1 || clip.bottom - clip.top < 1)) continue;
      if (c.el.matches(TEXT_SELECTOR)) {
        this.textSurfaces(c, out, sx, sy, clip);
        continue;
      }
      // an image filling its button (any box flush with the top of a box
      // around it) shares that edge: one cap, on the outer box
      const outer = c.el.parentElement?.closest(SURFACE_SELECTOR);
      if (outer && !outer.matches(TEXT_SELECTOR)) {
        const oc = byEl.get(outer);
        if (oc && Math.abs(oc.top - c.top) <= 2) continue;
      }
      let top = c.top;
      let left = c.left;
      let right = c.right;
      if (clip) {
        if (c.bottom <= clip.top || top >= clip.bottom) continue;
        top = Math.max(top, clip.top);
        left = Math.max(left, clip.left);
        right = Math.min(right, clip.right);
      }
      if (right - left < 48) continue;
      const seg = this.boxSeg;
      seg[1] = right - left;
      this.addSurface(c.el, 0, left + sx, top + sy, right - left, boxH, seg, 0, out);
    }
    this.surfaces = out;
    if (this.measureLeft) {
      this.nextQuery = now + 40;
      if (this.reduced) this.scheduleStatic(40);
    }
  }

  /** Fixed and sticky things do not scroll with the page: no snow there. */
  private floating(el: Element): boolean {
    const known = this.floatMemo.get(el);
    if (known !== undefined) return known;
    const pos = getComputedStyle(el).position;
    const parent = el.parentElement;
    const v = pos === "fixed" || pos === "sticky" ? true : parent && parent !== document.body ? this.floating(parent) : false;
    this.floatMemo.set(el, v);
    return v;
  }

  /** The nearest ancestor that clips what overflows it, if any. */
  private clipper(el: Element): Element | null {
    const known = this.clipMemo.get(el);
    if (known !== undefined) return known;
    const parent = el.parentElement;
    let v: Element | null = null;
    if (parent && parent !== document.body && parent !== document.documentElement) {
      const cs = getComputedStyle(parent);
      v = cs.overflowX !== "visible" || cs.overflowY !== "visible" ? parent : this.clipper(parent);
    }
    this.clipMemo.set(el, v);
    return v;
  }

  /**
   * What all the clipping ancestors of el leave visible (an image in a card
   * in a carousel is cut by the card and by the carousel), or null when
   * nothing clips it. Kept per clipping element for one query.
   */
  private clipBox(el: Element, cache: Map<Element, Clip>): Clip | null {
    const cl = this.clipper(el);
    if (!cl) return null;
    let box = cache.get(cl);
    if (!box) {
      const r = cl.getBoundingClientRect();
      box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      const outer = this.clipBox(cl, cache);
      if (outer) {
        box.left = Math.max(box.left, outer.left);
        box.top = Math.max(box.top, outer.top);
        box.right = Math.min(box.right, outer.right);
        box.bottom = Math.min(box.bottom, outer.bottom);
      }
      cache.set(cl, box);
    }
    return box;
  }

  /**
   * One cap per line of text, sitting on the tops of its glyphs. Measuring
   * glyph by glyph is not cheap, so the result is kept per element,
   * relative to its box, until the box or the text changes.
   */
  private textSurfaces(c: Candidate, out: Surface[], sx: number, sy: number, clip?: Clip) {
    const el = c.el;
    const sig = `${Math.round(c.right - c.left)}|${Math.round(c.bottom - c.top)}|${el.textContent}`;
    let memo = this.textMemo.get(el);
    if (!memo || memo.sig !== sig) {
      const now = performance.now();
      if (!this.measureBy) this.measureBy = now + MEASURE_MS;
      // out of time, now or halfway through: a later query goes on with it
      const lines = now > this.measureBy ? null : this.measureLines(el, c.left, c.top);
      if (!lines) {
        this.measureLeft = true;
        return;
      }
      memo = { sig, lines };
      this.textMemo.set(el, memo);
    }
    const segs = this.segBuf;
    for (let i = 0; i < memo.lines.length && out.length < MAX_SURFACES; i++) {
      const line = memo.lines[i];
      const src = line.segs;
      // back into the viewport, trimmed to whatever clips the heading
      segs.length = 0;
      let top = Infinity;
      for (let g = 0; g < src.length; g += 3) {
        let x0 = src[g] + c.left;
        let x1 = src[g + 1] + c.left;
        const y = src[g + 2] + c.top;
        if (clip) {
          if (y < clip.top || y > clip.bottom) continue;
          x0 = Math.max(x0, clip.left);
          x1 = Math.min(x1, clip.right);
        }
        if (x1 - x0 < 6) continue;
        segs.push(x0, x1, y);
        if (y < top) top = y;
      }
      if (!segs.length || top < -this.h || top > this.h * 2) continue;
      const left = segs[0];
      const w = segs[segs.length - 2] - left;
      if (w < 12) continue;
      let key = 0;
      for (let g = 0; g < segs.length; g += 3) {
        segs[g] -= left;
        segs[g + 1] -= left;
        segs[g + 2] -= top;
        key = (key * 31 + Math.round(segs[g]) * 7 + Math.round(segs[g + 1]) * 13 + Math.round(segs[g + 2] * 4)) | 0;
      }
      this.addSurface(el, i, left + sx, top + sy, w, clamp(0.28 * line.fs, 3.5, 14), segs, key, out);
    }
  }

  /**
   * The lines of a heading as stretches of glyphs that top out together
   * (capitals, ascenders, x-height letters and Hangul all top out at
   * different heights) and are not broken by a space, relative to the
   * element's box at x0, y0. Null if the query ran out of time first.
   */
  private measureLines(el: Element, x0: number, y0: number): TextLine[] | null {
    const n = this.lineBoxes(el);
    if (n < 0) return null;
    const out: TextLine[] = [];
    for (let i = 0; i < n; i++) {
      const L = this.lineBuf[i];
      const g = L.ink;
      if (!g.length) continue;
      const fs = L.fs;
      const tol = Math.max(1, 0.035 * fs);
      // wider than the space between two letters, narrower than a word space
      const join = 0.24 * fs;
      const segs: number[] = [];
      let a = g[0];
      let b = g[1];
      let t = g[2];
      for (let j = 3; j <= g.length; j += 3) {
        if (j < g.length && g[j] > a && g[j] - b < join && Math.abs(g[j + 2] - t) <= tol) {
          b = Math.max(b, g[j + 1]);
          t = Math.min(t, g[j + 2]);
          continue;
        }
        segs.push(a - x0, b - x0, t - y0);
        if (j < g.length) {
          a = g[j];
          b = g[j + 1];
          t = g[j + 2];
        }
      }
      out.push({ fs, segs });
    }
    return out;
  }

  /**
   * Every glyph of an element with its ink box, sorted into lines; the
   * count of lines, or -1 if the query ran out of time. A long run of text
   * (a headline) is taken a word at a time instead: cheaper, and at that
   * length nobody looks at single letters.
   */
  private lineBoxes(el: Element) {
    const range = this.range;
    let n = 0;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue;
      if (!text || !text.trim()) continue;
      const cs = getComputedStyle(node.parentElement ?? el);
      if (cs.visibility === "hidden") continue;
      const fs = parseFloat(cs.fontSize) || 16;
      const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const tt = cs.textTransform;
      if (text.length > 36) {
        const words = /\S+/g;
        for (let m = words.exec(text); m; m = words.exec(text)) {
          range.setStart(node, m.index);
          range.setEnd(node, m.index + m[0].length);
          const g = this.glyph(font, sampled(cased(m[0], tt)), fs);
          if (!g) return -1;
          const rects = range.getClientRects();
          for (let j = 0; j < rects.length; j++) {
            const r = rects[j];
            if (r.width < 1 || r.height < 1) continue;
            n = this.addInk(n, r, fs, r.left, r.right, r.top + g[3] - g[2]);
          }
        }
        continue;
      }
      for (let i = 0; i < text.length; ) {
        const cp = text.codePointAt(i) ?? 32;
        const at = i;
        i += cp > 0xffff ? 2 : 1;
        if (cp <= 32 || cp === 0xa0 || cp === 0x3000 || (cp >= 0x2000 && cp <= 0x200f)) continue;
        range.setStart(node, at);
        range.setEnd(node, i);
        const r = range.getBoundingClientRect();
        if (r.width < 0.5 || r.height < 1) continue;
        const g = this.glyph(font, sampled(cased(text.slice(at, i), tt)), fs);
        if (!g) return -1;
        // a mark with no ink to speak of holds no snow
        if (g[0] + g[1] < 1 || g[2] <= 0) continue;
        n = this.addInk(n, r, fs, r.left - g[0], r.left + g[1], r.top + g[3] - g[2]);
      }
    }
    return n;
  }

  /** File one inked box under the line it sits on (of the first n); returns the new n. */
  private addInk(n: number, r: DOMRect, fs: number, left: number, right: number, top: number) {
    const lines = this.lineBuf;
    let k = this.lineOf(r.top, r.bottom, n);
    if (k < 0) {
      if (!lines[n]) lines[n] = { top: 0, bottom: 0, fs: 0, ink: [] };
      k = n++;
      const L = lines[k];
      L.top = r.top;
      L.bottom = r.bottom;
      L.fs = fs;
      L.ink.length = 0;
    } else {
      const L = lines[k];
      L.top = Math.min(L.top, r.top);
      L.bottom = Math.max(L.bottom, r.bottom);
      L.fs = Math.max(L.fs, fs);
    }
    lines[k].ink.push(left, right, top);
    return n;
  }

  /**
   * Ink extents of a glyph (or a word): left and right of its origin, its
   * ascent and the font's ascent (the top of the text box). Without these
   * metrics it is taken to fill its box and top out at 0.16 em.
   *
   * Null once the query is out of time: a heading is then finished by a
   * later query, which finds the glyphs measured so far waiting here (each
   * query measures at least one, so every try gets further).
   */
  private glyph(font: string, ch: string, fs: number): number[] | null {
    const key = font + "\u0001" + ch;
    let m = this.glyphMemo.get(key);
    if (m) return m;
    if (this.fresh > 0 && performance.now() > this.measureBy) return null;
    this.fresh++;
    const mc = this.measurer ?? (this.measurer = document.createElement("canvas").getContext("2d"));
    if (mc) {
      mc.font = font;
      const t = mc.measureText(ch);
      m =
        t.fontBoundingBoxAscent > 0
          ? [t.actualBoundingBoxLeft, t.actualBoundingBoxRight, t.actualBoundingBoxAscent, t.fontBoundingBoxAscent]
          : [0, t.width, 0.72 * fs, 0.88 * fs];
    } else {
      m = [0, 0.6 * fs, 0.72 * fs, 0.88 * fs];
    }
    if (this.glyphMemo.size > 4000) this.glyphMemo.clear();
    this.glyphMemo.set(key, m);
    return m;
  }

  /** the line box (of the first n) that a box at top..bottom sits on, or -1 */
  private lineOf(top: number, bottom: number, n: number) {
    for (let k = 0; k < n; k++) {
      const L = this.lineBuf[k];
      const ov = Math.min(L.bottom, bottom) - Math.max(L.top, top);
      if (ov > 0.5 * Math.min(L.bottom - L.top, bottom - top)) return k;
    }
    return -1;
  }

  private addSurface(
    el: Element,
    line: number,
    x: number,
    y: number,
    w: number,
    maxH: number,
    segs: number[],
    key: number,
    out: Surface[]
  ) {
    let list = this.caps.get(el);
    if (!list) {
      list = [];
      this.caps.set(el, list);
    }
    let cap = list[line];
    if (!cap || Math.abs(cap.w - w) > 1.5 || Math.abs(cap.maxH - maxH) > 0.25 || cap.key !== key) {
      cap = list[line] = this.makeCap(w, maxH, segs, key, cap);
    }
    out.push({ el, cap, x, y, w, sx: 0, sy: 0 });
  }

  /**
   * A cap over stretches (left, right, depth below the surface line) of a
   * surface w wide. Snow rounds off over the last bit of each stretch, like
   * a pillow, instead of thinning to nothing, and a narrow stretch holds
   * less of it; between stretches there is none.
   */
  private makeCap(w: number, maxH: number, segs: number[], key: number, old?: Cap): Cap {
    const n = Math.max(3, Math.round(w / CAP_COL) + 1);
    const h = new Float32Array(n);
    const lim = new Float32Array(n);
    const base = new Float32Array(n);
    const sp = w / (n - 1);
    const seed = Math.random() * 200;
    const runs: number[] = [];
    let last = -1;
    for (let g = 0; g < segs.length; g += 3) {
      const x0 = segs[g];
      const x1 = segs[g + 1];
      const a = Math.max(last + 1, Math.ceil(x0 / sp - 0.001));
      const b = Math.min(n - 1, Math.floor(x1 / sp + 0.001));
      // too narrow to hold a pillow (an i, a thin stroke)
      if (b - a < 2) continue;
      const sw = x1 - x0;
      const top = Math.min(maxH, 0.4 * sw);
      const end = Math.min(maxH * 1.1, sw * 0.3);
      for (let i = a; i <= b; i++) {
        const x = i * sp;
        const d = Math.max(0, Math.min(x - x0, x1 - x));
        const e = d >= end ? 1 : 0.35 + 0.65 * Math.sqrt(Math.max(0, 1 - (1 - d / end) ** 2));
        // soft lumps and a slight crown rather than a level slab
        const lump = 0.6 * this.noise(seed + x / 34) + 0.4 * this.noise(seed * 1.7 + x / 11);
        const crown = 0.9 + 0.1 * Math.sin((Math.PI * (i - a)) / (b - a));
        lim[i] = top * e * (0.74 + 0.26 * lump) * crown;
        base[i] = segs[g + 2];
      }
      runs.push(a, b);
      last = b;
    }
    if (old && old.n > 1) {
      for (let i = 0; i < n; i++) {
        const u = (i / (n - 1)) * (old.n - 1);
        const j = Math.min(old.n - 2, Math.floor(u));
        const v = old.h[j] + (old.h[j + 1] - old.h[j]) * (u - j);
        h[i] = Math.min(v, SnowScene.capTop(lim[i]));
      }
    } else if (this.reduced) {
      for (let i = 0; i < n; i++) h[i] = lim[i] * 0.6;
    }
    return { h, lim, n, w, maxH, peak: 0, key, runs: Int32Array.from(runs), base };
  }

  /** Viewport placement of every cap for this frame's scroll offset. */
  private placeSurfaces(scrollY: number) {
    const sx = window.scrollX;
    const W = this.w;
    const H = this.h;
    this.onCount = 0;
    const list = this.surfaces;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      s.sx = s.x - sx;
      s.sy = s.y - scrollY;
      if (s.sy < -20 || s.sy > H + 20 || s.sx > W || s.sx + s.w < 0 || !s.el.isConnected) continue;
      this.onScreen[this.onCount++] = s;
    }
  }

  /* ------------------------------------------------------------------ step */

  private step(dt: number, now: number) {
    this.t += dt;
    const t = this.t;
    const sy = window.scrollY;
    let sd = sy - this.scrollY;
    this.scrollY = sy;
    // a jump (a new page, an anchor) is not a scroll
    if (this.scrollJump || Math.abs(sd) > this.h * 1.5) {
      sd = 0;
      this.scrollJump = false;
    }
    this.scrollSpeed += ((dt > 0 ? Math.abs(sd) / dt : 0) - this.scrollSpeed) * Math.min(1, dt * 12);
    if (now >= this.nextQuery || (Math.abs(sy - this.queryScroll) > this.h * 0.5 && now - this.lastQuery > 250)) this.query(now);
    this.placeSurfaces(sy);

    const bp = this.breezePh;
    this.breeze = 15 * (0.55 * Math.sin(t * 0.071 + bp[0]) + 0.3 * Math.sin(t * 0.163 + bp[1]) + 0.15 * Math.sin(t * 0.41 + bp[2]));

    this.stepPointer(dt, now);
    this.stepFlakes(dt, sd);
    this.stepSweep(dt);
    this.stepDrift(dt);
    this.stepCaps(dt);
    if (this.scrollSpeed > 2600 && t - this.lastShake > 0.4) this.shakeCaps();
    this.stepGather(dt);
    this.stepBalls(dt, sd);
    this.stepSnowmen(dt);
    this.stepParticles(dt, sd);
    this.stepSplats(dt);
    this.flip = !this.flip;
  }

  private stepPointer(dt: number, now: number) {
    const p = this.ptr;
    if (p.present && dt > 0) {
      const k = Math.min(1, dt * 14);
      p.vx += ((p.x - p.lx) / dt - p.vx) * k;
      p.vy += ((p.y - p.ly) / dt - p.vy) * k;
      p.seg = Math.hypot(p.x - p.lx, p.y - p.ly) / dt;
    } else {
      p.vx *= 0.8;
      p.vy *= 0.8;
      p.seg = 0;
    }
    const pr = this.press;
    if (pr.phase === 1 && now - pr.t >= 160) {
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) {
        pr.phase = 0;
      } else {
        const g = this.gather;
        pr.phase = 2;
        this.lockSelection(true);
        g.x = p.present ? p.x : pr.x;
        g.y = p.present ? p.y : pr.y;
        g.r = 4;
        g.t = 0;
        g.rot = Math.random() * TAU;
        g.acc = 0;
      }
    }
  }

  private stepFlakes(dt: number, sd: number) {
    const W = this.w;
    const H = this.h;
    const t = this.t;
    const p = this.ptr;
    const pv = Math.hypot(p.vx, p.vy);
    const wind = p.present && pv > 20;
    const R2 = WIND_RADIUS * WIND_RADIUS;
    const gathering = this.press.phase === 2;
    const g = this.gather;
    const G2 = GATHER_RADIUS * GATHER_RADIUS;
    const relaxX = 1 - Math.exp(-1.3 * dt);
    const relaxY = 1 - Math.exp(-1.8 * dt);
    const fl = this.flakes;
    for (let i = 0; i < fl.length; i++) {
      const f = fl[i];
      const zn = (f.z - 0.3) / 0.7;
      // the air in front of the page lags behind the scroll
      f.y -= sd * (0.15 + 0.2 * zn);
      f.vx += (this.breeze * (0.6 + 0.5 * f.z) - f.vx) * relaxX;
      f.vy -= f.vy * relaxY;
      let sx = f.x + f.amp * f.sway * Math.sin(f.ph + t * f.freq);
      let pulled = false;
      if (wind) {
        const dx = sx - p.x;
        const dy = f.y - p.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < R2) {
          const d = Math.sqrt(d2) + 0.001;
          const fo = 1 - d / WIND_RADIUS;
          const k = fo * fo;
          // pushed along with the cursor ...
          f.vx += p.vx * k * 2.6 * dt;
          f.vy += p.vy * k * 2.6 * dt;
          // ... and curled into eddies behind it
          const behind = -(dx * p.vx + dy * p.vy) / (d * pv);
          if (behind > 0) {
            const s = (p.vx * dy - p.vy * dx > 0 ? 1 : -1) * pv * 1.3 * k * behind * dt;
            f.vx += (-dy / d) * s;
            f.vy += (dx / d) * s;
          }
          const sp = Math.hypot(f.vx, f.vy);
          if (sp > 700) {
            f.vx *= 700 / sp;
            f.vy *= 700 / sp;
          }
        }
      }
      if (gathering) {
        const dx = g.x - sx;
        const dy = g.y - f.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < G2) {
          const d = Math.sqrt(d2) + 0.001;
          if (d < g.r + 1.5) {
            // absorbed into the snowball
            this.respawn(f, false);
            continue;
          }
          pulled = true;
          const q = smoothstep(GATHER_RADIUS, 30, d);
          const ux = dx / d;
          const uy = dy / d;
          const rad = 70 + 520 * q;
          const tan = 60 + 220 * q;
          const a = Math.min(1, dt * (3 + 9 * q));
          f.vx += (ux * rad - uy * tan - f.vx) * a;
          f.vy += (uy * rad + ux * tan - f.fall - f.vy) * a;
        }
      }
      f.sway = pulled ? Math.max(0, f.sway - dt * 3) : Math.min(1, f.sway + dt * 0.5);
      const prevY = f.y;
      f.x += f.vx * dt;
      f.y += (f.fall + f.vy) * dt;
      f.rot += f.spin * dt;
      sx = f.x + f.amp * f.sway * Math.sin(f.ph + t * f.freq);
      f.sx = sx;
      if (f.y <= prevY) {
        if (f.y < -70) f.y += H + 70;
        continue;
      }
      // settle on a cap it falls through (the nearer flakes pass in front)
      if (f.stick < 0.5 && zn < 0.75 && this.landOnCap(sx, prevY, f.y, f.r)) {
        this.respawn(f, false);
        continue;
      }
      const surf = H - this.driftAt(sx);
      if (f.y >= surf && prevY < surf + 2) {
        this.deposit(sx, 0.35 * f.r);
        this.respawn(f, false);
        continue;
      }
      if (f.y > H + 30 || sx < -70 || sx > W + 70) this.respawn(f, false);
    }
  }

  private landOnCap(x: number, y0: number, y1: number, r: number) {
    for (let k = 0; k < this.onCount; k++) {
      const s = this.onScreen[k];
      if (x < s.sx || x > s.sx + s.w) continue;
      const lx = x - s.sx;
      // between words it falls straight through
      if (this.capSample(s.cap.lim, s.cap, lx) < 0.5) continue;
      const top = s.sy + this.baseAt(s.cap, lx) - this.capAt(s.cap, lx);
      if (y0 < top && y1 >= top) {
        this.capAdd(s.cap, lx, 0.35 * r);
        return true;
      }
    }
    return false;
  }

  private stepSweep(dt: number) {
    const p = this.ptr;
    const x0 = p.lx;
    const y0 = p.ly;
    const x1 = p.x;
    const y1 = p.y;
    p.lx = x1;
    p.ly = y1;
    if (!p.present || dt <= 0 || this.press.phase === 2) return;
    const speed = p.seg;
    if (speed > 900 && this.snowmen.length) this.knockCheck(x0, y0, x1, y1);
    if (speed < 120) return;
    const H = this.h;
    if (Math.max(y0, y1) < H - this.driftPeak - 8) return;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 4));
    const hw = 14 + 12 * clamp((speed - 120) / 1400, 0, 1);
    const dir = Math.abs(dx) > Math.abs(dy) * 0.35 ? Math.sign(dx) : 0;
    let removed = 0;
    for (let k = 1; k <= steps; k++) {
      const x = x0 + (dx * k) / steps;
      const y = y0 + (dy * k) / steps;
      if (y < H - this.driftAt(x) - 6) continue;
      removed += this.carve(x, y, hw, dir);
    }
    if (removed > 0) this.spray(removed * 0.6, x1, y1, p.vx, p.vy, hw);
  }

  /**
   * Press a round-bottomed groove into the drift at the pointer: nothing in
   * reach stays higher than the pointer. 40% of what comes out is pushed
   * ahead into a plough ridge; the caller throws the rest into the air.
   */
  private carve(px: number, py: number, hw: number, dir: number) {
    const h = this.dh;
    const floor = this.h - py - 2;
    const c0 = Math.max(0, Math.floor((px - hw) / DRIFT_COL));
    const c1 = Math.min(this.dn - 1, Math.ceil((px + hw) / DRIFT_COL));
    let removed = 0;
    for (let i = c0; i <= c1; i++) {
      const u = (i * DRIFT_COL - px) / hw;
      if (u <= -1 || u >= 1) continue;
      const allow = Math.max(0, floor + hw * (1 - Math.sqrt(1 - u * u)));
      const over = h[i] - allow;
      if (over > 0) {
        h[i] = allow;
        removed += over;
      }
    }
    if (removed > 0) {
      if (dir !== 0) this.ridge(px + dir * (hw + 2), removed * 0.4, dir);
      else {
        this.ridge(px - hw - 2, removed * 0.2, -1);
        this.ridge(px + hw + 2, removed * 0.2, 1);
      }
    }
    return removed;
  }

  private ridge(x: number, amount: number, dir: number) {
    const h = this.dh;
    const top = this.hMax * 1.1;
    const c = Math.round(x / DRIFT_COL);
    for (let k = 0; k < RIDGE.length; k++) {
      const i = c + dir * k;
      if (i < 0 || i >= this.dn) continue;
      h[i] = Math.min(top, h[i] + amount * RIDGE[k]);
    }
  }

  /**
   * Snow knocked loose by a sweep, thrown along with it. It is slower than
   * the hand, so it comes down behind it, in the groove just drawn: it
   * vanishes into the drift there instead of settling, or the groove would
   * close at once. The falling snow fills it back, slowly.
   */
  private spray(vol: number, x: number, y: number, vx: number, vy: number, hw: number) {
    this.sprayAcc = Math.min(this.sprayAcc + vol, 120);
    let n = Math.min(24, Math.floor(this.sprayAcc / 1.6));
    if (n <= 0) return;
    this.sprayAcc = 0;
    const sp = Math.hypot(vx, vy);
    for (; n > 0; n--) {
      const ox = rand(-0.6, 0.6) * hw;
      const top = this.h - this.driftAt(x + ox);
      this.emit(
        P_CLUMP,
        x + ox,
        Math.min(top, y) + rand(-2, 2),
        vx * rand(0.25, 0.65) + rand(-50, 50),
        -rand(120, 320) - sp * 0.06 + vy * 0.12,
        rand(0.7, 1.7),
        rand(0.9, 1.6),
        0,
        rand(0.8, 1)
      );
    }
  }

  private stepDrift(dt: number) {
    const h = this.dh;
    const T = this.dTarget;
    const n = this.dn;
    // Fill towards the wavy target: brisk at first, easing off near the top,
    // ~90% after a little over a minute. Lumps above it settle slowly.
    for (let i = 0; i < n; i++) {
      const v = h[i];
      const tg = T[i];
      if (v < tg) {
        const q = v / tg;
        h[i] = v + dt * (tg / 48) * (1 - q * q) * (0.4 + Math.random() * 1.2);
      } else {
        h[i] = v - (v - tg) * 0.02 * dt;
      }
    }
    relax(h, 0, n - 1, 2.2, 0.25, this.flip);
    soften(h, 0, n - 1, Math.min(0.3, dt * 4));
    const top = this.hMax * 1.1;
    let peak = 0;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      let v = h[i];
      if (v > top) v = h[i] = top;
      else if (v < 0) v = h[i] = 0;
      if (v > peak) peak = v;
      sum += v;
    }
    this.driftPeak = peak;
    this.driftMean = n ? sum / n : 0;
  }

  private stepCaps(dt: number) {
    for (let k = 0; k < this.onCount; k++) {
      const cap = this.onScreen[k].cap;
      const h = cap.h;
      const lim = cap.lim;
      const n = cap.n;
      // ~80% full after 40 s on screen
      for (let i = 0; i < n; i++) {
        const L = lim[i];
        const v = h[i];
        if (L > 0.05 && v < L) {
          const q = v / L;
          h[i] = v + dt * (L / 36) * (1 - q * q) * (0.4 + Math.random() * 1.2);
        }
      }
      // snow never slides across a gap between words
      const runs = cap.runs;
      for (let r = 0; r < runs.length; r += 2) relax(h, runs[r], runs[r + 1], 1.3, 0.3, this.flip);
      let peak = 0;
      for (let i = 0; i < n; i++) {
        const m = SnowScene.capTop(lim[i]);
        if (h[i] > m) h[i] = m;
        if (h[i] > peak) peak = h[i];
      }
      cap.peak = peak;
    }
  }

  /** A hard scroll shakes a third of the snow off the caps on screen. */
  private shakeCaps() {
    this.lastShake = this.t;
    for (let k = 0; k < this.onCount; k++) {
      const s = this.onScreen[k];
      const cap = s.cap;
      if (cap.peak < 1) continue;
      let vol = 0;
      for (let i = 0; i < cap.n; i++) {
        const r = cap.h[i] * 0.35;
        cap.h[i] -= r;
        vol += r;
      }
      cap.peak *= 0.65;
      // cap columns -> drift columns
      vol *= s.w / (cap.n - 1) / DRIFT_COL;
      const count = clamp(Math.round(vol / 4), 1, 10);
      const per = vol / count;
      for (let j = 0; j < count; j++) {
        const lx = Math.random() * s.w;
        this.emit(P_CLUMP, s.sx + lx, s.sy + this.baseAt(cap, lx) - this.capAt(cap, lx) - 1, rand(-40, 40), rand(-90, 30), rand(1.3, 2.8), rand(2.5, 3.5), per, 1);
      }
    }
  }

  private stepGather(dt: number) {
    if (this.press.phase !== 2) return;
    const g = this.gather;
    const p = this.ptr;
    g.t += dt;
    const u = Math.min(1, g.t / 1.4);
    g.r = 4 + 12 * (1 - (1 - u) ** 3);
    const k = Math.min(1, dt * 30);
    const ox = g.x;
    g.x += (p.x - g.x) * k;
    g.y += (p.y - g.y) * k;
    // it rolls a little as it is carried
    g.rot += ((g.x - ox) / g.r) * 0.6;
    // snow from the air spirals in while it grows
    g.acc += dt * (u < 1 ? 24 : 7);
    while (g.acc >= 1) {
      g.acc -= 1;
      const a = Math.random() * TAU;
      const d = rand(100, GATHER_RADIUS + 10);
      this.emit(P_VORTEX, g.x + Math.cos(a) * d, g.y + Math.sin(a) * d, 0, 0, rand(1.2, 3), 3, 0.25, rand(0.6, 0.95));
    }
  }

  /** Let go of the snowball: thrown with the pointer's last 80 ms, or dropped. */
  private release(ts: number, drop: boolean) {
    const g = this.gather;
    this.press.phase = 0;
    this.lockSelection(false);
    let vx = 0;
    let vy = 0;
    if (!drop) {
      const v = this.releaseVelocity(ts);
      vx = v[0];
      vy = v[1];
    }
    const s = Math.hypot(vx, vy);
    if (s > MAX_THROW) {
      vx *= MAX_THROW / s;
      vy *= MAX_THROW / s;
    } else if (s < 60) {
      vx = 0;
      vy = 0;
    }
    if (this.balls.length >= MAX_BALLS) this.balls.shift();
    this.balls.push({ x: g.x, y: g.y, vx, vy, r: g.r, rot: g.rot, spin: clamp(vx / (g.r * 3), -14, 14) });
  }

  private releaseVelocity(ts: number) {
    const out = this.vel;
    out[0] = out[1] = 0;
    if (this.hCount < 2) return out;
    const last = (this.hHead + 31) & 31;
    const tl = this.ht[last];
    // the pointer had stopped before letting go: just drop
    if (Math.abs(ts - tl) > 90 && ts > tl) return out;
    let j = last;
    for (let c = 1; c < this.hCount; c++) {
      j = (last - c + 32) & 31;
      if (tl - this.ht[j] >= 80) break;
    }
    const span = (tl - this.ht[j]) / 1000;
    if (span < 0.008) return out;
    out[0] = (this.hx[last] - this.hx[j]) / span;
    out[1] = (this.hy[last] - this.hy[j]) / span;
    return out;
  }

  private stepBalls(dt: number, sd: number) {
    const W = this.w;
    const H = this.h;
    const drag = Math.exp(-0.18 * dt);
    for (let i = this.balls.length - 1; i >= 0; i--) {
      const b = this.balls[i];
      b.y -= sd * 0.3;
      const prevBottom = b.y + b.r;
      b.vy += BALL_GRAVITY * dt;
      b.vx *= drag;
      b.vy *= drag;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.rot += b.spin * dt;
      // above the window it simply comes back down
      const gone =
        this.hitSnowman(b) ||
        this.hitCap(b, prevBottom) ||
        this.hitWall(b) ||
        this.hitDrift(b) ||
        b.y > H + 200 ||
        (b.y < 0 && (b.x < -200 || b.x > W + 200));
      if (gone) this.balls.splice(i, 1);
    }
  }

  private hitDrift(b: Ball) {
    const top = this.h - this.driftAt(b.x);
    if (b.y + b.r * 0.55 < top) return false;
    // a big ball that comes down more or less straight stays where it
    // lands (the start of a snowman); one thrown hard sideways bursts
    if (b.r >= 9 && Math.abs(b.vx) < 450 && b.x > b.r && b.x < this.w - b.r) {
      this.newSnowman(b, top);
    } else {
      this.splat(b.x, top, b.r, 0, -1, b.vx, b.vy);
      this.mound(b.x, b.r * 0.5, b.r * 1.6);
    }
    return true;
  }

  private hitWall(b: Ball) {
    if (b.y < -b.r) return false;
    const side = b.x - b.r * 0.6 < 0 ? -1 : b.x + b.r * 0.6 > this.w ? 1 : 0;
    if (!side) return false;
    this.addSplat(side, clamp(b.y, 8, this.h - 8), b.r);
    this.splat(side < 0 ? 0 : this.w, b.y, b.r * 0.7, -side, 0, 0, b.vy * 0.3);
    return true;
  }

  private hitCap(b: Ball, prevBottom: number) {
    if (b.vy <= 0) return false;
    const bottom = b.y + b.r;
    for (let k = 0; k < this.onCount; k++) {
      const s = this.onScreen[k];
      if (b.x < s.sx - b.r * 0.3 || b.x > s.sx + s.w + b.r * 0.3) continue;
      const lx = clamp(b.x - s.sx, 0, s.w);
      const top = s.sy + this.baseAt(s.cap, lx) - this.capAt(s.cap, lx);
      if (prevBottom <= top + 1 && bottom >= top) {
        this.splat(b.x, top, b.r * 0.8, 0, -1, b.vx, b.vy);
        this.capMound(s.cap, s.w, lx, b.r * 0.45, b.r * 1.6);
        return true;
      }
    }
    return false;
  }

  private hitSnowman(b: Ball) {
    for (let i = 0; i < this.snowmen.length; i++) {
      const m = this.snowmen[i];
      for (let k = m.balls.length - 1; k >= 0; k--) {
        const sb = m.balls[k];
        const dx = b.x - m.x;
        const dy = b.y - sb.y;
        const d = Math.hypot(dx, dy);
        if (d > b.r + sb.r * 0.92) continue;
        const onTop = k === m.balls.length - 1 && !m.done && b.vy > 0 && dy < 0;
        if (onTop && Math.abs(dx) < 0.9 * m.balls[0].r && b.r >= 5) {
          this.stackOn(m, b);
        } else {
          const nx = d > 0 ? dx / d : 0;
          const ny = d > 0 ? dy / d : -1;
          this.splat(m.x + nx * sb.r, sb.y + ny * sb.r, b.r * 0.8, nx, ny, b.vx, b.vy);
        }
        return true;
      }
    }
    return false;
  }

  private newSnowman(b: Ball, top: number) {
    if (this.snowmen.length >= MAX_SNOWMEN) {
      const old = this.snowmen.shift();
      if (old) this.poof(old);
    }
    this.snowmen.push({ x: b.x, balls: [{ r: b.r, y: top - b.r * 0.72, rot: b.rot }], done: false, dir: 1 });
    this.puff(b.x, top, b.r, 8);
  }

  private stackOn(m: Snowman, b: Ball) {
    const below = m.balls[m.balls.length - 1];
    const r = Math.min(b.r, below.r * 0.85);
    m.balls.push({ r, y: below.y - (below.r + r) * 0.82, rot: b.rot });
    this.puff(m.x, below.y - below.r, r * 0.8, 6);
    if (m.balls.length === 3) {
      m.done = true;
      m.dir = m.x < this.w / 2 ? 1 : -1;
      this.sparkleBurst(m.x, m.balls[2].y, 28);
    }
  }

  private stepSnowmen(dt: number) {
    const k = Math.min(1, dt * 10);
    for (let i = 0; i < this.snowmen.length; i++) {
      const m = this.snowmen[i];
      const base = m.balls[0];
      // it stands in the drift and rises and sinks with it
      base.y += (this.h - this.driftAt(m.x) - base.r * 0.72 - base.y) * k;
      for (let j = 1; j < m.balls.length; j++) {
        const lo = m.balls[j - 1];
        const b = m.balls[j];
        b.y = lo.y - (lo.r + b.r) * 0.82;
      }
    }
  }

  /** A fast sweep through a snowman knocks it into the drift. */
  private knockCheck(x0: number, y0: number, x1: number, y1: number) {
    const p = this.ptr;
    for (let i = this.snowmen.length - 1; i >= 0; i--) {
      const m = this.snowmen[i];
      for (let k = 0; k < m.balls.length; k++) {
        const b = m.balls[k];
        if (segDist(m.x, b.y, x0, y0, x1, y1) < b.r + 4) {
          this.snowmen.splice(i, 1);
          for (let j = 0; j < m.balls.length; j++) {
            const c = m.balls[j];
            const n = clamp(Math.round((c.r * c.r) / 5), 8, 50);
            const per = (c.r * c.r * 1.6) / n / DRIFT_COL;
            for (let q = 0; q < n; q++) {
              const a = Math.random() * TAU;
              const d = Math.sqrt(Math.random()) * c.r;
              this.emit(
                P_CLUMP,
                m.x + Math.cos(a) * d,
                c.y + Math.sin(a) * d,
                p.vx * rand(0.2, 0.55) + rand(-110, 110),
                p.vy * 0.15 - rand(60, 300),
                rand(1.2, 1 + c.r * 0.16),
                rand(1.4, 2.4),
                per,
                1
              );
            }
            this.puff(m.x, c.y, c.r, 4);
          }
          break;
        }
      }
    }
  }

  private stepParticles(dt: number, sd: number) {
    const H = this.h;
    const W = this.w;
    const t = this.t;
    const gathering = this.press.phase === 2;
    const g = this.gather;
    const shift = sd * 0.25;
    let i = 0;
    while (i < this.pn) {
      const life = this.plife[i] - dt;
      if (life <= 0) {
        this.kill(i);
        continue;
      }
      this.plife[i] = life;
      let k = this.pk[i];
      let vx = this.pvx[i];
      let vy = this.pvy[i];
      let x = this.px[i];
      let y = this.py[i] - shift;
      if (k === P_VORTEX && !gathering) {
        // the snowball was let go: these just drift off as flakes
        k = this.pk[i] = P_FLAKE;
      }
      if (k === P_VORTEX) {
        const dx = g.x - x;
        const dy = g.y - y;
        const d = Math.hypot(dx, dy) + 0.001;
        if (d < g.r * 0.9) {
          this.kill(i);
          continue;
        }
        const q = smoothstep(GATHER_RADIUS + 10, 15, d);
        const rad = 70 + 520 * q;
        const tan = 70 + 200 * q;
        const ux = dx / d;
        const uy = dy / d;
        const a = Math.min(1, dt * 7);
        vx += (ux * rad - uy * tan - vx) * a;
        vy += (uy * rad + ux * tan - vy) * a;
      } else if (k === P_FLAKE) {
        const a = Math.min(1, dt * 2.4);
        vx += (this.breeze + 22 * Math.sin(t * 1.3 + this.pph[i]) - vx) * a;
        vy += (38 + this.pr[i] * 12 - vy) * a;
      } else if (k === P_CLUMP) {
        vy += 1250 * dt;
        const dr = Math.exp(-0.7 * dt);
        vx *= dr;
        vy *= dr;
      } else if (k === P_PUFF) {
        const dr = Math.exp(-4 * dt);
        vx *= dr;
        vy = vy * dr - 12 * dt;
        this.pr[i] += this.pr[i] * 1.1 * dt;
      } else {
        // sparkles
        const dr = Math.exp(-3.2 * dt);
        vx *= dr;
        vy = vy * dr + 40 * dt;
      }
      x += vx * dt;
      y += vy * dt;
      this.px[i] = x;
      this.py[i] = y;
      this.pvx[i] = vx;
      this.pvy[i] = vy;
      if ((k === P_CLUMP || k === P_FLAKE) && vy > 0 && y >= H - this.driftAt(x) - this.pr[i] * 0.3) {
        const dep = this.pdep[i];
        if (dep > 0) this.deposit(x, dep);
        this.kill(i);
        continue;
      }
      if (x < -80 || x > W + 80 || y > H + 60) {
        this.kill(i);
        continue;
      }
      i++;
    }
  }

  private stepSplats(dt: number) {
    for (let i = 0; i < MAX_SPLATS; i++) {
      const s = this.splats[i];
      if (!s.live) continue;
      s.age += dt;
      // it sticks for a moment, then slides down the glass
      if (s.age > 0.35) s.y += s.speed * dt * Math.min(1, (s.age - 0.35) * 2);
      if (s.age > 5.2) s.live = false;
    }
  }

  /* ------------------------------------------------------------ snow mass */

  private driftAt(x: number) {
    const h = this.dh;
    const u = x / DRIFT_COL;
    const i = Math.floor(u);
    if (i < 0) return h[0];
    if (i >= this.dn - 1) return h[this.dn - 1];
    return h[i] + (h[i + 1] - h[i]) * (u - i);
  }

  /** Add snow at x, spread over three columns. */
  private deposit(x: number, amount: number) {
    const h = this.dh;
    const n = this.dn;
    const c = Math.round(x / DRIFT_COL);
    if (c < -1 || c > n) return;
    // less sticks where the drift is already full
    const q = clamp(this.driftAt(x) / this.hMax, 0, 1);
    const a = amount * (1 - q * q * q * q * 0.85);
    if (c - 1 >= 0 && c - 1 < n) h[c - 1] += a * 0.25;
    if (c >= 0 && c < n) h[c] += a * 0.5;
    if (c + 1 >= 0 && c + 1 < n) h[c + 1] += a * 0.25;
  }

  private mound(x: number, peak: number, hw: number) {
    const h = this.dh;
    const top = this.hMax * 1.1;
    const c0 = Math.max(0, Math.floor((x - hw) / DRIFT_COL));
    const c1 = Math.min(this.dn - 1, Math.ceil((x + hw) / DRIFT_COL));
    for (let i = c0; i <= c1; i++) {
      const u = (i * DRIFT_COL - x) / hw;
      if (u <= -1 || u >= 1) continue;
      const b = 1 - u * u;
      h[i] = Math.min(top, h[i] + peak * b * b);
    }
  }

  private capAt(cap: Cap, lx: number) {
    return this.capSample(cap.h, cap, lx);
  }

  /** how far below the surface line the stretch under lx sits */
  private baseAt(cap: Cap, lx: number) {
    return cap.base[clamp(Math.round((lx / cap.w) * (cap.n - 1)), 0, cap.n - 1)];
  }

  private capSample(a: Float32Array, cap: Cap, lx: number) {
    const u = (lx / cap.w) * (cap.n - 1);
    const i = Math.floor(u);
    if (i < 0) return a[0];
    if (i >= cap.n - 1) return a[cap.n - 1];
    return a[i] + (a[i + 1] - a[i]) * (u - i);
  }

  /** the most snow a cap column holds (a little over its fill target) */
  private static capTop(lim: number) {
    return lim > 0.05 ? lim * 1.25 + 0.2 : 0;
  }

  private capAdd(cap: Cap, lx: number, amount: number) {
    const c = Math.round((lx / cap.w) * (cap.n - 1));
    for (let k = -1; k <= 1; k++) {
      const i = c + k;
      if (i < 0 || i >= cap.n) continue;
      cap.h[i] = Math.min(SnowScene.capTop(cap.lim[i]), cap.h[i] + amount * (k === 0 ? 0.5 : 0.25));
    }
  }

  private capMound(cap: Cap, w: number, lx: number, peak: number, hw: number) {
    const sp = w / (cap.n - 1);
    for (let i = 0; i < cap.n; i++) {
      const u = (i * sp - lx) / hw;
      if (u <= -1 || u >= 1) continue;
      const b = 1 - u * u;
      cap.h[i] = Math.min(SnowScene.capTop(cap.lim[i]), cap.h[i] + peak * b * b);
    }
  }

  /* ------------------------------------------------------------- particles */

  private emit(kind: number, x: number, y: number, vx: number, vy: number, r: number, life: number, dep = 0, alpha = 1) {
    if (this.pn >= MAX_PARTICLES) return;
    const i = this.pn++;
    this.pk[i] = kind;
    this.px[i] = x;
    this.py[i] = y;
    this.pvx[i] = vx;
    this.pvy[i] = vy;
    this.pr[i] = r;
    this.plife[i] = life;
    this.pmax[i] = life;
    this.pdep[i] = dep;
    this.pa[i] = alpha;
    this.pph[i] = Math.random() * TAU;
  }

  private kill(i: number) {
    const j = --this.pn;
    if (i === j) return;
    this.pk[i] = this.pk[j];
    this.px[i] = this.px[j];
    this.py[i] = this.py[j];
    this.pvx[i] = this.pvx[j];
    this.pvy[i] = this.pvy[j];
    this.pr[i] = this.pr[j];
    this.plife[i] = this.plife[j];
    this.pmax[i] = this.pmax[j];
    this.pdep[i] = this.pdep[j];
    this.pa[i] = this.pa[j];
    this.pph[i] = this.pph[j];
  }

  /** Bits of a snowball bursting on a surface with normal (nx, ny). */
  private splat(x: number, y: number, r: number, nx: number, ny: number, vx: number, vy: number) {
    const n = clamp(Math.round(r * r * 0.36), 6, 90);
    const hard = 0.6 + 0.6 * Math.min(1, Math.hypot(vx, vy) / 1500);
    const size = Math.sqrt(r / 10);
    const per = (r * r * 0.9) / n / DRIFT_COL;
    for (let i = 0; i < n; i++) {
      const out = rand(60, 280) * hard * size;
      const side = rand(-1, 1) * rand(40, 240) * size;
      this.emit(
        P_CLUMP,
        x + rand(-0.4, 0.4) * r,
        y + rand(-0.4, 0.4) * r,
        nx * out - ny * side + vx * 0.12,
        ny * out + nx * side + vy * 0.05,
        rand(0.7, 1.1 + r * 0.1),
        rand(0.8, 1.6),
        per,
        1
      );
    }
    this.puff(x, y, r * 0.9, 3);
  }

  private puff(x: number, y: number, r: number, n: number) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU;
      const s = rand(20, 70);
      this.emit(P_PUFF, x + Math.cos(a) * r * 0.4, y + Math.sin(a) * r * 0.4, Math.cos(a) * s, Math.sin(a) * s - 10, r * rand(0.35, 0.6), rand(0.45, 0.8), 0, 0.32);
    }
  }

  private sparkleBurst(x: number, y: number, n: number) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU;
      const s = rand(70, 260);
      this.emit(i % 3 === 0 ? P_GOLD : P_STAR, x, y, Math.cos(a) * s, Math.sin(a) * s - 30, rand(3, 6.5), rand(0.7, 1.3), 0, 1);
    }
  }

  /** The oldest snowman makes way for a new one. */
  private poof(m: Snowman) {
    for (let j = 0; j < m.balls.length; j++) {
      const b = m.balls[j];
      this.puff(m.x, b.y, b.r * 1.4, 10);
      const n = Math.round(b.r * 0.8);
      for (let q = 0; q < n; q++) {
        this.emit(P_CLUMP, m.x + rand(-b.r, b.r), b.y + rand(-b.r, b.r), rand(-60, 60), rand(-140, -20), rand(1, 2.2), 1.6, (b.r * 0.6) / n, 1);
      }
    }
  }

  /** Touch: a little burst of flakes from the tap. */
  private flurry(x: number, y: number) {
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * TAU;
      const s = rand(70, 230);
      this.emit(P_FLAKE, x, y, Math.cos(a) * s, Math.sin(a) * s - 50, rand(1.4, 3.4), rand(3.5, 6), 0.4, rand(0.75, 0.95));
    }
  }

  private addSplat(side: number, y: number, r: number) {
    let s = this.splats[0];
    for (let i = 0; i < MAX_SPLATS; i++) {
      const c = this.splats[i];
      if (!c.live) {
        s = c;
        break;
      }
      if (c.age > s.age) s = c;
    }
    s.live = true;
    s.r = r * rand(1.2, 1.5);
    s.x = side < 0 ? s.r * 0.55 : this.w - s.r * 0.55;
    s.y = y;
    s.y0 = y;
    s.age = 0;
    s.speed = rand(8, 14);
    s.rot = Math.random() * TAU;
    s.n = 8 + Math.floor(Math.random() * 5);
    for (let k = 0; k < s.n; k++) s.lobes[k] = k % 2 ? rand(0.68, 0.92) : rand(0.95, 1.3);
    s.nd = 2 + Math.floor(Math.random() * 4);
    for (let k = 0; k < s.nd; k++) {
      // droplets thrown out across the glass, away from the edge
      const a = Math.atan2(rand(-1, 1), -side * rand(0.3, 1));
      const d = s.r * rand(1.25, 2.1);
      s.drops[k * 3] = Math.cos(a) * d;
      s.drops[k * 3 + 1] = Math.sin(a) * d;
      s.drops[k * 3 + 2] = s.r * rand(0.07, 0.16);
    }
  }

  /* ------------------------------------------------------------------ draw */

  private draw() {
    const ctx = this.ctx;
    const d = this.dpr;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, this.w, this.h);
    this.drawCaps();
    this.drawSnowmen();
    this.drawDrift();
    this.drawSnowmanShadows();
    this.drawSparkles();
    this.drawFlakes();
    this.drawParticles();
    for (let i = 0; i < this.balls.length; i++) {
      const b = this.balls[i];
      this.drawBall(b.x, b.y, b.r, b.rot);
    }
    if (this.press.phase === 2) {
      const g = this.gather;
      const s = g.r * 4.2;
      ctx.globalAlpha = 0.35;
      ctx.drawImage(this.sRound, g.x - s / 2, g.y - s / 2, s, s);
      this.drawBall(g.x, g.y, g.r, g.rot);
    }
    this.drawSplats();
    ctx.globalAlpha = 1;
  }

  private driftGradient() {
    const top = Math.max(12, this.driftPeak + 2);
    if (this.dGrad && Math.abs(top - this.gradTop) < 2.5) return this.dGrad;
    const g = this.ctx.createLinearGradient(0, this.h - top, 0, this.h);
    g.addColorStop(0, SNOW_TOP);
    g.addColorStop(0.5, SNOW_MID);
    g.addColorStop(1, SNOW_LOW);
    this.dGrad = g;
    this.gradTop = top;
    return g;
  }

  private drawDrift() {
    if (this.driftPeak < 0.3) return;
    const ctx = this.ctx;
    const h = this.dh;
    const H = this.h;
    const n = this.dn;
    ctx.beginPath();
    ctx.moveTo(-4, H + 4);
    let px = 0;
    let py = H - h[0];
    ctx.lineTo(-4, py);
    ctx.lineTo(0, py);
    for (let i = 1; i < n; i++) {
      const x = i * DRIFT_COL;
      const y = H - h[i];
      ctx.quadraticCurveTo(px, py, (px + x) / 2, (py + y) / 2);
      px = x;
      py = y;
    }
    ctx.lineTo(px, py);
    ctx.lineTo(px + 4, H + 4);
    ctx.closePath();
    ctx.globalAlpha = 1;
    ctx.fillStyle = this.driftGradient();
    ctx.fill();
    // a soft bright rim along the top (the sides and the bottom of the outline are off screen)
    ctx.globalAlpha = clamp(this.driftMean / 8, 0, 1);
    ctx.lineJoin = "round";
    ctx.strokeStyle = "rgba(255,255,255,0.16)";
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.strokeStyle = "rgba(255,255,255,0.95)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  private drawSparkles() {
    const ctx = this.ctx;
    const H = this.h;
    const t = this.t;
    const n = this.sparkX.length;
    for (let i = 0; i < n; i++) {
      const s = Math.sin(t * this.sparkRate[i] + this.sparkPh[i]);
      if (s < 0.86) continue;
      const x = this.sparkX[i];
      const hh = this.driftAt(x);
      if (hh < 5) continue;
      const a = ((s - 0.86) / 0.14) ** 2 * Math.min(1, (hh - 5) / 10);
      const size = this.sparkSize[i] * (0.55 + 0.45 * a) * STAR_SCALE;
      const y = H - hh + this.sparkD[i];
      ctx.globalAlpha = a;
      ctx.drawImage(i % 4 === 0 ? this.sGold : this.sStar, x - size / 2, y - size / 2, size, size);
    }
  }

  private drawFlakes() {
    const ctx = this.ctx;
    const d = this.dpr;
    const W = this.w;
    const H = this.h;
    const fl = this.flakes;
    for (let i = 0; i < fl.length; i++) {
      const f = fl[i];
      const x = f.sx;
      const y = f.y;
      if (y < -24 || y > H + 24 || x < -24 || x > W + 24) continue;
      ctx.globalAlpha = f.alpha;
      if (f.kind === 0) {
        const s = f.r * ROUND_SCALE;
        ctx.drawImage(this.sRound, x - s / 2, y - s / 2, s, s);
      } else {
        const s = f.r * CRYSTAL_SCALE;
        const c = Math.cos(f.rot) * d;
        const sn = Math.sin(f.rot) * d;
        ctx.setTransform(c, sn, -sn, c, x * d, y * d);
        ctx.drawImage(this.sCrystal[f.kind - 1], -s / 2, -s / 2, s, s);
      }
    }
    ctx.setTransform(d, 0, 0, d, 0, 0);
  }

  private drawParticles() {
    const ctx = this.ctx;
    for (let i = 0; i < this.pn; i++) {
      const k = this.pk[i];
      const life = this.plife[i];
      let a = this.pa[i];
      if (k === P_PUFF) a *= life / this.pmax[i];
      else if (k === P_STAR || k === P_GOLD) a *= Math.min(1, (life / this.pmax[i]) * 1.6);
      else if (life < 0.35) a *= life / 0.35;
      if (a < 0.01) continue;
      const r = this.pr[i];
      let spr = this.sRound;
      let size = r * ROUND_SCALE;
      if (k === P_CLUMP) {
        spr = this.sClump;
        size = r * CLUMP_SCALE;
      } else if (k === P_STAR || k === P_GOLD) {
        spr = k === P_GOLD ? this.sGold : this.sStar;
        size = r * STAR_SCALE;
      }
      ctx.globalAlpha = a;
      ctx.drawImage(spr, this.px[i] - size / 2, this.py[i] - size / 2, size, size);
    }
  }

  private capGradient(maxH: number) {
    const key = Math.round(maxH * 2);
    let g = this.capGrads.get(key);
    if (!g) {
      g = this.ctx.createLinearGradient(0, -key / 2, 0, 1);
      g.addColorStop(0, SNOW_TOP);
      g.addColorStop(0.55, SNOW_MID);
      g.addColorStop(1, SNOW_LOW);
      this.capGrads.set(key, g);
    }
    return g;
  }

  /**
   * Caps are drawn in their own coordinates (origin at the left end of the
   * line the snow sits on), one stretch at a time: the columns rise from the
   * base and each end bulges a little past the edge it sits on.
   */
  private drawCaps() {
    const ctx = this.ctx;
    const d = this.dpr;
    for (let k = 0; k < this.onCount; k++) {
      const s = this.onScreen[k];
      const cap = s.cap;
      if (cap.peak < 0.35) continue;
      const h = cap.h;
      const n = cap.n;
      const sp = s.w / (n - 1);
      const runs = cap.runs;
      const ov = Math.min(2.5, 0.1 + cap.peak * 0.2);
      const fill = this.capGradient(cap.maxH);
      for (let r = 0; r < runs.length; r += 2) {
        const a = runs[r];
        const b = runs[r + 1];
        if (h[a] + h[b] + h[(a + b) >> 1] < 0.6) continue;
        ctx.setTransform(d, 0, 0, d, s.sx * d, (s.sy + cap.base[a]) * d);
        this.capPath(h, a, b, sp, ov);
        ctx.globalAlpha = 1;
        ctx.fillStyle = fill;
        ctx.fill();
        // a faint shadow line where the snow meets the edge
        ctx.strokeStyle = CAP_EDGE;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(a * sp, 0.9);
        ctx.lineTo(b * sp, 0.9);
        ctx.stroke();
      }
    }
    ctx.setTransform(d, 0, 0, d, 0, 0);
  }

  /**
   * The outline of cap columns a..b down to the base: each end swells out
   * by ov a third of the way up and tucks back in at the base, the way a
   * pillow of snow sits on a ledge.
   */
  private capPath(h: Float32Array, a: number, b: number, sp: number, ov: number) {
    const ctx = this.ctx;
    ctx.beginPath();
    let px = a * sp;
    let py = -h[a];
    ctx.moveTo(px + 0.3, 0.9);
    ctx.bezierCurveTo(px - ov * 1.4, 0.9 + (py - 0.9) * 0.3, px - ov * 1.1, py, px, py);
    for (let i = a + 1; i <= b; i++) {
      const x = i * sp;
      const y = -h[i];
      ctx.quadraticCurveTo(px, py, (px + x) / 2, (py + y) / 2);
      px = x;
      py = y;
    }
    ctx.lineTo(px, py);
    ctx.bezierCurveTo(px + ov * 1.1, py, px + ov * 1.4, 0.9 + (py - 0.9) * 0.3, px - 0.3, 0.9);
    ctx.closePath();
  }

  private drawBall(x: number, y: number, r: number, rot: number) {
    const ctx = this.ctx;
    const d = this.dpr;
    const s = r * BALL_SCALE;
    ctx.globalAlpha = 1;
    ctx.drawImage(this.sBall, x - s / 2, y - s / 2, s, s);
    const c = Math.cos(rot) * d;
    const sn = Math.sin(rot) * d;
    ctx.setTransform(c, sn, -sn, c, x * d, y * d);
    ctx.drawImage(this.sBallTex, -s / 2, -s / 2, s, s);
    ctx.setTransform(d, 0, 0, d, 0, 0);
  }

  private drawSnowmen() {
    for (let i = 0; i < this.snowmen.length; i++) {
      const m = this.snowmen[i];
      for (let k = 0; k < m.balls.length; k++) {
        const b = m.balls[k];
        this.drawBall(m.x, b.y, b.r, b.rot);
      }
      if (m.done) this.drawDressing(m);
    }
  }

  private drawSnowmanShadows() {
    const ctx = this.ctx;
    for (let i = 0; i < this.snowmen.length; i++) {
      const m = this.snowmen[i];
      const r = m.balls[0].r;
      const y = this.h - this.driftAt(m.x);
      ctx.globalAlpha = 0.7;
      ctx.drawImage(this.sShadow, m.x - r * 1.35, y - r * 0.28, r * 2.7, r * 0.56);
    }
  }

  /** Coal eyes, a carrot towards the middle of the screen, twig arms, a scarf. */
  private drawDressing(m: Snowman) {
    const ctx = this.ctx;
    const dir = m.dir;
    const x = m.x;
    const mid = m.balls[1];
    const head = m.balls[2];
    const R = head.r;
    const Rm = mid.r;
    ctx.globalAlpha = 1;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // arms
    ctx.strokeStyle = TWIG;
    ctx.lineWidth = Math.max(1.3, Rm * 0.09);
    ctx.beginPath();
    for (let s = -1; s <= 1; s += 2) {
      const ax = x + s * Rm * 0.8;
      const ay = mid.y - Rm * 0.12;
      const ex = x + s * Rm * 1.8;
      const ey = mid.y - Rm * 0.78;
      ctx.moveTo(ax, ay);
      ctx.lineTo(ex, ey);
      // a forked twig end
      const fx = ax + (ex - ax) * 0.72;
      const fy = ay + (ey - ay) * 0.72;
      ctx.moveTo(fx, fy);
      ctx.lineTo(fx + s * Rm * 0.32, fy + Rm * 0.04);
      ctx.moveTo(ex, ey);
      ctx.lineTo(ex + s * Rm * 0.1, ey - Rm * 0.26);
    }
    ctx.stroke();

    // coal buttons
    ctx.fillStyle = COAL;
    for (let k = 0; k < 2; k++) {
      ctx.beginPath();
      ctx.arc(x + dir * Rm * 0.08, mid.y - Rm * 0.3 + k * Rm * 0.42, Math.max(0.9, Rm * 0.075), 0, TAU);
      ctx.fill();
    }

    // scarf: a band round the neck and one end hanging down
    const ny = head.y + R * 0.86;
    ctx.fillStyle = SCARF;
    ctx.beginPath();
    ctx.moveTo(x - R * 0.95, ny - R * 0.14);
    ctx.quadraticCurveTo(x, ny + R * 0.1, x + R * 0.95, ny - R * 0.14);
    ctx.lineTo(x + R * 0.92, ny + R * 0.15);
    ctx.quadraticCurveTo(x, ny + R * 0.42, x - R * 0.92, ny + R * 0.15);
    ctx.closePath();
    ctx.fill();
    const tx = x - dir * R * 0.45;
    ctx.beginPath();
    ctx.moveTo(tx - dir * R * 0.02, ny + R * 0.12);
    ctx.lineTo(tx - dir * R * 0.34, ny + R * 0.08);
    ctx.lineTo(tx - dir * R * 0.46, ny + R * 0.98);
    ctx.lineTo(tx - dir * R * 0.12, ny + R * 1.02);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = SCARF_SHADE;
    ctx.lineWidth = Math.max(1, R * 0.07);
    ctx.lineCap = "butt";
    ctx.beginPath();
    ctx.moveTo(tx - dir * R * 0.1, ny + R * 0.78);
    ctx.lineTo(tx - dir * R * 0.43, ny + R * 0.75);
    ctx.moveTo(x - R * 0.5, ny + R * 0.12);
    ctx.quadraticCurveTo(x, ny + R * 0.3, x + R * 0.5, ny + R * 0.12);
    ctx.stroke();
    ctx.lineCap = "round";

    // eyes, turned a little towards the nose
    ctx.fillStyle = COAL;
    const er = Math.max(1.1, R * 0.11);
    for (let s = -1; s <= 1; s += 2) {
      ctx.beginPath();
      ctx.arc(x + dir * R * 0.14 + s * R * 0.3, head.y - R * 0.2, er, 0, TAU);
      ctx.fill();
    }

    // carrot
    const bx = x + dir * R * 0.18;
    const by = head.y + R * 0.06;
    const hw = R * 0.12;
    ctx.fillStyle = CARROT;
    ctx.beginPath();
    ctx.moveTo(bx, by - hw);
    ctx.lineTo(bx + dir * R * 0.82, by + R * 0.12);
    ctx.lineTo(bx, by + hw);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = CARROT_SHADE;
    ctx.lineWidth = Math.max(0.7, R * 0.04);
    ctx.beginPath();
    ctx.moveTo(bx + dir * R * 0.22, by - hw * 0.55);
    ctx.lineTo(bx + dir * R * 0.26, by + hw * 0.35);
    ctx.moveTo(bx + dir * R * 0.45, by - hw * 0.1);
    ctx.lineTo(bx + dir * R * 0.48, by + hw * 0.6);
    ctx.stroke();
  }

  /** A splat's shading in units of its radius, scaled into place when drawn. */
  private splatGradient() {
    if (!this.splatGrad) {
      const g = this.ctx.createRadialGradient(-0.3, -0.38, 0.05, 0, 0, 1.2);
      g.addColorStop(0, "#ffffff");
      g.addColorStop(0.45, SPLAT_FILL);
      g.addColorStop(0.8, "#dde6f2");
      g.addColorStop(1, "#c9d6e8");
      this.splatGrad = g;
    }
    return this.splatGrad;
  }

  private drawSplats() {
    const ctx = this.ctx;
    const d = this.dpr;
    const pts = this.pts;
    for (let i = 0; i < MAX_SPLATS; i++) {
      const s = this.splats[i];
      if (!s.live) continue;
      const a = s.age < 3.2 ? 1 : Math.max(0, 1 - (s.age - 3.2) / 2);
      const r = s.r * (s.age < 0.08 ? 0.55 + 0.45 * (s.age / 0.08) : 1);
      // the wet trail it leaves on the glass
      const drop = s.y - s.y0;
      if (drop > 1) {
        ctx.globalAlpha = a * 0.14;
        ctx.fillStyle = SPLAT_TRAIL;
        ctx.fillRect(s.x - r * 0.4, s.y0 - r * 0.2, r * 0.8, drop);
      }
      // squashed flat against the glass: a lumpy blob
      const n = s.n;
      for (let k = 0; k < n; k++) {
        const ang = s.rot + (k * TAU) / n;
        pts[k * 2] = s.x + Math.cos(ang) * r * s.lobes[k] * 0.82;
        pts[k * 2 + 1] = s.y + Math.sin(ang) * r * s.lobes[k] * 1.1;
      }
      ctx.beginPath();
      let mx = (pts[(n - 1) * 2] + pts[0]) / 2;
      let my = (pts[(n - 1) * 2 + 1] + pts[1]) / 2;
      ctx.moveTo(mx, my);
      for (let k = 0; k < n; k++) {
        const j = (k + 1) % n;
        mx = (pts[k * 2] + pts[j * 2]) / 2;
        my = (pts[k * 2 + 1] + pts[j * 2 + 1]) / 2;
        ctx.quadraticCurveTo(pts[k * 2], pts[k * 2 + 1], mx, my);
      }
      ctx.closePath();
      // shaded like the ball it was, lit from the upper left (the outline
      // is placed already; only the gradient is scaled to the blob)
      ctx.setTransform(d * r, 0, 0, d * r, s.x * d, s.y * d);
      ctx.globalAlpha = a * 0.96;
      ctx.fillStyle = this.splatGradient();
      ctx.fill();
      ctx.setTransform(d, 0, 0, d, 0, 0);
      ctx.lineWidth = 1;
      ctx.strokeStyle = SPLAT_EDGE;
      ctx.stroke();
      ctx.globalAlpha = a * 0.95;
      ctx.fillStyle = SPLAT_FILL;
      for (let k = 0; k < s.nd; k++) {
        ctx.beginPath();
        ctx.arc(s.x + s.drops[k * 3], s.y + s.drops[k * 3 + 1], s.drops[k * 3 + 2], 0, TAU);
        ctx.fill();
      }
    }
  }

  /* -------------------------------------------------------- reduced motion */

  private scheduleStatic(delay: number) {
    if (!this.live || !this.reduced) return;
    if (delay < 0) {
      // a scroll: just redraw, at most once a frame
      if (!this.staticRaf) this.staticRaf = requestAnimationFrame(this.redrawStatic);
      return;
    }
    window.clearTimeout(this.staticTimer);
    this.staticTimer = window.setTimeout(() => {
      if (!this.live || !this.reduced) return;
      this.query();
      this.buildStatic();
      this.drawStatic();
    }, delay);
  }

  private redrawStatic = () => {
    this.staticRaf = 0;
    if (!this.live || !this.reduced) return;
    const now = performance.now();
    if (Math.abs(window.scrollY - this.queryScroll) > this.h * 0.5 && now - this.lastQuery > 300) {
      this.query(now);
      this.buildStatic();
    }
    this.drawStatic();
  };

  /** One still picture: a drift at about half height, caps, a few flakes. */
  private buildStatic() {
    const h = this.dh;
    for (let i = 0; i < this.dn; i++) {
      const x = i * DRIFT_COL;
      h[i] = this.hMax * 0.55 * (0.9 + 0.08 * Math.sin(x / 150 + 0.7) + 0.06 * this.noise(x / 60 + 9));
    }
    this.driftPeak = 0;
    let sum = 0;
    for (let i = 0; i < this.dn; i++) {
      if (h[i] > this.driftPeak) this.driftPeak = h[i];
      sum += h[i];
    }
    this.driftMean = this.dn ? sum / this.dn : 0;
    for (let k = 0; k < this.surfaces.length; k++) {
      const cap = this.surfaces[k].cap;
      let peak = 0;
      for (let i = 0; i < cap.n; i++) {
        cap.h[i] = cap.lim[i] * 0.6;
        if (cap.h[i] > peak) peak = cap.h[i];
      }
      cap.peak = peak;
    }
  }

  private drawStatic() {
    const ctx = this.ctx;
    const d = this.dpr;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, this.w, this.h);
    this.placeSurfaces(window.scrollY);
    this.drawCaps();
    this.drawDrift();
    // flakes at fixed, seeded spots
    const rnd = mulberry32(20241225);
    const W = this.w;
    const top = this.h - this.hMax * 0.6 - 10;
    for (let i = 0; i < 40; i++) {
      const x = rnd() * W;
      const y = rnd() * top;
      const zn = Math.pow(rnd(), 1.35);
      const crystal = rnd() < 0.3 && zn > 0.5;
      const variant = Math.floor(rnd() * 4);
      const rot = rnd() * TAU;
      const r = 1.2 + 3.3 * zn;
      ctx.globalAlpha = 0.55 + 0.4 * zn;
      if (crystal) {
        const s = r * CRYSTAL_SCALE;
        const c = Math.cos(rot) * d;
        const sn = Math.sin(rot) * d;
        ctx.setTransform(c, sn, -sn, c, x * d, y * d);
        ctx.drawImage(this.sCrystal[variant], -s / 2, -s / 2, s, s);
        ctx.setTransform(d, 0, 0, d, 0, 0);
      } else {
        const s = r * ROUND_SCALE;
        ctx.drawImage(this.sRound, x - s / 2, y - s / 2, s, s);
      }
    }
    ctx.globalAlpha = 1;
  }

  /* ----------------------------------------------------------------- debug */

  /** Development aid: run the simulation forward without waiting. */
  debugAdvance(seconds: number) {
    if (!this.live || this.reduced) return;
    const step = 1 / 60;
    let now = performance.now();
    for (let n = Math.ceil(seconds / step); n > 0; n--) {
      now += step * 1000;
      this.step(step, now);
    }
    this.draw();
  }

  /** Development aid: set the drift and the visible caps to a fill level. */
  debugFill(frac: number) {
    for (let i = 0; i < this.dn; i++) this.dh[i] = this.dTarget[i] * frac;
    this.driftPeak = this.hMax;
    for (let k = 0; k < this.surfaces.length; k++) {
      const cap = this.surfaces[k].cap;
      for (let i = 0; i < cap.n; i++) cap.h[i] = cap.lim[i] * frac;
      cap.peak = cap.maxH * frac;
    }
  }

  debugStats(): SnowStats {
    return {
      active: this.on,
      running: this.raf !== 0,
      reduced: this.reduced,
      flakes: this.flakes.length,
      particles: this.pn,
      balls: this.balls.length,
      snowmen: this.snowmen.map((m) => m.balls.length),
      splats: this.splats.filter((s) => s.live).length,
      surfaces: this.surfaces.length,
      capsOnScreen: this.onCount,
      driftMean: this.driftMean,
      driftPeak: this.driftPeak,
      driftMax: this.hMax,
      frameMs: this.cost,
      gathering: this.press.phase === 2,
    };
  }
}
