"use client";

/**
 * Home hero particle system.
 *
 * Two layers share one canvas:
 *  - Glyph particles: sampled from the live <h1> (same font, same position),
 *    they sweep into the letterforms left-to-right, scatter from the cursor
 *    and spring back home. A click sends a shockwave through everything.
 *  - Lattice: a regular dot grid that lenses away from the cursor and lights
 *    up under a slow diagonal scan, so the background stays orderly.
 *
 * The DOM heading stays in place for layout, selection and screen readers;
 * it only turns transparent once the particles are ready to take over.
 */

import { useEffect, useRef } from "react";

interface Props {
  /** The heading whose glyphs the particles form. */
  targetRef: React.RefObject<HTMLElement | null>;
  theme: "black" | "white";
  onReady?: () => void;
}

const ACCENT_A = [139, 92, 246]; // #8B5CF6
const ACCENT_B = [56, 189, 248]; // #38BDF8
const BUCKETS = 10;

type Wave = { x: number; y: number; t: number };

export default function ParticleHero({ targetRef, theme, onReady }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const themeRef = useRef(theme);
  const onReadyRef = useRef(onReady);
  useEffect(() => {
    themeRef.current = theme;
    onReadyRef.current = onReady;
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    const target = targetRef.current;
    if (!canvas || !target) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let W = 0, H = 0, dpr = 1;
    // Glyph particles (struct of arrays)
    let n = 0;
    let hx = new Float32Array(0), hy = new Float32Array(0);
    let px = new Float32Array(0), py = new Float32Array(0);
    let vx = new Float32Array(0), vy = new Float32Array(0);
    let wake = new Float32Array(0); // ms after start when the particle heads home
    let heat = new Float32Array(0); // 0..1, drives the accent tint
    let size = 2;
    // Lattice
    let ln = 0;
    let lhx = new Float32Array(0), lhy = new Float32Array(0);
    let lx = new Float32Array(0), ly = new Float32Array(0);
    let lvx = new Float32Array(0), lvy = new Float32Array(0);
    let spacing = 24;

    const mouse = { x: -1e4, y: -1e4, active: false };
    const waves: Wave[] = [];
    let start = performance.now();
    let raf = 0;
    let visible = true;
    let readyFired = false;

    const sample = () => {
      const crect = canvas.getBoundingClientRect();
      W = crect.width;
      H = crect.height;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // ---- glyphs: draw each character exactly where the DOM puts it
      const cs = getComputedStyle(target);
      const fontSize = parseFloat(cs.fontSize);
      const off = document.createElement("canvas");
      off.width = Math.ceil(W);
      off.height = Math.ceil(H);
      const o = off.getContext("2d", { willReadFrequently: true });
      if (!o) return;
      o.fillStyle = "#fff";
      o.textBaseline = "middle";
      o.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent ?? "";
        for (let i = 0; i < text.length; i++) {
          if (text[i].trim() === "") continue;
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const r = range.getClientRects()[0];
          if (!r) continue;
          o.fillText(text[i], r.left - crect.left, r.top - crect.top + r.height / 2);
        }
      }

      const gap = Math.max(2, Math.round(fontSize / 32));
      size = Math.max(1.3, gap * 0.66);
      const data = o.getImageData(0, 0, off.width, off.height).data;
      const xs: number[] = [], ys: number[] = [];
      for (let y = 0; y < off.height; y += gap) {
        for (let x = 0; x < off.width; x += gap) {
          if (data[(y * off.width + x) * 4 + 3] > 128) { xs.push(x); ys.push(y); }
        }
      }
      n = xs.length;
      hx = Float32Array.from(xs);
      hy = Float32Array.from(ys);
      px = new Float32Array(n); py = new Float32Array(n);
      vx = new Float32Array(n); vy = new Float32Array(n);
      wake = new Float32Array(n); heat = new Float32Array(n);
      let minX = Infinity, maxX = -Infinity;
      for (let i = 0; i < n; i++) { if (hx[i] < minX) minX = hx[i]; if (hx[i] > maxX) maxX = hx[i]; }
      const span = Math.max(1, maxX - minX);
      const cx = W / 2, cy = H / 2;
      for (let i = 0; i < n; i++) {
        if (reduce) { px[i] = hx[i]; py[i] = hy[i]; continue; }
        // Start on a wide ellipse, ordered by angle so the sweep reads as a flow
        const a = Math.random() * Math.PI * 2;
        const rr = Math.max(W, H) * (0.55 + Math.random() * 0.25);
        px[i] = cx + Math.cos(a) * rr;
        py[i] = cy + Math.sin(a) * rr * 0.6;
        wake[i] = 150 + ((hx[i] - minX) / span) * 1100 + Math.random() * 180;
        heat[i] = 1;
      }

      // ---- lattice
      spacing = W < 640 ? 20 : 24;
      const cols = Math.ceil(W / spacing) + 1;
      const rows = Math.ceil(H / spacing) + 1;
      ln = cols * rows;
      lhx = new Float32Array(ln); lhy = new Float32Array(ln);
      lx = new Float32Array(ln); ly = new Float32Array(ln);
      lvx = new Float32Array(ln); lvy = new Float32Array(ln);
      const ox = (W - (cols - 1) * spacing) / 2;
      const oy = (H - (rows - 1) * spacing) / 2;
      let k = 0;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++, k++) {
          lhx[k] = lx[k] = ox + c * spacing;
          lhy[k] = ly[k] = oy + r * spacing;
        }
      }
      start = performance.now();
    };

    const bucketsX: number[][] = Array.from({ length: BUCKETS }, () => []);
    const bucketsY: number[][] = Array.from({ length: BUCKETS }, () => []);
    const bucketsA: number[][] = Array.from({ length: BUCKETS }, () => []);

    const frame = (now: number) => {
      raf = 0;
      if (!visible) return;
      const t = now - start;
      const dark = themeRef.current === "black";
      const base = dark ? [237, 237, 237] : [17, 17, 17];
      ctx.clearRect(0, 0, W, H);

      // expire waves
      for (let w = waves.length - 1; w >= 0; w--) if (now - waves[w].t > 1600) waves.splice(w, 1);

      const mx = mouse.x, my = mouse.y, hasMouse = mouse.active;
      const R = Math.min(220, Math.max(120, W * 0.12));
      const R2 = R * R;

      // ---------- lattice
      const scan = ((t * 0.00012) % 1.6) - 0.3; // diagonal band position 0..1
      const diag = W + H;
      for (let i = 0; i < ln; i++) {
        let fx = (lhx[i] - lx[i]) * 0.06;
        let fy = (lhy[i] - ly[i]) * 0.06;
        let glow = 0;
        if (hasMouse) {
          const dx = lx[i] - mx, dy = ly[i] - my;
          const d2 = dx * dx + dy * dy;
          if (d2 < R2 * 1.6) {
            const d = Math.sqrt(d2) || 1;
            const f = 1 - d / (R * 1.265);
            if (f > 0) { fx += (dx / d) * f * f * 3.2; fy += (dy / d) * f * f * 3.2; glow = f; }
          }
        }
        for (const w of waves) {
          const dx = lx[i] - w.x, dy = ly[i] - w.y;
          const d = Math.sqrt(dx * dx + dy * dy) || 1;
          const age = now - w.t;
          const band = Math.abs(d - age * 0.9);
          if (band < 40) {
            const f = (1 - band / 40) * (1 - age / 1600);
            fx += (dx / d) * f * 4; fy += (dy / d) * f * 4;
            if (f > glow) glow = f;
          }
        }
        lvx[i] = (lvx[i] + fx) * 0.78;
        lvy[i] = (lvy[i] + fy) * 0.78;
        lx[i] += lvx[i];
        ly[i] += lvy[i];
        const s = (lhx[i] + lhy[i]) / diag;
        const sb = Math.max(0, 1 - Math.abs(s - scan) / 0.08);
        const a = (dark ? 0.16 : 0.18) + sb * 0.3 + glow * 0.6;
        const b = Math.min(BUCKETS - 1, Math.floor(glow * BUCKETS));
        bucketsX[b].push(lx[i]); bucketsY[b].push(ly[i]); bucketsA[b].push(a);
      }
      const lsz = W < 640 ? 1.2 : 1.4;
      for (let b = 0; b < BUCKETS; b++) {
        const xs = bucketsX[b]; if (!xs.length) continue;
        const ys = bucketsY[b], as = bucketsA[b];
        const m = b / (BUCKETS - 1);
        const c = mix(ACCENT_A, ACCENT_B, m);
        // alpha varies per dot; split into two alpha tiers to keep batching cheap
        for (let tier = 0; tier < 2; tier++) {
          ctx.beginPath();
          let any = false, aSum = 0, cnt = 0;
          for (let i = 0; i < xs.length; i++) {
            const hi = as[i] > 0.2 ? 1 : 0;
            if (hi !== tier) continue;
            ctx.rect(xs[i] - lsz / 2, ys[i] - lsz / 2, lsz, lsz);
            aSum += as[i]; cnt++; any = true;
          }
          if (any) {
            ctx.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},${Math.min(0.9, aSum / cnt).toFixed(3)})`;
            ctx.fill();
          }
        }
        xs.length = 0; ys.length = 0; as.length = 0;
      }

      // ---------- glyphs
      let settled = 0;
      for (let i = 0; i < n; i++) {
        let fx = 0, fy = 0;
        if (t >= wake[i]) {
          fx = (hx[i] - px[i]) * 0.055;
          fy = (hy[i] - py[i]) * 0.055;
        } else {
          // waiting: slow orbit around the centre so the field is never static
          const dx = px[i] - W / 2, dy = py[i] - H / 2;
          fx = -dy * 0.0009; fy = dx * 0.0009;
        }
        let excite = 0;
        if (hasMouse) {
          const dx = px[i] - mx, dy = py[i] - my;
          const d2 = dx * dx + dy * dy;
          if (d2 < R2) {
            const d = Math.sqrt(d2) || 1;
            const f = 1 - d / R;
            const push = f * f * 9;
            // radial push plus a small tangential swirl: scatter reads as a vortex, not noise
            fx += (dx / d) * push - (dy / d) * push * 0.35;
            fy += (dy / d) * push + (dx / d) * push * 0.35;
            excite = f;
          }
        }
        for (const w of waves) {
          const dx = px[i] - w.x, dy = py[i] - w.y;
          const d = Math.sqrt(dx * dx + dy * dy) || 1;
          const age = now - w.t;
          const band = Math.abs(d - age * 0.9);
          if (band < 46) {
            const f = (1 - band / 46) * (1 - age / 1600);
            fx += (dx / d) * f * 11; fy += (dy / d) * f * 11;
            if (f > excite) excite = f;
          }
        }
        vx[i] = (vx[i] + fx) * 0.82;
        vy[i] = (vy[i] + fy) * 0.82;
        px[i] += vx[i];
        py[i] += vy[i];
        const speed = Math.min(1, Math.hypot(vx[i], vy[i]) / 8);
        const target = Math.max(excite, speed);
        heat[i] += (target - heat[i]) * (target > heat[i] ? 0.35 : 0.05);
        if (Math.abs(px[i] - hx[i]) < 0.6 && Math.abs(py[i] - hy[i]) < 0.6) settled++;

        // idle shimmer: a soft travelling wave of brightness across the letters
        const shimmer = 0.5 + 0.5 * Math.sin(hx[i] * 0.018 - t * 0.0016);
        const b = Math.min(BUCKETS - 1, Math.floor(heat[i] * BUCKETS));
        bucketsX[b].push(px[i]); bucketsY[b].push(py[i]); bucketsA[b].push(shimmer);
      }
      for (let b = 0; b < BUCKETS; b++) {
        const xs = bucketsX[b]; if (!xs.length) continue;
        const ys = bucketsY[b], sh = bucketsA[b];
        const m = b / (BUCKETS - 1);
        // heat 0 = base ink; heat rises through purple to sky
        const c = m < 0.5 ? mix(base, ACCENT_A, m * 2) : mix(ACCENT_A, ACCENT_B, (m - 0.5) * 2);
        for (let tier = 0; tier < 2; tier++) {
          ctx.beginPath();
          let any = false;
          for (let i = 0; i < xs.length; i++) {
            if ((sh[i] > 0.82 ? 1 : 0) !== tier) continue;
            const s = size * (1 + m * 0.35);
            ctx.rect(xs[i] - s / 2, ys[i] - s / 2, s, s);
            any = true;
          }
          if (any) {
            const a = tier ? 1 : dark ? 0.86 : 0.9;
            ctx.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},${a})`;
            ctx.fill();
          }
        }
        xs.length = 0; ys.length = 0; sh.length = 0;
      }

      if (!readyFired && n > 0) {
        readyFired = true;
        onReadyRef.current?.();
      }

      // Keep animating while anything moves; idle shimmer needs frames too unless reduced
      if (!reduce || hasMouse || waves.length || settled < n) raf = requestAnimationFrame(frame);
    };

    const kick = () => { if (!raf && visible) raf = requestAnimationFrame(frame); };

    const toLocal = (cx: number, cy: number) => {
      const r = canvas.getBoundingClientRect();
      return { x: cx - r.left, y: cy - r.top, inside: cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom };
    };
    const onMove = (e: PointerEvent) => {
      const p = toLocal(e.clientX, e.clientY);
      mouse.x = p.x; mouse.y = p.y; mouse.active = p.inside && !reduce;
      kick();
    };
    const onLeave = () => { mouse.active = false; kick(); };
    const onDown = (e: PointerEvent) => {
      if (reduce) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest("a,button,input,textarea,select")) return;
      const p = toLocal(e.clientX, e.clientY);
      if (!p.inside) return;
      waves.push({ x: p.x, y: p.y, t: performance.now() });
      if (waves.length > 4) waves.shift();
      kick();
    };

    let resizeTimer = 0;
    const onResize = () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => { sample(); kick(); }, 150);
    };
    const onVis = () => { visible = !document.hidden; kick(); };

    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting && !document.hidden;
      kick();
    });
    io.observe(canvas);

    let cancelled = false;
    (document.fonts?.ready ?? Promise.resolve()).then(() => {
      if (cancelled) return;
      sample();
      kick();
    });

    canvas.addEventListener("themechange", kick);
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true });
    document.addEventListener("pointerleave", onLeave);
    window.addEventListener("blur", onLeave);
    window.addEventListener("resize", onResize);
    document.addEventListener("visibilitychange", onVis);

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      io.disconnect();
      window.clearTimeout(resizeTimer);
      canvas.removeEventListener("themechange", kick);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      document.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("blur", onLeave);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [targetRef]);

  // Re-render a frame when the theme flips (static frames under reduced motion)
  useEffect(() => {
    canvasRef.current?.dispatchEvent(new Event("themechange"));
  }, [theme]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="particle-hero absolute inset-0 h-full w-full touch-pan-y"
    />
  );
}

function mix(a: number[], b: number[], t: number) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}
