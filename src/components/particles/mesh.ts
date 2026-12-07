/**
 * Canvas overlay for Contact: one fine web laid across the whole background.
 *
 * Every node is tied to the nodes around it (a Delaunay triangulation,
 * rebuilt each frame while the nodes drift on a slow current), so the web is
 * a single sheet of lines and faint facets from edge to edge, with no loose
 * ends. Ties that change as the nodes move fade in and out, and nothing in
 * it comes and goes at random: each facet keeps its own shade, and the light
 * that plays over the web moves across it in slow swells.
 *
 * The cursor is part of the web. It parts around the particles' orbit rings
 * (a round opening that travels with the cursor and closes behind it), and
 * the outer ring is stitched into it: points around the ring are nodes of
 * the web like any other, so its ties and facets run right up to the ring
 * and none cross it. The web answers along the way the cursor goes: the
 * lines and facets it passes light up, strongest right behind it, and stay
 * lit for a moment, so its path shows as a ribbon of the web itself. Light
 * also runs out from the ring along the ties, and a click sends a wave of
 * light through the web.
 */

import type { MouseState } from "./stage";
import { Triangulation } from "./delaunay";

/** rgb triplets: [violet, sky, highlight] for light-on-dark and for ink-on-white */
const DARK = ["167, 139, 250", "56, 189, 248", "255, 255, 255"];
const INK = ["76, 29, 149", "3, 105, 161", "46, 16, 101"];
/** Christmas theme: frosty blue lines and warm, lamp-lit nodes */
const FROST = ["176, 204, 255", "255, 226, 178", "255, 255, 255"];

const SPRITE = 64;

function clamp(v: number, a: number, b: number) {
  return v < a ? a : v > b ? b : v;
}

const sprites = new Map<string, HTMLCanvasElement>();

/** A soft round glow in the given colour, drawn once and kept. */
function glowSprite(rgb: string) {
  let s = sprites.get(rgb);
  if (s) return s;
  s = document.createElement("canvas");
  s.width = s.height = SPRITE;
  const x = s.getContext("2d");
  if (x) {
    const c = SPRITE / 2;
    const g = x.createRadialGradient(c, c, 0, c, c, c);
    g.addColorStop(0, `rgba(${rgb}, 1)`);
    g.addColorStop(0.16, `rgba(${rgb}, 0.6)`);
    g.addColorStop(0.42, `rgba(${rgb}, 0.17)`);
    g.addColorStop(1, `rgba(${rgb}, 0)`);
    x.fillStyle = g;
    x.fillRect(0, 0, SPRITE, SPRITE);
  }
  sprites.set(rgb, s);
  return s;
}

interface Node {
  /** where it drifts: the web at rest */
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** where it is drawn: moved aside by the opening around the cursor */
  qx: number;
  qy: number;
  /** depth: 0 far .. 1 near */
  z: number;
  ph: number;
  /** twinkle rate */
  tw: number;
  /** lit 0..1, softly: around the cursor, by signals and ripples */
  act: number;
  /** lit 0..1 by the cursor passing: set at once, then fading */
  wake: number;
  /** ... as it shows: the light along the cursor's way comes up softly behind it */
  trail: number;
}

interface Signal {
  /** (may be one of the cursor's own points) */
  from: number;
  to: number;
  /** where the run set out: it keeps heading away from there */
  ox: number;
  oy: number;
  t: number;
  /** ties it may still go on along after this one */
  left: number;
  speed: number;
}

interface Ripple {
  x: number;
  y: number;
  t: number;
}

/** indices are packed into the keys of ties and facets: the nodes, then the cursor and the points around its ring */
const KEY = 1024;
/** nodes in a fresh web (beyond that it takes longer ties) ... */
const MAX_NODES = 760;
/** ... and in one that has reached out into a growing view (fewer than KEY - 1 - MAX_COLLAR) */
const CAP = 880;
/** how much of the web a shrinking view may leave out of sight (beyond its margin) before it is let go, px */
const SLACK = 140;
const MAX_COLLAR = 24;
const MAX_DEG = 14;
/** alpha buckets, finer towards faint (alpha = max * (level / LEVELS)^2) */
const LEVELS = 24;
const AMAX = 0.8;
const FMAX = 0.26;
const WIDTHS = [0.55, 0.9, 1.35];
/** seconds for a new tie to come in, and for one that has gone to fade */
const TIE_IN = 0.34;
const TIE_OUT = 0.3;
/** added to the presence (0..1) of a tie or facet while this frame's web has it */
const SEEN = 2;
const MAX_SIGNALS = 90;


function level(alpha: number, max: number) {
  return Math.min(LEVELS - 1, Math.floor(Math.sqrt(alpha / max) * LEVELS));
}

/** The tie length, margin and number of nodes of a fresh web across a view of w × h. */
function plan(w: number, h: number) {
  let a = clamp(w * 0.052, 58, 78);
  const pad = Math.round(a * 1.25);
  const area = (w + 2 * pad) * (h + 2 * pad);
  // (a triangular web with ties of length a has 2 / (sqrt(3) a^2) nodes per px^2)
  let n = Math.round((area * 1.1547) / (a * a));
  if (n > MAX_NODES) {
    n = MAX_NODES;
    a = Math.sqrt((area * 1.1547) / n);
  }
  return { a, pad, n: Math.max(n, 12) };
}

export class MeshLayer {
  /** Christmas theme colours */
  snowy = false;
  /** how much of the particles' orbit rings is in place around the cursor, 0..1 (0: they have left for a shape) */
  orbit = 1;
  private nodes: Node[] = [];
  private ctx: CanvasRenderingContext2D | null;
  private w = 1;
  private h = 1;
  /**
   * The frame the web lies in: the view it was laid out for, and as much
   * more as the view has grown into since (see resize()). With the margin
   * round it, the nodes wrap round it and the current repeats across it.
   */
  private lw = 1;
  private lh = 1;
  /**
   * The fraction of a node still owed to the stretches the web has reached
   * out into, sideways and downwards. (Kept apart: one carry shared by both,
   * on a window corner dragged a pixel at a time, would settle into giving
   * the nodes to one side for many steps on end, in stripes.)
   */
  private spare = [0, 0];
  private dpr = 1;
  private active = false;
  /** typical length of a tie, px */
  private a = 75;
  /** how far past the edges the web goes on, px */
  private pad = 94;
  /** radius of the outermost orbit ring of the particles, px */
  private ringR = 190;

