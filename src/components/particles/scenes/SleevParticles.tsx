"use client";

/**
 * Sleev: particles flow along a jointed arm. The arm reaches for the cursor
 * (two-bone IK) and the scene follows the story of the microsite as it
 * scrolls: the product photo traced in the lens, wearing (sleeve bands),
 * assisting (support struts, the arm lifts) and moving (swing arcs), then
 * the award trophy. The microsite alternates light and dark sections, so the
 * particles switch between dark ink and light to match the background.
 */

import { useEffect, type RefObject } from "react";
import { useParticleApi } from "../ParticleProvider";
import { aspectBox, stageBox } from "../layout";
import { domImagesMask, drawMask, maskPart, rigPart, trophyMask, type Part } from "../shapes";

interface Props {
  frameRef: RefObject<HTMLIFrameElement | null>;
}

const SECTIONS: Array<[string, number]> = [
  [".hero", 0],
  ["#manifesto", 1],
  ["#feat", 1],
  [".tech", 2],
  ["#daily", 2],
  [".capabilities", 3],
  ["#process", 3],
  ["#award", 4],
  [".cta-section", 1],
];

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

/** Luminance and alpha of a computed rgb()/rgba() colour. */
function rgbaOf(css: string): { lum: number; a: number } | null {
  const m = css.match(/[\d.]+/g);
  if (!m || m.length < 3) return null;
  const [r, g, b] = m.slice(0, 3).map(Number);
  return { lum: (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255, a: m.length >= 4 ? parseFloat(m[3]) : 1 };
}

/**
 * Average luminance of the opaque stops of a CSS gradient background (the
 * microsite's hero is a light radial gradient over the dark page). Mostly
 * transparent gradients are overlays and say nothing about the background.
 */
function gradientLuminance(image: string): number | null {
  if (!image.includes("gradient(")) return null;
  const stops = image.match(/rgba?\([^)]*\)/g);
  if (!stops) return null;
  let sum = 0;
  let n = 0;
  for (const s of stops) {
    const c = rgbaOf(s);
    if (c && c.a > 0.5) {
      sum += c.lum;
      n++;
    }
  }
  return n > 0 && n * 2 >= stops.length ? sum / n : null;
}

/** Relative luminance (0..1) of the first opaque background at the centre of the frame. */
function centreLuminance(doc: Document): number | null {
  const win = doc.defaultView;
  if (!win) return null;
  let el: Element | null = doc.elementFromPoint(win.innerWidth / 2, win.innerHeight / 2);
  while (el) {
    const cs = win.getComputedStyle(el);
    // A background image paints over the background colour.
    const g = gradientLuminance(cs.backgroundImage);
    if (g !== null) return g;
    const c = rgbaOf(cs.backgroundColor);
    if (c && c.a > 0.5) return c.lum;
    el = el.parentElement;
  }
  return null;
}

