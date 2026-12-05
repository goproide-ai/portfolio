/**
 * Canvas overlay that draws a living constellation over the particles.
 *
 * Nodes sit at three depths and drift with a slow, divergence-free current
 * (so they never bunch up), parallaxing with scroll. Nodes at similar depths
 * link up; dense pockets fill in with faint facets. Signals keep travelling
 * along the links on their own and hop on from node to node, lighting each
 * node they reach; the cursor sends more, wakes the nodes near it and pushes
 * them aside as it moves, and a click sends a wave of light outwards.
 *
 *   neural  — the network itself (Activities)
 *   magnet  — the same constellation, swirling into a loose galaxy around
 *             the cursor while it is on the page (Contact)
 */

import type { MouseState } from "./stage";

export type NetMode = "neural" | "magnet";

interface Node {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** depth: 0 far .. 1 near */
  z: number;
  ph: number;
  /** twinkle rate */
  tw: number;
  /** activation 0..1: lit by signals, the cursor, ripples */
  act: number;
  /** magnet: orbit radius as a multiple of the ring */
  orb: number;
}

interface Signal {
  /** -1 = from the cursor */
  from: number;
  to: number;
  fx: number;
  fy: number;
  t: number;
  len: number;
  hops: number;
  speed: number;
}

interface Ripple {
  x: number;
  y: number;
  t: number;
}

const ALEVELS = 14;
const AMAX = 0.8;
const WIDTHS = [0.55, 0.9, 1.35];
const SPRITE = 64;

/** rgb triplets: [violet, sky, highlight] for light-on-dark and for ink-on-white */
const DARK = ["167, 139, 250", "56, 189, 248", "255, 255, 255"];
const INK = ["76, 29, 149", "3, 105, 161", "46, 16, 101"];

function clamp(v: number, a: number, b: number) {
  return v < a ? a : v > b ? b : v;
}

export class NetLayer {
  mode: NetMode | null = null;
  private nodes: Node[] = [];
  private signals: Signal[] = [];
  private ripples: Ripple[] = [];
  private spawnCursor = 0;
  private spawnAmbient = 0;
  private ctx: CanvasRenderingContext2D | null;
  private w = 1;
  private h = 1;
  private dpr = 1;
  private sprites = new Map<string, HTMLCanvasElement>();
  /** link strength between node pairs (n*n), rebuilt every frame */
  private link = new Float32Array(0);
  private adj: number[][] = [];
  /** batched strokes and fills: one path per colour/width/alpha bucket */
  private segs: number[][] = Array.from({ length: 2 * WIDTHS.length * ALEVELS }, () => []);
  private tris: number[][] = Array.from({ length: 2 * ALEVELS }, () => []);
  private flowV = { x: 0, y: 0 };
  /** flow wave numbers a, b, cx, cy, d, e and term amplitudes (see fitFlow) */
  private fk = new Float64Array(9);

  constructor(readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d");
    this.fitFlow();
  }

  resize(w: number, h: number, dpr: number) {
    // Keep the constellation where it is relative to the view, but only on a
    // real change of layout: a phone's toolbar sliding in and out changes the
    // height all the time, and stretching the nodes with it makes them jump.
    const kx = w / this.w;
    const ky = h / this.h;
    const relayout = Math.abs(w - this.w) > 1 || Math.abs(h - this.h) > 140;
    if (relayout && this.nodes.length && Number.isFinite(kx) && Number.isFinite(ky)) {
      for (const n of this.nodes) {
        n.x *= kx;
        n.y *= ky;
      }
    }
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.fitFlow();
  }

  /**
   * Nodes wrap around a margin of 40px, so the current has to repeat with
   * the same period: otherwise it can point outwards on both sides of the
   * seam and nodes bounce between the two edges, piling up off screen. Each
   * wave number is rounded to a whole number of waves across the period, and
   * each term is rescaled to keep its speed.
   */
  private fitFlow() {
    const Lx = this.w + 80;
    const Ly = this.h + 80;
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
    f[8] = 0.35 * Math.sqrt((0.011 * 0.0092) / (f[4] * f[5]));
  }

  setMode(mode: NetMode | null, mobile: boolean) {
    this.mode = mode;
    this.signals = [];
    this.ripples = [];
    const n = mode === "neural" ? (mobile ? 58 : 128) : mode === "magnet" ? (mobile ? 50 : 112) : 0;
    this.nodes = Array.from({ length: n }, () => ({
      x: Math.random() * this.w,
      y: Math.random() * this.h,
      vx: 0,
      vy: 0,
      // more far nodes than near ones
      z: Math.pow(Math.random(), 1.35),
      ph: Math.random() * 100,
      tw: 0.6 + Math.random() * 1.6,
      act: 0,
      orb: 0.45 + Math.random() * 1.9,
    }));
    this.link = new Float32Array(n * n);
    this.adj = Array.from({ length: n }, () => []);
    this.clear();
  }