  private mesh = new Triangulation();
  private px = new Float64Array(0);
  private py = new Float64Array(0);
  private push = new Float32Array(0);
  private deg = new Uint8Array(0);
  private adj = new Int16Array(0);
  /**
   * The cursor's own points, numbered on from the nodes: the cursor itself,
   * then the points around its outer orbit ring where the web is stitched to it.
   */
  private own: Node[] = Array.from({ length: 1 + MAX_COLLAR }, (_, k) => ({ x: 0, y: 0, vx: 0, vy: 0, qx: 0, qy: 0, z: 0.62, ph: 3.7 + k * 1.93, tw: 1, act: 0, wake: 0, trail: 0 }));
  /** how many points around the ring */
  private collar = 16;
  /** this frame's ties between the cursor's points and nodes: pairs of (own point, node) */
  private hubTies: number[] = [];
  /** how far in each tie and facet is, 0..1; negative for one that has left the web and is fading */
  private ties = new Map<number, number>();
  private faces = new Map<number, number>();

  /** the cursor, as of the last frame */
  private hx = 0;
  private hy = 0;
  /**
   * The opening for the particles' rings: its centre, which travels as the
   * rings do (they trail a quick cursor and catch up when it slows), and how
   * far open it is (0..1).
   */
  private cx = 0;
  private cy = 0;
  private cvx = 0;
  private cvy = 0;
  private hole = 0;
  private hubOn = 0;
  /** seconds since a click at the cursor: it scatters the rings, which gather again in a second or two */
  private struck = 99;
  /** an opening left behind (the pointer came back somewhere else), closing */
  private ghost = { x: 0, y: 0, s: 0 };

  private signals: Signal[] = [];
  private ripples: Ripple[] = [];
  private spawnHub = 0;
  private spawnAmbient = 0;
  /** batched strokes and fills: one path per colour/width/alpha bucket */
  private segs: number[][] = Array.from({ length: 3 * WIDTHS.length * LEVELS }, () => []);
  private tris: number[][] = Array.from({ length: 3 * LEVELS }, () => []);
  private flowV = { x: 0, y: 0 };
  private fk = new Float64Array(9);

  constructor(readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d");
  }

  /** Lays the web across the view, around orbit rings of radius ringR. */
  start(ringR: number) {
    this.ringR = ringR;
    this.active = true;
    this.hole = 0;
    this.hubOn = 0;
    this.struck = 99;
    this.ghost.s = 0;
    // (where the cursor was when the web last ran is not where it is now)
    this.hx = this.hy = NaN;
    this.relay();
    this.wipe();
  }

  /** A fresh web across the view. */
  private relay() {
    this.lw = this.w;
    this.lh = this.h;
    this.spare[0] = this.spare[1] = 0;
    this.nodes = [];
    const n = this.layout();
    const { pad } = this;
    this.add(n, -pad, -pad, this.lw + pad, this.lh + pad, 7);
    this.alloc();
    this.reset();
    this.settle(6, 0, this.w, this.h);
  }

  stop() {
    this.active = false;
    this.nodes = [];
    this.reset();
    this.wipe();
  }

