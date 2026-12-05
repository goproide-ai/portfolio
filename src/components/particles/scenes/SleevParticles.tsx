"use client";

/**
 * Sleev: a calm, warm field over the microsite. Sparse, soft motes drift
 * slowly upward like dust in afternoon light; where the cursor passes they
 * warm up and glow for a moment, and the pointer only stirs them gently.
 * No figures, scans or flashes: the microsite carries the story, the
 * particles only add warmth. They wear the microsite's own warm beige and
 * stay translucent: on its cream sections a slightly deeper beige shades
 * the page tone on tone (honey or sepia specks read as fine dust there),
 * on its near-black ones they are a faint cream light. They fade slowly
 * between the two as the sections change.
 */

import { useEffect, type RefObject } from "react";
import { useParticleApi } from "../ParticleProvider";
import type { Palette } from "../stage";

interface Props {
  frameRef: RefObject<HTMLIFrameElement | null>;
}

/**
 * The microsite's warm beige (cream #efece4, beige surfaces #e2ddce and
 * #d8d2c4, accent #c9c0a9); freeAlpha keeps the motes translucent.
 */
const BEIGE: Palette = {
  // warm beige, cream and sand as light (screened onto the dark sections)
  light: [
    [0.92, 0.86, 0.75],
    [0.96, 0.93, 0.85],
    [0.87, 0.8, 0.68],
  ],
  // sand beige, multiplied into the cream: at this alpha a mote only shades
  // the page a little deeper in its own hue (tone on tone, never brown)
  ink: [
    [0.77, 0.72, 0.6],
    [0.7, 0.64, 0.51],
  ],
  // along the cursor trail the motes warm up to a soft cream
  glow: [0.96, 0.91, 0.8],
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
      palette: BEIGE,
      // multiplied, the beige only deepens the cream and leaves the dark type
      // alone (drawn as colour it would haze the type with light specks)
      inkBlend: "multiply",
      hue: 0.1,
      // few, large, soft motes spread evenly: floating dust, not a swarm
      // gathered into banks (tiny crisp dots read as specks on the cream)
      population: 0.13,
      size: 4.2,
      softness: 1,
      clump: 0.12,
      streak: 0.004,
      // translucent: present at a glance, never over the microsite
      freeAlpha: 0.22,
      shapeAlpha: 0.5,
      // slow, wide eddies and a gentle rise
      flow: [0.0011, 0.03, 38],
      drift: [0, -16],
      // the pointer stirs the motes a little and warms them where it passes:
      // a soft lens and its fading memory (no road, which would warm a broad
      // flat band behind a moving pointer)
      mouseMode: 0,
      mouseRadius: 170,
      mouseStrength: 0.5,
      warmth: 0.85,
      lens: 210,
      memory: 2.4,
      road: 0,
      wander: false,
      clickFlash: false,
      clickStrength: 0.25,
      inkFade: 0.7,
      frame: () => frameRef.current,
      scenes: [],
      onFrame: (f) => {
        // Beige ink on the cream sections, cream light on the dark ones.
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
