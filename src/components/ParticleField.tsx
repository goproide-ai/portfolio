"use client";

/**
 * Site-wide ambient particle field for inner pages.
 *
 * One fixed, viewport-sized canvas (cheap regardless of page length) with:
 *  - a regular lattice (square or hex) that lenses away from the cursor,
 *  - streams of particles travelling along the lattice rows that bend
 *    around the cursor and speed up with scroll,
 *  - a click pulse that ripples through both.
 * Everything snaps back to its row or grid point, so the motion stays orderly.
 */

import { useEffect, useRef } from "react";

interface Props {
  pattern?: "grid" | "hex";
  /** 0 = all purple, 1 = all sky */
  hue?: number;
  /** stream particle count at 1440px width; scales with viewport */
  density?: number;
}

const A = [139, 92, 246];
const B = [56, 189, 248];
const BUCKETS = 8;

export default function ParticleField({ pattern = "grid", hue = 0.5, density = 520 }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let W = 0, H = 0;
    let s = 26;
    // lattice
    let ln = 0;
    let gx = new Float32Array(0), gy = new Float32Array(0);
    let ox = new Float32Array(0), oy = new Float32Array(0); // offset from home
    let ovx = new Float32Array(0), ovy = new Float32Array(0);
    // streams
    let sn = 0;
    let sx = new Float32Array(0), sy = new Float32Array(0), srow = new Float32Array(0);
    let svy = new Float32Array(0), sspd = new Float32Array(0), slen = new Float32Array(0);

    const mouse = { x: -1e4, y: -1e4, on: false };
    const waves: { x: number; y: number; t: number }[] = [];
    let lastScroll = window.scrollY;
    let scrollV = 0;
    let raf = 0;
    let visible = !document.hidden;

    const setup = () => {
      W = window.innerWidth;
      H = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      s = W < 640 ? 22 : 26;

      const pts: number[] = [];
      const rowH = pattern === "hex" ? s * 0.866 : s;
      const rows = Math.ceil(H / rowH) + 1;
      const cols = Math.ceil(W / s) + 1;
      for (let r = 0; r < rows; r++) {
        const shift = pattern === "hex" && r % 2 ? s / 2 : 0;
        for (let c = 0; c < cols; c++) pts.push(c * s + shift, r * rowH);
      }
      ln = pts.length / 2;
      gx = new Float32Array(ln); gy = new Float32Array(ln);
      for (let i = 0; i < ln; i++) { gx[i] = pts[i * 2]; gy[i] = pts[i * 2 + 1]; }
      ox = new Float32Array(ln); oy = new Float32Array(ln);
      ovx = new Float32Array(ln); ovy = new Float32Array(ln);

      sn = Math.round(density * Math.min(1.4, (W * H) / (1440 * 900)));
      if (reduce) sn = 0;
      sx = new Float32Array(sn); sy = new Float32Array(sn); srow = new Float32Array(sn);
      svy = new Float32Array(sn); sspd = new Float32Array(sn); slen = new Float32Array(sn);
      for (let i = 0; i < sn; i++) {
        const r = Math.floor(Math.random() * rows);
        srow[i] = r * rowH;
        sx[i] = Math.random() * W;
        sy[i] = srow[i];
        // lanes alternate direction; speeds come in three tiers for rhythm
        const tier = [0.35, 0.7, 1.3][Math.floor(Math.random() * 3)];
        sspd[i] = (r % 2 ? -1 : 1) * tier * (0.85 + Math.random() * 0.3);
        slen[i] = 3 + tier * 7;
      }
    };

    const bx: number[][] = Array.from({ length: BUCKETS }, () => []);
    const by: number[][] = Array.from({ length: BUCKETS }, () => []);

    const frame = (now: number) => {
      raf = 0;
      if (!visible) return;
      const dark = !document.documentElement.classList.contains("theme-white");
      ctx.clearRect(0, 0, W, H);

      const y = window.scrollY;
      scrollV = scrollV * 0.85 + (y - lastScroll) * 0.15;
      lastScroll = y;
      for (let w = waves.length - 1; w >= 0; w--) if (now - waves[w].t > 1500) waves.splice(w, 1);

      const R = Math.min(200, Math.max(110, W * 0.11));
      const mx = mouse.x, my = mouse.y, on = mouse.on;
      let moving = Math.abs(scrollV) > 0.05 || waves.length > 0;

      // lattice
      for (let i = 0; i < ln; i++) {
        const x = gx[i] + ox[i], yy = gy[i] + oy[i];
        let fx = -ox[i] * 0.07, fy = -oy[i] * 0.07, glow = 0;
        if (on) {
          const dx = x - mx, dy = yy - my;
          const d2 = dx * dx + dy * dy;
          if (d2 < R * R) {
            const d = Math.sqrt(d2) || 1, f = 1 - d / R;
            fx += (dx / d) * f * f * 3; fy += (dy / d) * f * f * 3; glow = f;
          }
        }
        for (const w of waves) {
          const dx = x - w.x, dy = yy - w.y;
          const d = Math.sqrt(dx * dx + dy * dy) || 1, age = now - w.t;
          const band = Math.abs(d - age * 0.85);
          if (band < 36) {
            const f = (1 - band / 36) * (1 - age / 1500);
            fx += (dx / d) * f * 3.5; fy += (dy / d) * f * 3.5;
            if (f > glow) glow = f;
          }
        }
        ovx[i] = (ovx[i] + fx) * 0.78; ovy[i] = (ovy[i] + fy) * 0.78;
        ox[i] += ovx[i]; oy[i] += ovy[i];
        if (Math.abs(ovx[i]) + Math.abs(ovy[i]) > 0.02) moving = true;
        const b = Math.min(BUCKETS - 1, Math.floor(glow * BUCKETS));
        bx[b].push(gx[i] + ox[i]); by[b].push(gy[i] + oy[i]);
      }
      const base = dark ? 0.13 : 0.2;
      for (let b = 0; b < BUCKETS; b++) {
        if (!bx[b].length) continue;
        const m = b / (BUCKETS - 1);
        const c = mix(A, B, Math.min(1, hue + m * (1 - hue)));
        const sz = 1.3 + m * 0.9;
        ctx.beginPath();
        for (let i = 0; i < bx[b].length; i++) ctx.rect(bx[b][i] - sz / 2, by[b][i] - sz / 2, sz, sz);
        ctx.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},${(base + m * 0.6).toFixed(3)})`;
        ctx.fill();
        bx[b].length = 0; by[b].length = 0;
      }

      // streams
      if (sn) {
        const boost = 1 + Math.min(6, Math.abs(scrollV) * 0.25);
        ctx.lineCap = "round";
        for (let b = 0; b < BUCKETS; b++) { bx[b].length = 0; by[b].length = 0; }
        for (let i = 0; i < sn; i++) {
          const v = sspd[i] * boost;
          sx[i] += v;
          if (sx[i] > W + 20) sx[i] = -20;
          else if (sx[i] < -20) sx[i] = W + 20;
          // bend around the cursor, then settle back onto the lane
          let fy = (srow[i] - sy[i]) * 0.06, excite = 0;
          if (on) {
            const dx = sx[i] - mx, dy = sy[i] - my;
            const d2 = dx * dx + dy * dy;
            if (d2 < R * R * 1.3) {
              const d = Math.sqrt(d2) || 1, f = Math.max(0, 1 - d / (R * 1.14));
              fy += (dy >= 0 ? 1 : -1) * f * f * 6;
              excite = f;
            }
          }
          for (const w of waves) {
            const dx = sx[i] - w.x, dy = sy[i] - w.y;
            const d = Math.sqrt(dx * dx + dy * dy) || 1, age = now - w.t;
            const band = Math.abs(d - age * 0.85);
            if (band < 40) {
              const f = (1 - band / 40) * (1 - age / 1500);
              fy += (dy / d) * f * 8;
              if (f > excite) excite = f;
            }
          }
          svy[i] = (svy[i] + fy) * 0.8;
          sy[i] += svy[i];
          const k = Math.min(BUCKETS - 1, Math.floor((excite * 0.7 + Math.min(1, Math.abs(v) / 4) * 0.3) * BUCKETS));
          bx[k].push(i);
        }
        for (let b = 0; b < BUCKETS; b++) {
          const ids = bx[b];
          if (!ids.length) continue;
          const m = b / (BUCKETS - 1);
          const c = mix(A, B, Math.min(1, hue * 0.6 + m));
          ctx.beginPath();
          for (const i of ids) {
            const len = slen[i] * (1 + Math.min(4, Math.abs(scrollV) * 0.15));
            const dir = sspd[i] > 0 ? 1 : -1;
            ctx.moveTo(sx[i], sy[i]);
            ctx.lineTo(sx[i] - dir * len, sy[i] - svy[i] * 2);
          }
          ctx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},${((dark ? 0.16 : 0.22) + m * 0.6).toFixed(3)})`;
          ctx.lineWidth = 1 + m * 0.9;
          ctx.stroke();
          ids.length = 0;
        }
        moving = true;
      }

      if (moving || on) raf = requestAnimationFrame(frame);
    };

    const kick = () => { if (!raf && visible) raf = requestAnimationFrame(frame); };
    const onMove = (e: PointerEvent) => {
      mouse.x = e.clientX; mouse.y = e.clientY; mouse.on = !reduce && (e.pointerType !== "touch" || e.buttons > 0);
      kick();
    };
    const onLeave = () => { mouse.on = false; kick(); };
    const onDown = (e: PointerEvent) => {
      if (reduce) return;
      if ((e.target as HTMLElement | null)?.closest("a,button,input,textarea,select,iframe,[role=button]")) return;
      waves.push({ x: e.clientX, y: e.clientY, t: performance.now() });
      if (waves.length > 3) waves.shift();
      kick();
    };
    const onUp = (e: PointerEvent) => { if (e.pointerType === "touch") onLeave(); };
    let timer = 0;
    const onResize = () => { window.clearTimeout(timer); timer = window.setTimeout(() => { setup(); kick(); }, 150); };
    const onVis = () => { visible = !document.hidden; kick(); };
    const onScroll = () => kick();
    const mo = new MutationObserver(kick); // theme class flips
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

    setup();
    kick();
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true });
    window.addEventListener("pointerup", onUp, { passive: true });
    document.addEventListener("pointerleave", onLeave);
    window.addEventListener("blur", onLeave);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      mo.disconnect();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("blur", onLeave);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [pattern, hue, density]);

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className="particle-canvas pointer-events-none fixed inset-0 h-screen w-screen"
      style={{ zIndex: 0 }}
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