  private wipe() {
    this.ctx?.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  /**
   * The size of the view (also while there is no web: the next one starts at
   * that size). The web stays where it is as the view changes, so nothing in
   * view moves or flickers. A view that grows has the web reach out into it:
   * the stretch past the web's frame (a margin out of view) is filled in as
   * densely as the rest, step by step as a window edge is dragged. A view
   * that shrinks keeps the web out of sight until more than SLACK px of it
   * is, and then lets go of that. (A phone's toolbar sliding in and out
   * changes the height all the time.) Only a view that wants ties of quite
   * another length, or more nodes than the web may have, gets a fresh web.
   */
  resize(w: number, h: number, dpr: number) {
    if (!Number.isFinite(w) || !Number.isFinite(h)) return;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.dpr = dpr;
    // (what was in view until now)
    const w0 = this.w;
    const h0 = this.h;
    this.w = w;
    this.h = h;
    if (!this.active) return;
    if (Math.abs(plan(w, h).a - this.a) > this.a * 0.15) {
      this.relay();
      return;
    }
    const { pad } = this;
    const nodes = this.nodes;
    const n0 = nodes.length;
    // Let go of what is well out of view (the nodes keep their order) ...
    let keep: Int32Array | null = null;
    if (this.lw - w > SLACK || this.lh - h > SLACK) {
      if (this.lw - w > SLACK) this.lw = w;
      if (this.lh - h > SLACK) this.lh = h;
      const xm = this.lw + pad;
      const ym = this.lh + pad;
      keep = new Int32Array(n0);
      let k = 0;
      for (let i = 0; i < n0; i++) {
        const o = nodes[i];
        if (o.x <= xm && o.y <= ym) {
          keep[i] = k;
          nodes[k++] = o;
        } else keep[i] = -1;
      }
      nodes.length = k;
    }
    // ... and reach out into what has come into view.
    if (w > this.lw) {
      const x0 = this.lw + pad;
      this.lw = w;
      this.reach(0, x0, -pad, w + pad, this.lh + pad, w0, h0);
    }
    if (h > this.lh) {
      const y0 = this.lh + pad;
      this.lh = h;
      this.reach(1, -pad, y0, this.lw + pad, h + pad, w0, h0);
    }
    if (nodes.length > CAP) {
      this.relay();
      return;
    }
    if (keep || nodes.length !== n0) {
      this.alloc();
      this.renumber(keep, n0);
    }
    this.fitFlow();
  }

  /**
   * Fills a stretch the web reaches out into, x0..x1 × y0..y1 (sideways,
   * axis 0, or downwards, 1; the frame already takes it in), as densely as
   * the rest. A wide one is evened out as a fresh web is, together with the
   * nodes that were out of the view of ow × oh until now. (A narrow one, from
   * a window edge dragged, would only be pressed against its far side.)
   */
  private reach(axis: 0 | 1, x0: number, y0: number, x1: number, y1: number, ow: number, oh: number) {
    // (a triangular web with ties of length a has 2 / (sqrt(3) a^2) nodes per px^2)
    this.spare[axis] += ((x1 - x0) * (y1 - y0) * 1.1547) / (this.a * this.a);
    const k = Math.floor(this.spare[axis]);
    this.spare[axis] -= k;
    const from = this.nodes.length;
    this.add(k, x0, y0, x1, y1, 12);
    if (Math.min(x1 - x0, y1 - y0) >= this.a) this.settle(4, from, ow, oh);
  }

  /**
   * The ties, facets and runs of light name nodes by number: after nodes
   * have come or gone they follow, so the web goes on as it was. keep: each
   * old node's new number, or -1 for one that has gone (null: all kept, in
   * order, and any new ones added after them). From n0 on, the old numbers
   * were the cursor's own points, which now follow the nodes.
   */
  private renumber(keep: Int32Array | null, n0: number) {
    const n1 = this.nodes.length;
    const re = (i: number) => (i >= n0 ? i - n0 + n1 : keep ? keep[i] : i);
    const ties = new Map<number, number>();
    for (const [key, v] of this.ties) {
      const j = re(key % KEY);
      const i = re(Math.floor(key / KEY));
      if (i >= 0 && j >= 0) ties.set(i * KEY + j, v);
    }
    const faces = new Map<number, number>();
    for (const [key, v] of this.faces) {
      const l = re(key % KEY);
      const ij = Math.floor(key / KEY);
      const j = re(ij % KEY);
      const i = re(Math.floor(ij / KEY));
      if (i >= 0 && j >= 0 && l >= 0) faces.set((i * KEY + j) * KEY + l, v);
    }
    this.ties = ties;
    this.faces = faces;
    this.signals = this.signals.filter((s) => {
      s.from = re(s.from);
      s.to = re(s.to);
      return s.from >= 0 && s.to >= 0;
    });
    this.hubTies.length = 0;
  }

  /** a click: a wave of light runs out through the web */
  pulse(x: number, y: number) {
    if (!this.active) return;
    this.ripples.push({ x, y, t: 0 });
    if (this.ripples.length > 4) this.ripples.shift();
    if (Math.hypot(x - this.cx, y - this.cy) < this.ringR * 1.5) this.struck = 0;
  }

  /** Sets the tie length and margin for the web's frame; returns how many nodes it takes. */
  private layout() {
    const { a, pad, n } = plan(this.lw, this.lh);
    this.a = a;
    this.pad = pad;
    // (the points around the ring: about a tie's length apart)
    this.collar = clamp(Math.round((2 * Math.PI * this.ringR) / (0.95 * a)), 8, MAX_COLLAR);
    this.fitFlow();
    return n;
  }

  /**
   * Adds k nodes in x0..x1 × y0..y1, evenly: each goes to the emptiest of a
   * few random spots there. (Measured round the frame, as the nodes wrap
   * round it: across its edges there are nodes too.)
   */
  private add(k: number, x0: number, y0: number, x1: number, y1: number, tries: number) {
    const list = this.nodes;
    const Lx = this.lw + 2 * this.pad;
    const Ly = this.lh + 2 * this.pad;
    for (let m = 0; m < k; m++) {
      let bx = 0;
      let by = 0;
      let bd = -1;
      for (let c = 0; c < tries; c++) {
        const x = x0 + Math.random() * (x1 - x0);
        const y = y0 + Math.random() * (y1 - y0);
        let d = Infinity;
        for (let i = 0; i < list.length; i++) {
          let dx = Math.abs(list[i].x - x);
          let dy = Math.abs(list[i].y - y);
          if (dx > Lx * 0.5) dx = Lx - dx;
          if (dy > Ly * 0.5) dy = Ly - dy;
          const dd = dx * dx + dy * dy;
          if (dd < d) d = dd;
        }
        if (d > bd) {
          bd = d;
          bx = x;
          by = y;
        }
      }
      list.push({
        x: bx,
        y: by,
        vx: 0,
        vy: 0,
        qx: bx,
        qy: by,
        // more far nodes than near ones
        z: Math.pow(Math.random(), 1.25),
        ph: Math.random() * 100,
        tw: 0.6 + Math.random() * 1.6,
        act: 0,
        wake: 0,
        trail: 0,
      });
    }
  }

  /** Buffers for as many nodes as there are. */
  private alloc() {
    const n = this.nodes.length;
    this.px = new Float64Array(n + 1 + MAX_COLLAR);
    this.py = new Float64Array(n + 1 + MAX_COLLAR);
    this.push = new Float32Array(n * 2);
    this.deg = new Uint8Array(n);
    this.adj = new Int16Array(n * MAX_DEG);
  }

  /**
   * Evens nodes out before they are seen: nodes too close step apart, a few
   * rounds, round the frame as they wrap round it (so none pile up at its
   * edges). Only the new ones, from `from` on, and those that were out of
   * the view of ow × oh until now move: a node in view stays put, and one
   * too close to it steps away by both shares.
   */
  private settle(rounds: number, from: number, ow: number, oh: number) {
    const nodes = this.nodes;
    const N = nodes.length;
    const { pad } = this;
    const Lx = this.lw + 2 * pad;
    const Ly = this.lh + 2 * pad;
    const free = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      const p = nodes[i];
      if (i >= from || p.x < 0 || p.y < 0 || p.x > ow || p.y > oh) free[i] = 1;
    }
    const keep = this.a * 0.8;
    for (let r = 0; r < rounds; r++) {
      for (let j = 0; j < N; j++) {
        if (!free[j]) continue;
        const o = nodes[j];
        for (let i = 0; i < N; i++) {
          // (a pair of free nodes once, from the later one)
          if (i === j || (free[i] && i > j)) continue;
          const p = nodes[i];
          let dx = p.x - o.x;
          if (dx > Lx * 0.5) dx -= Lx;
          else if (dx < -Lx * 0.5) dx += Lx;
          if (dx > keep || dx < -keep) continue;
          let dy = p.y - o.y;
          if (dy > Ly * 0.5) dy -= Ly;
          else if (dy < -Ly * 0.5) dy += Ly;
          const d2 = dx * dx + dy * dy;
          if (d2 >= keep * keep || d2 < 1e-6) continue;
          const d = Math.sqrt(d2);
          const f = ((keep - d) * 0.3) / d;
          if (free[i]) {
            p.x += dx * f;
            p.y += dy * f;
            o.x -= dx * f;
            o.y -= dy * f;
          } else {
            o.x -= 2 * dx * f;
            o.y -= 2 * dy * f;
          }
        }
      }
      for (let i = 0; i < N; i++) {
        if (!free[i]) continue;
        const n = nodes[i];
        if (n.x < -pad) n.x += Lx;
        else if (n.x >= this.lw + pad) n.x -= Lx;
        if (n.y < -pad) n.y += Ly;
        else if (n.y >= this.lh + pad) n.y -= Ly;
      }
    }
    for (let i = 0; i < N; i++) {
      if (!free[i]) continue;
      const n = nodes[i];
      // (and none left outside it)
      n.x = n.qx = clamp(n.x, -pad, this.lw + pad);
      n.y = n.qy = clamp(n.y, -pad, this.lh + pad);
    }
  }

