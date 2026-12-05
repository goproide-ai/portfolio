"use client";

/**
 * Sleev: a calm, warm field over the microsite. Sparse motes of light drift
 * slowly upward like dust in afternoon sun; where the cursor passes they
 * warm up and glow for a moment, and the pointer only stirs them gently.
 * No figures, scans or flashes: the microsite carries the story, the
 * particles only add warmth. Its sections alternate cream and near-black,
 * so the motes switch between warm sepia ink and amber light, fading
 * slowly between the two.
 */

import { useEffect, type RefObject } from "react";
import { useParticleApi } from "../ParticleProvider";
import type { Palette } from "../stage";

interface Props {
  frameRef: RefObject<HTMLIFrameElement | null>;
}

const WARM: Palette = {
  // amber, candle cream and a soft terracotta (light on the dark sections)
  light: [
    [0.97, 0.73, 0.45],
    [0.99, 0.87, 0.68],
    [0.93, 0.56, 0.4],
  ],
  // honey and caramel (ink on the cream sections: multiplied over cream
  // they read as sunlit dust, not as specks)
  ink: [
    [0.8, 0.58, 0.34],
    [0.7, 0.45, 0.26],
  ],
  glow: [1, 0.8, 0.55],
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
      palette: WARM,
      hue: 0.1,
      // few, large, soft motes spread evenly: floating dust, not a swarm
      // gathered into banks (tiny crisp dots read as specks on the cream)
      population: 0.13,
      size: 4.2,
      softness: 1,
      clump: 0.12,
      streak: 0.004,
      freeAlpha: 0.28,
      shapeAlpha: 0.5,
      // slow, wide eddies and a gentle rise
      flow: [0.0011, 0.03, 38],
      drift: [0, -16],
      // the pointer stirs the motes a little and warms them where it passes
      mouseMode: 0,
      mouseRadius: 170,
      mouseStrength: 0.5,
      warmth: 0.85,
      lens: 210,
      memory: 2.4,
      wander: false,
      clickFlash: false,
      clickStrength: 0.25,
      inkFade: 0.7,
      frame: () => frameRef.current,
      scenes: [],
      onFrame: (f) => {
        // Warm sepia ink on the cream sections, amber light on the dark ones.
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