  /** a click: a wave of light runs out through the network */
  pulse(x: number, y: number) {
    if (!this.mode) return;
    this.ripples.push({ x, y, t: 0 });
    if (this.ripples.length > 4) this.ripples.shift();
  }

  clear() {
    this.ctx?.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  private sprite(rgb: string) {
    let s = this.sprites.get(rgb);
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
    this.sprites.set(rgb, s);
    return s;
  }

  /**
   * A slow current without sources or sinks (the curl of a few drifting
   * sine waves), so the nodes keep an even spread while they wander.
   */
  private flow(x: number, y: number, t: number) {
    const f = this.fk;
    const p1 = f[0] * x + t * 0.11;
    const p2 = f[1] * y - t * 0.083;
    const p3 = f[2] * x + f[3] * y + t * 0.057;
    const p4 = f[4] * x - t * 0.17;
    const p5 = f[5] * y + t * 0.13;
    const c3 = Math.cos(p3);
    const s4 = Math.sin(p4);
    const s5 = Math.sin(p5);
    // psi = A1 sin(p1) cos(p2) + A2 sin(p3) + A3 sin(p4) sin(p5)
    const dx = f[6] * f[0] * Math.cos(p1) * Math.cos(p2) + f[7] * f[2] * c3 + f[8] * f[4] * Math.cos(p4) * s5;
    const dy = -f[6] * f[1] * Math.sin(p1) * Math.sin(p2) + f[7] * f[3] * c3 + f[8] * f[5] * s4 * Math.cos(p5);
    this.flowV.x = dy;
    this.flowV.y = -dx;
    return this.flowV;
  }

  step(t: number, dt: number, m: MouseState, light: boolean, reduced: boolean, fade: number, scrollDelta: number) {
    const ctx = this.ctx;
    if (!ctx || !this.mode) return;
    const { w, h } = this;
    const nodes = this.nodes;
    const N = nodes.length;
    const on = m.on * (m.present ? 1 : 0);
    const mx = m.x;
    const my = m.y;
    const magnet = this.mode === "magnet";
    const ring = Math.min(140, Math.max(80, w * 0.08));
    const moving = Math.hypot(m.vx, m.vy) > 30;

    /* ------------------------------------------------------------ motion */
    if (!reduced) {
      for (let i = 0; i < N; i++) {
        const n = nodes[i];
        const depth = 0.45 + 0.75 * n.z;
        const f = this.flow(n.x, n.y, t);
        let tx = f.x * 4300 * depth + Math.sin(t * 0.21 + n.ph) * 4;
        let ty = f.y * 4300 * depth + Math.cos(t * 0.17 + n.ph * 0.6) * 4;
        let k = 1.1;
        if (on > 0.02) {
          const dx = n.x - mx;
          const dy = n.y - my;
          const d = Math.hypot(dx, dy) + 0.001;
          if (magnet) {
            // A loose galaxy: every node keeps its own orbit radius, inner
            // ones turn faster, so the swirl never collapses into one ring.
            const r = ring * n.orb;
            const vt = 150 * Math.sqrt(ring / Math.max(40, r)) * (0.75 + 0.5 * n.z);
            const vr = clamp((r - d) * 2.2, -260, 260);
            const ox = (dx / d) * vr - (dy / d) * vt;
            const oy = (dy / d) * vr + (dx / d) * vt;
            tx += (ox - tx) * on;
            ty += (oy - ty) * on;
            k = 1.1 + 1.4 * on;
          } else {
            // The cursor wades through: nearby nodes are pushed aside and
            // dragged along a little, and they wake up.
            // (Only while it moves: a resting cursor would slowly clear a
            // round hole around itself.)
            const R = 210;
            if (d < R) {
              const fall = 1 - d / R;
              const q = fall * fall * on;
              const push = q * clamp(Math.hypot(m.vx, m.vy) / 400, 0, 1);
              tx += (dx / d) * 90 * push + m.vx * 0.22 * push;
              ty += (dy / d) * 90 * push + m.vy * 0.22 * push;
              n.act = Math.max(n.act, q * (moving ? 0.9 : 0.55));
            }
          }
        }
        n.vx += (tx - n.vx) * Math.min(1, dt * k);
        n.vy += (ty - n.vy) * Math.min(1, dt * k);
        n.x += n.vx * dt;
        n.y += n.vy * dt - scrollDelta * (0.12 + 0.4 * n.z);
        // Wrap around the edges, but not while the magnet swirl holds the
        // node (its wide outer orbits pass off screen near an edge and would
        // come back across the whole page), and a node far out re-enters at
        // the opposite margin instead of appearing inside the view.
        if (!(magnet && on > 0.02)) {
          if (n.x < -40) n.x = Math.max(n.x + w + 80, w + 20);
          else if (n.x > w + 40) n.x = Math.min(n.x - w - 80, -20);
          if (n.y < -40) n.y = Math.max(n.y + h + 80, h + 20);
          else if (n.y > h + 40) n.y = Math.min(n.y - h - 80, -20);
        }
      }
    }
    for (const n of nodes) n.act = Math.max(0, n.act - dt * 1.1);

    /* ------------------------------------------------------------- links */
    const D = magnet ? clamp(w * 0.1, 95, 150) : clamp(w * 0.11, 100, 165);
    const link = this.link;
    link.fill(0);
    for (let i = 0; i < N; i++) this.adj[i].length = 0;
    for (let i = 0; i < N; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < N; j++) {
        const b = nodes[j];
        const dz = Math.abs(a.z - b.z);
        if (dz > 0.42) continue;
        const za = (a.z + b.z) * 0.5;
        const Dz = D * (0.62 + 0.62 * za);
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        if (Math.abs(dx) > Dz || Math.abs(dy) > Dz) continue;
        const d = Math.hypot(dx, dy);
        if (d > Dz) continue;
        const s = Math.pow(1 - d / Dz, 1.4) * Math.sqrt(1 - dz / 0.42);
        link[i * N + j] = link[j * N + i] = s;
        this.adj[i].push(j);
      }
    }

    // Ripples light the nodes as the wave passes (a wave running out is
    // motion: none with reduced motion).
    if (reduced) this.ripples.length = 0;
    for (let r = this.ripples.length - 1; r >= 0; r--) {
      const rp = this.ripples[r];
      rp.t += dt;
      const front = rp.t * 560;
      const life = 1 - rp.t / 1.8;
      if (life <= 0) {
        this.ripples.splice(r, 1);
        continue;
      }
      for (let i = 0; i < N; i++) {
        const n = nodes[i];
        const d = Math.hypot(n.x - rp.x, n.y - rp.y);
        if (Math.abs(d - front) < 34) {
          n.act = Math.max(n.act, 0.95 * life);
          // and fire outwards along a link that leads away from the click
          if (!reduced && this.signals.length < 120 && Math.random() < 0.18 * life) {
            const nb = this.allNeighbours(i);
            const j = nb.length ? nb[(Math.random() * nb.length) | 0] : -1;
            if (j >= 0 && Math.hypot(nodes[j].x - rp.x, nodes[j].y - rp.y) > d) this.fire(i, j, 0, 300 + Math.random() * 120);
          }
        }
      }
    }

    /* ----------------------------------------------------------- signals */
    if (!reduced) {
      // On their own: the network is always quietly thinking.
      this.spawnAmbient -= dt;
      if (this.spawnAmbient <= 0) {
        this.spawnAmbient = (magnet ? 0.5 : 0.22) + Math.random() * (magnet ? 0.6 : 0.3);
        const i = (Math.random() * N) | 0;
        const nb = this.allNeighbours(i);
        if (nb.length && this.signals.length < 120) this.fire(i, nb[(Math.random() * nb.length) | 0], 0, 160 + Math.random() * 120);
      }
      // From the cursor while it moves.
      if (!magnet && on > 0.05) {
        this.spawnCursor -= dt;
        if (this.spawnCursor <= 0) {
          this.spawnCursor = (moving ? 0.08 : 0.3) + Math.random() * 0.08;
          const Dc = Math.min(280, Math.max(160, w * 0.2));
          const near: number[] = [];
          for (let i = 0; i < N; i++) if (Math.hypot(nodes[i].x - mx, nodes[i].y - my) < Dc) near.push(i);
          if (near.length && this.signals.length < 120) {
            const to = near[(Math.random() * near.length) | 0];
            this.signals.push({ from: -1, to, fx: mx, fy: my, t: 0, len: Math.hypot(nodes[to].x - mx, nodes[to].y - my), hops: 0, speed: 520 });
          }
        }
      }
    }
    for (let s = this.signals.length - 1; s >= 0; s--) {
      const sg = this.signals[s];
      const to = nodes[sg.to];
      if (!to) {
        this.signals.splice(s, 1);
        continue;
      }
      if (sg.from >= 0) {
        // the link may have moved: follow both ends
        const fr = nodes[sg.from];
        sg.fx = fr.x;
        sg.fy = fr.y;
        sg.len = Math.hypot(to.x - fr.x, to.y - fr.y);
      }
      // An end wrapped to the other side: the link is gone (drawn on, the
      // signal would streak across the whole screen).
      if (Math.abs(to.x - sg.fx) > w * 0.5 || Math.abs(to.y - sg.fy) > h * 0.5) {
        this.signals.splice(s, 1);
        continue;
      }
      sg.t += reduced ? 1 : (dt * sg.speed) / Math.max(30, sg.len);
      if (sg.t >= 1) {
        to.act = 1;
        if (!reduced && sg.hops < 6 && Math.random() < 0.66) {
          const nb = this.allNeighbours(sg.to).filter((j) => j !== sg.from);
          if (nb.length) this.fire(sg.to, nb[(Math.random() * nb.length) | 0], sg.hops + 1, clamp(sg.speed * (0.85 + Math.random() * 0.3), 150, 520));
        }
        this.signals.splice(s, 1);
      }
    }

    /* -------------------------------------------------------------- draw */
    const dpr = this.dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = light ? "source-over" : "lighter";
    const pal = light ? INK : DARK;
    const inkK = light ? 0.75 : 1;
    // The magnet constellation shares the page with a bright particle
    // vortex: it needs more presence to read as more than stray dots.
    const boost = magnet ? 1.55 : 1;
    const segs = this.segs;
    const tris = this.tris;
    for (const b of segs) b.length = 0;
    for (const b of tris) b.length = 0;
    const Dc = magnet ? ring * 2.4 : Math.min(280, Math.max(160, w * 0.2));

    // links (and the faint facets between three linked nodes)
    let triCount = 0;
    for (let i = 0; i < N; i++) {
      const a = nodes[i];
      const nb = this.adj[i];
      for (let q = 0; q < nb.length; q++) {
        const j = nb[q];
        const b = nodes[j];
        const s = link[i * N + j];
        const za = (a.z + b.z) * 0.5;
        const breathe = reduced ? 1 : 0.72 + 0.28 * Math.sin(t * 0.7 + a.ph + b.ph);
        let al = s * (0.07 + 0.26 * za) * (1 + 2.2 * Math.max(a.act, b.act)) * breathe * boost;
        if (on > 0.02) {
          const dm = Math.hypot((a.x + b.x) * 0.5 - mx, (a.y + b.y) * 0.5 - my);
          if (dm < Dc) al *= 1 + 1.4 * (1 - dm / Dc) * on;
        }
        al *= fade * inkK;
        if (al >= 0.008) {
          const fam = za > 0.5 ? 1 : 0;
          const wl = za < 0.33 ? 0 : za < 0.66 ? 1 : 2;
          const lv = Math.min(ALEVELS - 1, Math.floor((al / AMAX) * ALEVELS));
          segs[(fam * WIDTHS.length + wl) * ALEVELS + lv].push(a.x, a.y, b.x, b.y);
        }
        // facets: i < j < k, all three linked
        if (triCount < 240 && za > 0.28) {
          for (let r = q + 1; r < nb.length; r++) {
            const k = nb[r];
            const s2 = link[j * N + k];
            if (s2 <= 0) continue;
            const c = nodes[k];
            const sm = Math.min(s, link[i * N + k], s2);
            const zt = (a.z + b.z + c.z) / 3;
            const ta = sm * (0.035 + 0.1 * zt) * (1 + 3 * Math.max(a.act, b.act, c.act)) * fade * inkK * boost;
            if (ta < 0.004) continue;
            const lv = Math.min(ALEVELS - 1, Math.floor((ta / 0.25) * ALEVELS));
            tris[(zt > 0.5 ? 1 : 0) * ALEVELS + lv].push(a.x, a.y, b.x, b.y, c.x, c.y);
            if (++triCount >= 240) break;
          }
        }
      }
    }
    // the cursor reaches out to the nodes around it
    if (on > 0.02) {
      for (let i = 0; i < N; i++) {
        const n = nodes[i];
        const d = Math.hypot(n.x - mx, n.y - my);
        if (d > Dc) continue;
        const al = (1 - d / Dc) * (magnet ? 0.55 : 0.5) * on * fade * inkK * (0.5 + 0.5 * n.z);
        if (al < 0.008) continue;
        const lv = Math.min(ALEVELS - 1, Math.floor((al / AMAX) * ALEVELS));
        segs[(1 * WIDTHS.length + 0) * ALEVELS + lv].push(mx, my, n.x, n.y);
      }
    }

    for (let fam = 0; fam < 2; fam++) {
      for (let lv = 0; lv < ALEVELS; lv++) {
        const b = tris[fam * ALEVELS + lv];
        if (!b.length) continue;
        ctx.fillStyle = `rgba(${pal[fam]}, ${(((lv + 0.5) / ALEVELS) * 0.25).toFixed(4)})`;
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
    for (let fam = 0; fam < 2; fam++) {
      for (let wl = 0; wl < WIDTHS.length; wl++) {
        ctx.lineWidth = WIDTHS[wl];
        for (let lv = 0; lv < ALEVELS; lv++) {
          const b = segs[(fam * WIDTHS.length + wl) * ALEVELS + lv];
          if (!b.length) continue;
          ctx.strokeStyle = `rgba(${pal[fam]}, ${(((lv + 0.5) / ALEVELS) * AMAX).toFixed(4)})`;
          ctx.beginPath();
          for (let p = 0; p < b.length; p += 4) {
            ctx.moveTo(b[p], b[p + 1]);
            ctx.lineTo(b[p + 2], b[p + 3]);
          }
          ctx.stroke();
        }
      }
    }

    // signals: a bright head with a fading tail along the link
    const head = this.sprite(pal[2]);
    const halo = this.sprite(pal[1]);
    for (const sg of this.signals) {
      const to = nodes[sg.to];
      if (!to) continue;
      const x = sg.fx + (to.x - sg.fx) * sg.t;
      const y = sg.fy + (to.y - sg.fy) * sg.t;
      const tt = Math.max(0, sg.t - 0.26);
      const tx = sg.fx + (to.x - sg.fx) * tt;
      const ty = sg.fy + (to.y - sg.fy) * tt;
      const g = ctx.createLinearGradient(tx, ty, x, y);
      g.addColorStop(0, `rgba(${pal[1]}, 0)`);
      g.addColorStop(1, `rgba(${pal[2]}, ${(0.85 * fade * inkK).toFixed(3)})`);
      ctx.strokeStyle = g;
      ctx.lineWidth = 1.6 + 0.8 * to.z;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(x, y);
      ctx.stroke();
      const s = 14 + 8 * to.z;
      ctx.globalAlpha = 0.55 * fade * inkK;
      ctx.drawImage(halo, x - s, y - s, s * 2, s * 2);
      ctx.globalAlpha = 0.9 * fade * inkK;
      ctx.drawImage(head, x - s * 0.3, y - s * 0.3, s * 0.6, s * 0.6);
      ctx.globalAlpha = 1;
    }

    // nodes: a glow that swells when lit, and a twinkling core
    for (const n of nodes) {
      const tw = reduced ? 1 : 0.7 + 0.3 * Math.sin(t * n.tw + n.ph);
      const fam = n.z > 0.5 ? 1 : 0;
      const g = (6 + 9 * n.act) * (0.7 + 0.8 * n.z);
      ctx.globalAlpha = clamp((0.1 + 0.55 * n.act) * (0.4 + 0.6 * n.z) * tw * fade * inkK * boost, 0, 1);
      ctx.drawImage(this.sprite(pal[fam]), n.x - g, n.y - g, g * 2, g * 2);
      const r = (0.8 + 1.9 * n.z) * (1 + 0.9 * n.act);
      ctx.globalAlpha = clamp((0.32 + 0.5 * n.z + 0.4 * n.act) * tw * fade * inkK * boost, 0, 1);
      ctx.drawImage(n.act > 0.35 ? head : this.sprite(pal[fam]), n.x - r * 2, n.y - r * 2, r * 4, r * 4);
    }
    ctx.globalAlpha = 1;
    if (on > 0.02) {
      const s = 18;
      ctx.globalAlpha = 0.8 * on * fade * inkK;
      ctx.drawImage(halo, mx - s, my - s, s * 2, s * 2);
      ctx.drawImage(head, mx - 4, my - 4, 8, 8);
      ctx.globalAlpha = 1;
    }
    ctx.globalCompositeOperation = "source-over";
  }

  private allNeighbours(i: number) {
    const out: number[] = [];
    const N = this.nodes.length;
    const row = i * N;
    for (let j = 0; j < N; j++) if (j !== i && this.link[row + j] > 0.05) out.push(j);
    return out;
  }

  /** send a signal along the link from -> to at `speed` px/s */
  private fire(from: number, to: number, hops: number, speed: number) {
    const a = this.nodes[from];
    const b = this.nodes[to];
    if (!a || !b) return;
    this.signals.push({ from, to, fx: a.x, fy: a.y, t: 0, len: Math.hypot(b.x - a.x, b.y - a.y), hops, speed });
  }
}