  /** Forgets everything that names nodes by number. */
  private reset() {
    this.ties.clear();
    this.faces.clear();
    this.hubTies.length = 0;
    this.signals.length = 0;
    this.ripples.length = 0;
    this.mesh.count = 0;
  }

  /**
   * The current's wave numbers: nodes wrap around the margin of the web's
   * frame, so it has to repeat with that period (or it could point outwards
   * on both sides of the seam and pile the nodes up there). Each is rounded
   * to a whole number of waves, and each term rescaled to keep its speed.
   */
  private fitFlow() {
    const Lx = this.lw + 2 * this.pad;
    const Ly = this.lh + 2 * this.pad;
    const q = (k0: number, L: number) => (2 * Math.PI * Math.max(1, Math.round((k0 * L) / (2 * Math.PI)))) / L;
    const f = this.fk;
    f[0] = q(0.0042, Lx);
    f[1] = q(0.0035, Ly);
    f[2] = q(0.0023, Lx);
    f[3] = q(0.0023 * 0.7, Ly);
    f[4] = q(0.011, Lx);
    f[5] = q(0.0092, Ly);
    f[6] = Math.sqrt((0.0042 * 0.0035) / (f[0] * f[1]));
    f[7] = 0.6 * Math.sqrt((0.0023 * 0.0023 * 0.7) / (f[2] * f[3]));
    f[8] = 0.3 * Math.sqrt((0.011 * 0.0092) / (f[4] * f[5]));
  }

  /** A slow current without sources or sinks (the curl of a few drifting sine waves). */
  private flow(x: number, y: number, t: number) {
    const f = this.fk;
    const p1 = f[0] * x + t * 0.11;
    const p2 = f[1] * y - t * 0.083;
    const p3 = f[2] * x + f[3] * y + t * 0.057;
    const p4 = f[4] * x - t * 0.17;
    const p5 = f[5] * y + t * 0.13;
    const c3 = Math.cos(p3);
    const dx = f[6] * f[0] * Math.cos(p1) * Math.cos(p2) + f[7] * f[2] * c3 + f[8] * f[4] * Math.cos(p4) * Math.sin(p5);
    const dy = -f[6] * f[1] * Math.sin(p1) * Math.sin(p2) + f[7] * f[3] * c3 + f[8] * f[5] * Math.sin(p4) * Math.cos(p5);
    this.flowV.x = dy;
    this.flowV.y = -dx;
    return this.flowV;
  }

  /** Notes that this frame's web ties i < j (n: the number of nodes; from there on, the cursor's own points). */
  private tie(i: number, j: number, n: number) {
    const key = i * KEY + j;
    const v = this.ties.get(key);
    // (the triangle on its other side has noted it already)
    if (v !== undefined && v >= SEEN) return;
    this.ties.set(key, v === undefined ? SEEN : Math.abs(v) + SEEN);
    if (j >= n) {
      if (i < n) this.hubTies.push(j, i);
      return;
    }
    const { deg, adj } = this;
    if (deg[i] < MAX_DEG) adj[i * MAX_DEG + deg[i]++] = j;
    if (deg[j] < MAX_DEG) adj[j * MAX_DEG + deg[j]++] = i;
  }