export default function SleevParticles({ frameRef }: Props) {
  const api = useParticleApi();

  useEffect(() => {
    if (!api) return;
    const doc = () => {
      try {
        return frameRef.current?.contentDocument ?? null;
      } catch {
        return null;
      }
    };
    // Arm geometry in viewport px, recomputed on build.
    let geo = { sx: 0, sy: 0, l1: 100, l2: 90, l3: 30 };
    const setGeo = (w: number, h: number, mobile: boolean) => {
      const narrow = mobile || w < 900;
      const l1 = narrow ? Math.min(h * 0.2, w * 0.3) : Math.min(h * 0.24, w * 0.15);
      geo = { sx: narrow ? w * 0.5 : w * 0.76, sy: narrow ? h * 0.2 : h * 0.24, l1, l2: l1 * 0.92, l3: l1 * 0.32 };
    };
    const upper = (t: number) => geo.l1 * lerp(0.15, 0.105, t);
    const fore = (t: number) => geo.l1 * lerp(0.1, 0.075, t);
    const hand = (t: number) => geo.l1 * (0.075 - 0.03 * t * t);

    const arm = (bands: boolean): Part[] => [
      rigPart(0, 0.2, upper, bands ? [[0.18, 0.42, 5], [0.52, 0.78, 5]] : []),
      rigPart(1, 0.17, fore, bands ? [[0.12, 0.42, 4]] : []),
      rigPart(2, 0.05, hand),
    ];
    const struts = (): Part[] => [
      rigPart(0, 0.07, (t) => upper(t) + 16, [], 1),
      rigPart(1, 0.05, (t) => fore(t) + 12, [], 1),
    ];
    let elbowPhase = 0;
    let tx = 0;
    let ty = 0;
    let started = false;
    let lumAt = -1;
    let ink = true;

    return api.register({
      key: "sleev",
      layer: "front",
      ink: true,
      hue: 0.25,
      mouseMode: 0,
      mouseRadius: 120,
      flow: [0.0016, 0.06, 120],
      size: 1.25,
      streak: 0.02,
      freeAlpha: 0.16,
      shapeAlpha: 0.55,
      lens: 200,
      memory: 1.1,
      wander: true,
      clickFlash: false,
      frame: () => frameRef.current,
      scenes: [
        {
          id: "photo",
          reveal: 0,
          lens: 1,
          sigma: 0,
          sharpen: 0,
          parts: async ({ w, h, mobile }) => {
            setGeo(w, h, mobile);
            const d = doc();
            const hero = d?.querySelector(".hero-image");
            if (!hero) return [];
            const m = await domImagesMask(hero, "viewport", { edge: 1, fill: 0.15, floor: 0.2, gamma: 0.6, invert: true }, 0.5);
            if (!m) return [];
            // The hero sits at the top of the iframe document: shift into
            // page coordinates of the iframe (its scroll drives uScroll).
            const off = frameRef.current?.getBoundingClientRect();
            m.ox += (off?.left ?? 0);
            m.oy += (off?.top ?? 0) + (d?.defaultView?.scrollY ?? 0);
            return [maskPart(m, 2, 1, 0.7)];
          },
        },
        { id: "wear", reveal: 0.85, lens: 1, sigma: 0, sharpen: 0, parts: () => arm(true) },
        { id: "assist", reveal: 0.85, lens: 1, sigma: 0, sharpen: 0, parts: () => [...arm(true), ...struts()] },
        {
          id: "move",
          reveal: 0.85,
          lens: 1,
          sigma: 0,
          sharpen: 0,
          parts: ({ w, h }) => {
            const R = geo.l1 + geo.l2 * 0.92;
            const swing = drawMask({ x: 0, y: 0, w, h }, (ctx) => {
              ctx.strokeStyle = "rgb(200, 120, 0)";
              ctx.lineWidth = 2;
              ctx.setLineDash([3, 9]);
              for (const k of [0.72, 0.86, 1]) {
                ctx.beginPath();
                ctx.arc(geo.sx, geo.sy, R * k, 0.25 * Math.PI, 0.95 * Math.PI);
                ctx.stroke();
              }
            }, 0.5);
            return [...arm(true), maskPart(swing, 1, 4, 0.12)];
          },
        },
        {
          id: "award",
          reveal: 0.6,
          lens: 1,
          sigma: 0,
          sharpen: 0,
          parts: ({ w, h, mobile }) => [maskPart(trophyMask(aspectBox(stageBox(w, h, mobile, { left: 0.58, top: 0.14, bottom: 0.1 }), 1)), 1, 1, 0.5)],
        },
      ],
      onFrame: (f) => {
        if (!geo.l1 || geo.sx === 0) setGeo(f.w, f.h, f.mobile);
        const d = doc();
        // Which part of the story is in view?
        let scene = 0;
        if (d) {
          for (const [sel, s] of SECTIONS) {
            const el = d.querySelector(sel);
            const r = el?.getBoundingClientRect();
            if (r && r.top <= f.h * 0.5) scene = s;
          }
        }
        f.setScene(scene);

        // Dark ink on the light sections, light on the dark ones.
        if (d && f.t - lumAt > 0.25) {
          lumAt = f.t;
          const lum = centreLuminance(d);
          if (lum !== null) ink = ink ? lum > 0.4 : lum > 0.55;
        }
        f.ink(ink);

        // Arm target: the cursor while it is around, otherwise a calm idle
        // reach; "assist" lifts slowly, "move" swings. With reduced motion
        // the arm holds one still pose per scene (phase 0) and ignores the
        // cursor.
        const m = f.mouse;
        const { sx, sy, l1, l2, l3 } = geo;
        if (!f.reduced) elbowPhase += f.dt;
        else elbowPhase = 0;
        let gx: number;
        let gy: number;
        if (scene === 3) {
          const a = lerp(0.3, 0.9, 0.5 + 0.5 * Math.sin(elbowPhase * 1.6)) * Math.PI;
          gx = sx + Math.cos(a) * (l1 + l2) * 0.9;
          gy = sy + Math.sin(a) * (l1 + l2) * 0.9;
        } else if (m.present && m.idle < 4 && !f.reduced) {
          gx = m.x;
          gy = m.y;
        } else if (scene === 2) {
          const lift = 0.5 + 0.5 * Math.sin(elbowPhase * 0.8);
          gx = sx - (l1 + l2) * lerp(0.35, 0.7, lift);
          gy = sy + (l1 + l2) * lerp(0.75, 0.05, lift);
        } else {
          gx = sx - (l1 + l2) * 0.38 + Math.sin(elbowPhase * 0.7) * 18;
          gy = sy + (l1 + l2) * 0.72 + Math.cos(elbowPhase * 0.5) * 12;
        }
        if (!started || f.reduced) {
          started = true;
          tx = gx;
          ty = gy;
        }
        const k = 1 - Math.exp(-f.dt * 6);
        tx += (gx - tx) * k;
        ty += (gy - ty) * k;
        // Two-bone IK, elbow bending outward/down.
        let dx = tx - sx;
        let dy = ty - sy;
        let dist = Math.hypot(dx, dy) || 1;
        const reach = l1 + l2 - 1;
        if (dist > reach) {
          dx *= reach / dist;
          dy *= reach / dist;
          dist = reach;
        }
        dist = Math.max(dist, Math.abs(l1 - l2) + 1);
        const base = Math.atan2(dy, dx);
        const cosA = Math.min(1, Math.max(-1, (l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist)));
        const A = Math.acos(cosA);
        const ea = base + A;
        const ex = sx + Math.cos(ea) * l1;
        const ey = sy + Math.sin(ea) * l1;
        const wx = sx + Math.cos(base) * dist;
        const wy = sy + Math.sin(base) * dist;
        const fa = Math.atan2(wy - ey, wx - ex) - 0.18;
        const hx = wx + Math.cos(fa) * l3;
        const hy = wy + Math.sin(fa) * l3;
        const j = f.joints;
        j[0] = sx;
        j[1] = sy;
        j[2] = ex;
        j[3] = ey;
        j[4] = wx;
        j[5] = wy;
        j[6] = hx;
        j[7] = hy;
        j[8] = hx + 0.01;
        j[9] = hy + 0.01;
      },
    });
  }, [api, frameRef]);

  return null;
}
