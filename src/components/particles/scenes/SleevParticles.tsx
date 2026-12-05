"use client";

/**
 * Sleev: a calm, healing shimmer over the microsite. Soft orbs of light rise
 * slowly while small star glints twinkle, each at its own unhurried pace,
 * flaring briefly into a four-point star. Where the cursor passes, the glints
 * along its path light up together and fade back one by one; a click sends a
 * ring of light outwards that sets them alight. No figures, scans or pushes:
 * the microsite carries the story. On its dark sections the light is warm
 * white, butter and coral; on the cream ones it turns honey gold, drawn as
 * colour (not multiplied into the page, which read as dust).
 */

import { useEffect, type RefObject } from "react";
import { useParticleApi } from "../ParticleProvider";
import type { Palette } from "../stage";

interface Props {
  frameRef: RefObject<HTMLIFrameElement | null>;
}

const SHIMMER: Palette = {
  // warm white, butter and a soft coral: the microsite's accents, lifted to light
  light: [
    [1, 0.96, 0.88],
    [1, 0.87, 0.56],
    [1, 0.72, 0.64],
  ],
  // honey gold and a peach glow on the cream sections
  ink: [
    [0.93, 0.7, 0.3],
    [0.97, 0.68, 0.48],
  ],
  glow: [1, 0.93, 0.72],
};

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
    let lumAt = -1;
    let ink = true;

    return api.register({
      key: "sleev",
      layer: "front",
      ink: true,
      inkBlend: "normal",
      palette: SHIMMER,
      hue: 0.1,
      // a sparse field: about half twinkling glints, half soft orbs of light
      sparkle: 1,
      population: 0.036,
      size: 3.6,
      softness: 1,
      clump: 0.1,
      streak: 0,
      freeAlpha: 0.55,
      shapeAlpha: 0.5,
      // slow, wide eddies and a gentle rise
      flow: [0.0011, 0.03, 30],
      drift: [0, -12],
      // the pointer barely stirs the light; its path sets the glints alight
      mouseMode: 0,
      mouseRadius: 170,
      mouseStrength: 0.3,
      warmth: 1,
      lens: 140,
      memory: 2.2,
      road: 0.8,
      wander: false,
      clickFlash: false,
      clickStrength: 0.08,
      inkFade: 0.7,
      frame: () => frameRef.current,
      scenes: [],
      onFrame: (f) => {
        // Honey-gold glints on the cream sections, warm light on the dark ones.
        const d = doc();
        if (d && f.t - lumAt > 0.25) {
          lumAt = f.t;
          const lum = centreLuminance(d);
          if (lum !== null) ink = ink ? lum > 0.4 : lum > 0.55;
        }
        f.ink(ink);
      },
    });
  }, [api, frameRef]);

  return null;
}