  step(t: number, dt: number, m: MouseState, light: boolean, reduced: boolean, fade: number, scrollDelta: number) {
    const ctx = this.ctx;
    if (!ctx || !this.active) return;
    const { w, h, a, pad } = this;
    // (the web's frame: see resize())
    const fw = this.lw;
    const fh = this.lh;
    const nodes = this.nodes;
    const N = nodes.length;
    const ringR = this.ringR;
    const on = m.moved ? m.on : 0;
    const speed = Math.hypot(m.vx, m.vy);
    const moving = speed > 30;
    // the particles have left their rings (to spell the address): the web closes, and quietens
    const gone = 1 - clamp(this.orbit, 0, 1);

    /* ----------------------------------------------------------- cursor */
    // A pointer that comes back somewhere else leaves the old opening to
    // close where it was. (Only one the stage set down afresh, as it comes
    // back or a new touch lands: a quick one can cover as much in a frame at
    // 30 fps or after a stall, and it is still on its way.)
    const leapt = m.jump && Math.hypot(m.x - this.hx, m.y - this.hy) > 160;
    if (leapt && (this.hole > 0.02 || this.hubOn > 0.02)) {
      if (this.hole > this.ghost.s) {
        this.ghost.x = this.cx;
        this.ghost.y = this.cy;
        this.ghost.s = this.hole;
      }
      this.hole = 0;
      this.hubOn = 0;
      // (its ties go at once: fading, they would stretch all the way to where it is now)
      for (const key of this.ties.keys()) if (key % KEY >= N) this.ties.delete(key);
      for (const key of this.faces.keys()) if (key % KEY >= N) this.faces.delete(key);
    }
    // the stretch the cursor covered this frame (none if it has only just
    // arrived, or the web has: a pointer already on the page as it starts)
    const anew = leapt || on < 0.02 || Number.isNaN(this.hx);
    const lx = anew ? m.x : this.hx;
    const ly = anew ? m.y : this.hy;
    this.hx = m.x;
    this.hy = m.y;
    const hx = this.hx;
    const hy = this.hy;
    // The opening is the rings': it is there while they are, and comes and
    // goes at their pace. They take a second to gather round a cursor, and
    // a click scatters them. (No opening for a finger: its rings are wider
    // than a phone, and it is gone in a moment; none with reduced motion,
    // where there are no rings.)
    this.struck += dt;
    const hit = this.struck < 0.9;
    const want = reduced || m.touch || hit ? 0 : on * (1 - gone);
    this.hole += (want - this.hole) * Math.min(1, dt * (hit ? 7 : 2.2));
    // ... and it goes where they go. The particles match the cursor's speed
    // and close in on their place around it, both with some delay, so the
    // rings trail a quick cursor and catch up when it slows (the orbit rings
    // in shaders.ts; this is the same motion, for their centre).
    if (leapt || this.hole < 0.03) {
      this.cx = hx;
      this.cy = hy;
      this.cvx = this.cvy = 0;
    } else {
      const ex = hx - this.cx;
      const ey = hy - this.cy;
      const e = Math.hypot(ex, ey);
      const close = e * 3.2 > 260 ? 260 / e : 3.2;
      const grip = Math.min(1, 7 * Math.exp(-(e * e) / (ringR * ringR * 6)) * dt);
      const damp = Math.pow(0.965, dt * 60);
      this.cvx = (this.cvx + (m.vx + ex * close - this.cvx) * grip) * damp;
      this.cvy = (this.cvy + (m.vy + ey * close - this.cvy) * grip) * damp;
      this.cx += this.cvx * dt;
      this.cy += this.cvy * dt;
    }
    const cx = this.cx;
    const cy = this.cy;
    this.hubOn += (on - this.hubOn) * Math.min(1, dt * 8);
    this.ghost.s = Math.max(0, this.ghost.s - dt * 2.6);
    const hole = this.hole;
    const R0 = ringR * 1.2;
    const hub = this.hubOn > 0.02;
    // the ring the web is stitched to (once the opening is wide enough to have one)
    const rc = ringR * hole;
    const K = hub && rc > 10 ? this.collar : 0;
    // this frame's web has the nodes, and then E of the cursor's own points
    const E = hub ? 1 + K : 0;

    /* ------------------------------------------------------------ motion */
    if (!reduced) {
      // neighbours too close for an even web ease apart
      const push = this.push;
      push.fill(0);
      const deg = this.deg;
      const adj = this.adj;
      const keep = a * 0.7;
      for (let i = 0; i < N; i++) {
        const p = nodes[i];
        for (let q = 0; q < deg[i]; q++) {
          const j = adj[i * MAX_DEG + q];
          if (j <= i) continue;
          const o = nodes[j];
          const dx = p.x - o.x;
          const dy = p.y - o.y;
          const d2 = dx * dx + dy * dy;
          if (d2 >= keep * keep || d2 < 1e-6) continue;
          const d = Math.sqrt(d2);
          const f = ((keep - d) * 1.5) / d;
          push[i * 2] += dx * f;
          push[i * 2 + 1] += dy * f;
          push[j * 2] -= dx * f;
          push[j * 2 + 1] -= dy * f;
        }
      }
      for (let i = 0; i < N; i++) {
        const n = nodes[i];
        const f = this.flow(n.x, n.y, t);
        const depth = 0.85 + 0.3 * n.z;
        const tx = f.x * 2700 * depth + Math.sin(t * 0.21 + n.ph) * 3 + push[i * 2];
        const ty = f.y * 2700 * depth + Math.cos(t * 0.17 + n.ph * 0.6) * 3 + push[i * 2 + 1];
        n.vx += (tx - n.vx) * Math.min(1, dt * 1.2);
        n.vy += (ty - n.vy) * Math.min(1, dt * 1.2);
        n.x += n.vx * dt;
        n.y += n.vy * dt - scrollDelta * (0.22 + 0.14 * n.z);
        // Wrap around the margin of the frame; a node far out re-enters at
        // the opposite margin instead of appearing inside the view.
        if (n.x < -pad) n.x = Math.max(n.x + fw + 2 * pad, fw + pad * 0.5);
        else if (n.x > fw + pad) n.x = Math.min(n.x - fw - 2 * pad, -pad * 0.5);
        if (n.y < -pad) n.y = Math.max(n.y + fh + 2 * pad, fh + pad * 0.5);
        else if (n.y > fh + pad) n.y = Math.min(n.y - fh - 2 * pad, -pad * 0.5);
      }
    }

    // The opening: nodes move straight out from its centre, those nearest
    // the most, and no further than keeps the web's order (a node further
    // from the centre stays further), so it parts without tangling.
    const gs = this.ghost.s;
    const R2 = R0 * R0 * hole * hole;
    const G2 = R0 * R0 * gs * gs;
    const Rc2 = R0 * R0 * 4.4;
    const px = this.px;
    const py = this.py;
    for (let i = 0; i < N; i++) {
      const n = nodes[i];
      let x = n.x;
      let y = n.y;
      if (R2 > 4) {
        let dx = n.x - cx;
        let dy = n.y - cy;
        let r2 = dx * dx + dy * dy;
        if (r2 < 0.25) {
          dx = Math.cos(n.ph) * 0.5;
          dy = Math.sin(n.ph) * 0.5;
          r2 = 0.25;
        }
        const k = Math.sqrt(1 + (R2 * Math.exp(-r2 / Rc2)) / r2) - 1;
        x += dx * k;
        y += dy * k;
      }
      if (G2 > 4) {
        let dx = n.x - this.ghost.x;
        let dy = n.y - this.ghost.y;
        let r2 = dx * dx + dy * dy;
        if (r2 < 0.25) {
          dx = Math.cos(n.ph) * 0.5;
          dy = Math.sin(n.ph) * 0.5;
          r2 = 0.25;
        }
        const k = Math.sqrt(1 + (G2 * Math.exp(-r2 / Rc2)) / r2) - 1;
        x += dx * k;
        y += dy * k;
      }
      n.qx = px[i] = x;
      n.qy = py[i] = y;
    }

    /* ------------------------------------------------------------- ties */
    // The cursor is a node of the web too, and so are the points around its
    // outer ring: with them in, no tie can cross the ring. (They sit a
    // touch off a true circle: points all on one circle have no one web.)
    const own = this.own;
    own[0].qx = px[N] = hx;
    own[0].qy = py[N] = hy;
    for (let k = 0; k < K; k++) {
      const th = (2 * Math.PI * k) / K + 0.4;
      const r = rc * (1 + 0.012 * Math.sin(k * 2.399));
      own[1 + k].qx = px[N + 1 + k] = cx + Math.cos(th) * r;
      own[1 + k].qy = py[N + 1 + k] = cy + Math.sin(th) * r;
    }
    const built = N >= 3 && this.mesh.build(px, py, N + E);
    if (built) {
      const tri = this.mesh.tri;
      const { ties, faces } = this;
      this.deg.fill(0);
      this.hubTies.length = 0;
      for (let k = 0, e = this.mesh.count * 3; k < e; k += 3) {
        // i < j < l
        let i = tri[k];
        let j = tri[k + 1];
        let l = tri[k + 2];
        if (i > j) [i, j] = [j, i];
        if (j > l) [j, l] = [l, j];
        if (i > j) [i, j] = [j, i];
        this.tie(i, j, N);
        this.tie(j, l, N);
        this.tie(i, l, N);
        const key = (i * KEY + j) * KEY + l;
        const v = faces.get(key);
        if (v === undefined) faces.set(key, SEEN);
        else if (v < SEEN) faces.set(key, Math.abs(v) + SEEN);
      }
      // those of this frame's web come in, the others fade and go
      const up = dt / TIE_IN;
      const down = dt / TIE_OUT;
      for (const [key, v] of ties) {
        if (v >= SEEN) ties.set(key, Math.min(1, v - SEEN + up));
        else if (Math.abs(v) > down) ties.set(key, down - Math.abs(v));
        else ties.delete(key);
      }
      for (const [key, v] of faces) {
        if (v >= SEEN) faces.set(key, Math.min(1, v - SEEN + up));
        else if (Math.abs(v) > down) faces.set(key, down - Math.abs(v));
        else faces.delete(key);
      }
    }

    /* ------------------------------------------------------------- light */
    // The web is lit softly around the cursor, and brightly along the way it
    // goes: both measured on the web at rest, from the stretch the cursor
    // covered this frame, and both linger and fade (with reduced motion they
    // simply sit where the cursor is).
    if (reduced) {
      for (const n of nodes) n.act = n.wake = 0;
    } else {
      const ka = Math.exp(-dt / 0.9);
      const kw = Math.exp(-dt / 1.1);
      for (const n of nodes) {
        n.act = Math.max(0, n.act * ka - dt * 0.04);
        n.wake = Math.max(0, n.wake * kw - dt * 0.05);
      }
    }
    const sp = clamp(speed / 260, 0, 1);
    const glow = on * (reduced ? 0.6 : (0.34 + 0.3 * sp) * (1 - 0.6 * gone));
    const lead = on * (reduced ? 0.8 : (0.5 + 0.5 * sp) * (1 - 0.6 * gone));
    for (let k = 0; k < E; k++) {
      own[k].act = glow;
      own[k].wake = own[k].trail = lead;
    }
    if (on > 0.02) {
      const Rin = ringR * 0.9;
      const Rout = ringR * 1.9;
      const Win = a * 0.8;
      const Wout = a * 1.55;
      const sx = hx - lx;
      const sy = hy - ly;
      const sl = sx * sx + sy * sy;
      for (const n of nodes) {
        const u = sl > 1 ? clamp(((n.x - lx) * sx + (n.y - ly) * sy) / sl, 0, 1) : 1;
        const d = Math.hypot(n.x - lx - sx * u, n.y - ly - sy * u);
        if (d >= Rout) continue;
        const v = (d < Rin ? 1 : 0.5 + 0.5 * Math.cos((Math.PI * (d - Rin)) / (Rout - Rin))) * glow;
        if (v > n.act) n.act = v;
        if (d >= Wout) continue;
        const k = (d < Win ? 1 : 0.5 + 0.5 * Math.cos((Math.PI * (d - Win)) / (Wout - Win))) * lead;
        if (k > n.wake) n.wake = k;
      }
    }
    // (the light of the cursor's way does not flash on under it, where the
    // web is pressed aside: it comes up over a moment, behind the cursor)
    const rise = reduced ? 1 : Math.min(1, dt * 4.5);
    for (const n of nodes) n.trail = n.wake > n.trail ? n.trail + (n.wake - n.trail) * rise : n.wake;

    // Ripples light the nodes as the wave passes (a wave running out is
    // motion: none with reduced motion).
    if (reduced) this.ripples.length = 0;
    for (let r = this.ripples.length - 1; r >= 0; r--) {
      const rp = this.ripples[r];
      rp.t += dt;
      const front = rp.t * 700;
      const life = 1 - rp.t / 1.8;
      if (life <= 0) {
        this.ripples.splice(r, 1);
        continue;
      }
      for (let i = 0; i < N; i++) {
        const n = nodes[i];
        const d = Math.hypot(n.qx - rp.x, n.qy - rp.y);
        if (Math.abs(d - front) >= 40) continue;
        n.act = Math.max(n.act, 0.95 * life);
        // and on outwards along a tie that leads away from the click
        if (this.signals.length < MAX_SIGNALS && this.deg[i] && Math.random() < 0.03 * life) {
          const j = this.adj[i * MAX_DEG + ((Math.random() * this.deg[i]) | 0)];
          if (Math.hypot(nodes[j].qx - rp.x, nodes[j].qy - rp.y) > d) {
            this.signals.push({ from: i, to: j, ox: rp.x, oy: rp.y, t: 0, left: 2, speed: 300 + Math.random() * 120 });
          }
        }
      }
    }

    /* ----------------------------------------------------------- signals */
    if (!reduced && built) {
      if (hub && on > 0.3) {
        // from the cursor's ring, a little way out along the web: often while it moves
        this.spawnHub -= dt;
        if (this.spawnHub <= 0 && this.hubTies.length) {
          this.spawnHub = (moving ? 0.14 : 0.7 + 1.2 * gone) + Math.random() * (moving ? 0.12 : 0.7);
          if (this.signals.length < MAX_SIGNALS) {
            const q = ((Math.random() * this.hubTies.length) >> 1) << 1;
            this.signals.push({ from: this.hubTies[q], to: this.hubTies[q + 1], ox: cx, oy: cy, t: 0, left: 3, speed: 380 + Math.random() * 120 });
          }
        }
      } else if (on < 0.02) {
        // on its own, with no pointer about: now and then a light runs a few
        // ties through the web, which is never quite still
        this.spawnAmbient -= dt;
        if (this.spawnAmbient <= 0) {
          this.spawnAmbient = 1.1 + Math.random() * 1.2;
          const i = (Math.random() * N) | 0;
          if (this.deg[i] && this.signals.length < MAX_SIGNALS) {
            const j = this.adj[i * MAX_DEG + ((Math.random() * this.deg[i]) | 0)];
            this.signals.push({ from: i, to: j, ox: nodes[i].qx, oy: nodes[i].qy, t: 0, left: 5, speed: 190 + Math.random() * 110 });
          }
        }
      }
    }
    for (let s = this.signals.length - 1; s >= 0; s--) {
      const sg = this.signals[s];
      const to = nodes[sg.to];
      // (a run from one of the cursor's points needs that point; an end that
      // wrapped round to the other side would streak across the whole screen)
      const fr = sg.from < N ? nodes[sg.from] : sg.from < N + E ? own[sg.from - N] : undefined;
      if (!to || !fr || Math.abs(to.qx - fr.qx) > w * 0.5 || Math.abs(to.qy - fr.qy) > h * 0.5) {
        this.signals.splice(s, 1);
        continue;
      }
      sg.t += (dt * sg.speed) / Math.max(30, Math.hypot(to.qx - fr.qx, to.qy - fr.qy));
      if (sg.t < 1) continue;
      to.act = Math.max(to.act, 0.8);
      this.signals.splice(s, 1);
      if (sg.left <= 0 || Math.random() > 0.86 || !this.deg[sg.to]) continue;
      // on to the neighbour that leads furthest away from where the run set out
      const ax = to.qx - sg.ox;
      const ay = to.qy - sg.oy;
      const al = Math.hypot(ax, ay) + 0.001;
      let nx = -1;
      let ns = 0.15;
      for (let q = 0; q < this.deg[sg.to]; q++) {
        const j = this.adj[sg.to * MAX_DEG + q];
        if (j === sg.from) continue;
        const o = nodes[j];
        const bx = o.qx - to.qx;
        const by = o.qy - to.qy;
        const sc = (ax * bx + ay * by) / (al * (Math.hypot(bx, by) + 0.001)) + Math.random() * 0.45;
        if (sc > ns) {
          ns = sc;
          nx = j;
        }
      }
      if (nx >= 0) this.signals.push({ from: sg.to, to: nx, ox: sg.ox, oy: sg.oy, t: 0, left: sg.left - 1, speed: clamp(sg.speed * (0.88 + Math.random() * 0.2), 170, 520) });
    }

    /* -------------------------------------------------------------- draw */
    const dpr = this.dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = light ? "source-over" : "lighter";
    const frosty = this.snowy && !light;
    const pal = light ? INK : frosty ? FROST : DARK;
    const inkK = (light ? 0.75 : 1) * fade;
    const segs = this.segs;
    const tris = this.tris;
    for (const b of segs) b.length = 0;
    for (const b of tris) b.length = 0;
    // (a tie this long has an end that wrapped round to the other side, or
    // runs along the rim of the web, out of view)
    const far = a * 4.5;
    const thin = a * 3.2;
    // (one that has left the web fades where it is; if its ends part
    // meanwhile, as the opening moves through, it goes before it is drawn
    // out into a streak)
    const taut = a * 1.4;
    const snap = a * 2.1;

    // facets
    for (const [key, v] of this.faces) {
      const p = Math.abs(v);
      const l = key % KEY;
      const ij = (key - l) / KEY;
      const j = ij % KEY;
      const i = (ij - j) / KEY;
      // (all three the cursor's own: inside the ring, which stays clear)
      if (i >= N || l >= N + E) continue;
      const A = nodes[i];
      const B = j < N ? nodes[j] : own[j - N];
      const C = l < N ? nodes[l] : own[l - N];
      const longest = Math.max(Math.hypot(A.qx - B.qx, A.qy - B.qy), Math.hypot(B.qx - C.qx, B.qy - C.qy), Math.hypot(A.qx - C.qx, A.qy - C.qy));
      if (longest > far || (v < 0 && longest >= snap)) continue;
      const k = p * (longest > thin ? 1 - (longest - thin) / (far - thin) : 1) * (v < 0 && longest > taut ? 1 - (longest - taut) / (snap - taut) : 1) * (l < N ? 1 : this.hubOn) * inkK;
      const zt = (A.z + B.z + C.z) / 3;
      // its own shade, which it keeps, under a slow swell of light crossing the whole web
      const hash = Math.sin(A.ph * 12.9898 + B.ph * 78.233 + C.ph * 37.719) * 43758.5453;
      const sh = hash - Math.floor(hash);
      const shade = 0.16 + 0.84 * sh * sh;
      const swell = reduced ? 0.85 : 0.72 + 0.28 * Math.sin((A.qx + B.qx + C.qx) * 0.0007 + (A.qy + B.qy + C.qy) * 0.00047 - t * 0.45 + 1.3);
      const lit = (A.act + B.act + C.act) / 3;
      const ta = ((0.02 + 0.075 * zt) * shade * swell + (0.02 + 0.06 * zt) * lit) * k;
      if (ta >= 0.003) tris[(zt > 0.5 ? 1 : 0) * LEVELS + level(ta, FMAX)].push(A.qx, A.qy, B.qx, B.qy, C.qx, C.qy);
      // the way the cursor came: the facets along it glow
      const wk = Math.min(A.trail, B.trail, C.trail) * 0.26 * k;
      if (wk >= 0.004) tris[2 * LEVELS + level(wk, FMAX)].push(A.qx, A.qy, B.qx, B.qy, C.qx, C.qy);
    }

    // ties
    for (const [key, v] of this.ties) {
      const p = Math.abs(v);
      const j = key % KEY;
      const i = (key - j) / KEY;
      // (between the cursor's own points: inside the ring, or along it)
      if (i >= N || j >= N + E) continue;
      const A = nodes[i];
      const B = j < N ? nodes[j] : own[j - N];
      const len = Math.hypot(A.qx - B.qx, A.qy - B.qy);
      if (len > far || (v < 0 && len >= snap)) continue;
      const k = p * (len > thin ? 1 - (len - thin) / (far - thin) : 1) * (v < 0 && len > taut ? 1 - (len - taut) / (snap - taut) : 1) * (j < N ? 1 : this.hubOn) * inkK;
      const za = (A.z + B.z) * 0.5;
      const lit = 0.5 * Math.max(A.act, B.act) + 0.25 * (A.act + B.act);
      const swell = reduced ? 0.9 : 0.8 + 0.2 * Math.sin((A.qx + B.qx) * 0.00105 + (A.qy + B.qy) * 0.0007 - t * 0.45);
      // (the ties that stitch the web to the cursor's ring always show)
      const al = ((0.115 + 0.19 * za) * swell + (0.1 + 0.2 * za) * lit + (j < N ? 0 : 0.12)) * k;
      if (al >= 0.006) segs[((za > 0.5 ? 1 : 0) * WIDTHS.length + (za < 0.33 ? 0 : za < 0.66 ? 1 : 2)) * LEVELS + level(al, AMAX)].push(A.qx, A.qy, B.qx, B.qy);
      // the way the cursor came: the ties along it shine
      const wk = Math.min(A.trail, B.trail);
      const hl = (0.7 * wk + 0.2 * lit * lit) * k;
      if (hl >= 0.01) segs[(2 * WIDTHS.length + (wk > 0.7 ? 2 : wk > 0.35 ? 1 : 0)) * LEVELS + level(hl, AMAX)].push(A.qx, A.qy, B.qx, B.qy);
    }

    for (let fam = 0; fam < 3; fam++) {
      for (let lv = 0; lv < LEVELS; lv++) {
        const b = tris[fam * LEVELS + lv];
        if (!b.length) continue;
        const q = (lv + 0.5) / LEVELS;
        // (the facets along the cursor's way glow in the first colour, not in
        // white; in the snow all facets are frosty, the warm light is for
        // the nodes and the nearer ties)
        ctx.fillStyle = `rgba(${pal[fam === 1 && !frosty ? 1 : 0]}, ${(q * q * FMAX).toFixed(4)})`;
        ctx.beginPath();
        for (let p = 0; p < b.length; p += 6) {
          ctx.moveTo(b[p], b[p + 1]);
          ctx.lineTo(b[p + 2], b[p + 3]);
          ctx.lineTo(b[p + 4], b[p + 5]);
          ctx.closePath();
        }
        ctx.fill();
      }
    }
    ctx.lineCap = "round";
    for (let fam = 0; fam < 3; fam++) {
      for (let wl = 0; wl < WIDTHS.length; wl++) {
        ctx.lineWidth = WIDTHS[wl];
        for (let lv = 0; lv < LEVELS; lv++) {
          const b = segs[(fam * WIDTHS.length + wl) * LEVELS + lv];
          if (!b.length) continue;
          const q = (lv + 0.5) / LEVELS;
          ctx.strokeStyle = `rgba(${pal[fam]}, ${(q * q * AMAX).toFixed(4)})`;
          ctx.beginPath();
          for (let p = 0; p < b.length; p += 4) {
            ctx.moveTo(b[p], b[p + 1]);
            ctx.lineTo(b[p + 2], b[p + 3]);
          }
          ctx.stroke();
        }
      }
    }

    // signals: a bright head with a fading tail along the tie
    const head = glowSprite(pal[2]);
    const halo = glowSprite(pal[1]);
    for (const sg of this.signals) {
      const to = nodes[sg.to];
      const fr = sg.from < N ? nodes[sg.from] : own[sg.from - N];
      const fx = fr.qx;
      const fy = fr.qy;
      const x = fx + (to.qx - fx) * sg.t;
      const y = fy + (to.qy - fy) * sg.t;
      const tt = Math.max(0, sg.t - 0.3);
      const tx = fx + (to.qx - fx) * tt;
      const ty = fy + (to.qy - fy) * tt;
      const g = ctx.createLinearGradient(tx, ty, x, y);
      g.addColorStop(0, `rgba(${pal[1]}, 0)`);
      g.addColorStop(1, `rgba(${pal[2]}, ${(0.8 * inkK).toFixed(3)})`);
      ctx.strokeStyle = g;
      ctx.lineWidth = 1.5 + 0.7 * to.z;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(x, y);
      ctx.stroke();
      const s = 12 + 7 * to.z;
      ctx.globalAlpha = 0.5 * inkK;
      ctx.drawImage(halo, x - s, y - s, s * 2, s * 2);
      ctx.globalAlpha = 0.9 * inkK;
      ctx.drawImage(head, x - s * 0.3, y - s * 0.3, s * 0.6, s * 0.6);
      ctx.globalAlpha = 1;
    }

    // nodes: a glow that swells when lit, and a twinkling core
    for (const n of nodes) {
      if (n.qx < -20 || n.qx > w + 20 || n.qy < -20 || n.qy > h + 20) continue;
      const tw = reduced ? 1 : 0.74 + 0.26 * Math.sin(t * n.tw + n.ph);
      const fam = n.z > 0.5 ? 1 : 0;
      const lit = Math.max(n.act, n.trail);
      const ga = (0.07 + 0.5 * lit) * (0.4 + 0.6 * n.z) * tw * inkK;
      if (ga > 0.03) {
        const g = (5 + 9 * lit) * (0.7 + 0.8 * n.z);
        ctx.globalAlpha = clamp(ga, 0, 1);
        ctx.drawImage(glowSprite(pal[fam]), n.qx - g, n.qy - g, g * 2, g * 2);
      }
      const r = (0.75 + 1.6 * n.z) * (1 + 0.8 * lit);
      ctx.globalAlpha = clamp((0.34 + 0.45 * n.z + 0.4 * lit) * tw * inkK, 0, 1);
      ctx.drawImage(lit > 0.4 ? head : glowSprite(pal[fam]), n.qx - r * 2, n.qy - r * 2, r * 4, r * 4);
    }
    ctx.globalAlpha = 1;
    if (this.hubOn > 0.02) {
      const s = 18;
      ctx.globalAlpha = 0.8 * this.hubOn * inkK;
      ctx.drawImage(halo, hx - s, hy - s, s * 2, s * 2);
      ctx.drawImage(head, hx - 4, hy - 4, 8, 8);
      ctx.globalAlpha = 1;
    }
    ctx.globalCompositeOperation = "source-over";
  }
}
