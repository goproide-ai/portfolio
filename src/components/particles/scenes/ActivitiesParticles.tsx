"use client";

/**
 * Activities (AI design): the cursor is a neuron. Nearby nodes link up and
 * signals hop along the links. The background works like a diffusion model:
 * each section starts as pure noise and denoises into its image as it
 * scrolls in (AI DESIGN, a network, a lecture hall, DESIGN BEYOND AI).
 * A small readout shows the denoising step. The section shapes sit in the
 * empty column right of the list text; where there is none (phones,
 * medium widths) they stay faint behind the copy and only half-form under
 * the lens.
 */

import { useEffect, useRef } from "react";
import { useParticleApi } from "../ParticleProvider";
import { activeAnchor, aspectBox, atPageEnd, coveredShare, enterProgress, smoothstep, stageBox, textRect } from "../layout";
import { lectureMasks, maskPart, networkMasks, textMask, type Box, MONO } from "../shapes";

const ANCHORS = ["hero", "network", "poster", "beyond"];
const SIGMA = [230, 170, 150, 170];
const STEPS = 50;
/** reveal of the network / lecture shapes with and without a free column */
const REVEAL_FREE = 0.6;
const REVEAL_FAINT = 0.22;
/** how far the lens may form those shapes when they sit behind the copy */
const LENS_FAINT = 0.45;
const LECTURE_GROUPS = 7;

/**
 * Wide screens: the empty column right of a section's list text (viewport
 * x range), or null when the copy leaves too little room.
 */
function freeColumn(key: string, w: number): { x: number; w: number } | null {
  const sec = document.querySelector(`[data-pscene="${key}"]`);
  if (!sec) return null;
  let right = 0;
  sec.querySelectorAll(".space-y-px p, .space-y-px span").forEach((e) => (right = Math.max(right, textRect(e).right)));
  if (right <= 0) return null;
  const x = Math.max(w * 0.5, right + w * 0.03);
  const cw = w * 0.97 - x;
  return cw >= w * 0.24 ? { x, w: cw } : null;
}

export default function ActivitiesParticles() {
  const api = useParticleApi();
  const hudRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!api) return;
    const anchors = () => ANCHORS.map((k) => document.querySelector(`[data-pscene="${k}"]`));
    let hudAt = 0;
    let shown = "";
    let shownOp = "";
    // Which mid-page shapes found a free column (set on build).
    const free = [true, false, false, true];
    let lectureBox: Box | null = null;
    let lectureVis = 1;
    let hoverLecture = false;
    const over = (e: PointerEvent) => {
      hoverLecture = !!(e.target as Element | null)?.closest?.('[data-pscene="poster"] .group');
    };
    document.addEventListener("pointerover", over, { passive: true });
    // The last section cannot scroll up to the reference line; at the end
    // of the page its denoising completes on its own.
    let endBoost = 0;

    const unregister = api.register({
      key: "activities",
      layer: "back",
      hue: 0.6,
      mouseMode: 0,
      flow: [0.0017, 0.07, 190],
      size: 1.4,
      freeAlpha: 0.36,
      shapeAlpha: 0.62,
      lens: 200,
      memory: 1.1,
      wander: true,
      network: "neural",
      scenes: [
        {
          id: "ai-design",
          reveal: 0.62,
          lens: 1,
          sigma: SIGMA[0],
          sharpen: 1,
          parts: ({ w, h, mobile }) => {
            const hero = document.querySelector('[data-pscene="hero"]');
            const sy = window.scrollY;
            if (!(mobile || w < 900)) {
              // Wide screens: the free corner right of the intro copy and
              // above the first list rows (page coordinates, so it scrolls
              // away with them instead of sliding over the list).
              let right = 0;
              hero?.querySelectorAll("h1, p").forEach((e) => (right = Math.max(right, textRect(e).right)));
              const list = document.querySelector('[data-pscene="network"] .space-y-px');
              const x = Math.max(w * 0.44, right + w * 0.025);
              const y0 = Math.max(72, h * 0.1);
              const y1 = list ? list.getBoundingClientRect().top + sy - 12 : h * 0.62;
              const c = { x, y: y0, w: w * 0.97 - x, h: y1 - y0 };
              if (c.w >= w * 0.3 && c.h >= 220) {
                return [maskPart(textMask(["AI", "DESIGN"], c, { weight: 800, max: 300, lineHeight: 0.98 }), 2, 1, 0.6)];
              }
            } else if (hero) {
              // Phones: one line in the band between the header and the
              // page title; the copy below fills the width.
              const top = hero.getBoundingClientRect().top + sy;
              const c = { x: w * 0.05, y: 78, w: w * 0.9, h: top - 12 - 78 };
              if (c.h >= 40) return [maskPart(textMask(["AI DESIGN"], c, { weight: 800, max: 120, lineHeight: 1 }), 2, 1, 0.32)];
            }
            const b = stageBox(w, h, mobile, { left: 0.44, top: 0.16, bottom: 0.16 });
            return [maskPart(textMask(["AI", "DESIGN"], b, { weight: 800, max: 300, lineHeight: 0.98 }), 1, 1, 0.6)];
          },
        },
        {
          id: "network",
          reveal: 0.6,
          lens: 1,
          sigma: SIGMA[1],
          sharpen: 1,
          parts: ({ w, h, mobile }) => {
            const col = mobile || w < 900 ? null : freeColumn("network", w);
            free[1] = !!col;
            const b = aspectBox(col ? { x: col.x, y: h * 0.14, w: col.w, h: h * 0.76 } : stageBox(w, h, mobile, { left: 0.44, top: 0.14, bottom: 0.1 }), 1.25);
            const { nodes, edges } = networkMasks(b);
            // Behind the copy the nodes are sparser, so they never pile up
            // into bright hubs beside the text.
            return [maskPart(nodes, 1, 1, col ? 0.26 : 0.1), ...edges.map((m, i) => maskPart(m, 1, 2 + i, col ? 0.08 : 0.05))];
          },
        },
        {
          // Lectures & Workshops: a talk seen from the back of the hall.
          id: "lectures",
          reveal: REVEAL_FREE,
          lens: 1,
          sigma: SIGMA[2],
          sharpen: 1,
          parts: ({ w, h, mobile }) => {
            const col = mobile || w < 900 ? null : freeColumn("poster", w);
            free[2] = !!col;
            const b = aspectBox(col ? { x: col.x, y: h * 0.12, w: col.w, h: h * 0.8 } : stageBox(w, h, mobile, { left: 0.5, top: 0.12, bottom: 0.08 }), 100 / 110);
            lectureBox = b;
            const { screen, slide, speaker, audience } = lectureMasks(b);
            // Behind the copy the hall is sparser, so the slide never turns
            // into bright letters over the text.
            const k = col ? 1 : 0.55;
            return [
              maskPart(screen, 1, 1, 0.15 * k),
              maskPart(slide, 1, 2, col ? 0.12 : 0.04),
              maskPart(speaker, 1, 3, 0.05 * k),
              ...audience.map((m, i) => maskPart(m, 1, 4 + i, 0.055 * k)),
            ];
          },
        },
        {
          id: "beyond",
          reveal: 0.62,
          lens: 1,
          sigma: SIGMA[3],
          sharpen: 1,
          parts: ({ w, h, mobile }) => {
            // Anchored to the closing section in page coordinates: it is the
            // last thing on the page and the photos above it are opaque.
            const el = document.querySelector('[data-pscene="beyond"]');
            const r = el?.getBoundingClientRect();
            const top = r ? r.top + window.scrollY : document.documentElement.scrollHeight - h * 0.5;
            const narrow = mobile || w < 900;
            const sh = Math.max(r?.height ?? 0, 240);
            // Wide screens: the empty column right of the quote and the
            // keywords, down to the end of the page, so nothing crosses the copy.
            const copy = el?.firstElementChild?.getBoundingClientRect();
            const colX = (copy ? copy.right : w * 0.6) + w * 0.03;
            const colW = w * 0.97 - colX;
            const docH = document.documentElement.scrollHeight;
            if (!narrow && colW >= w * 0.24) {
              const bottom = Math.min(docH - 24, top + h * 0.62);
              const c = { x: colX, y: top + 20, w: colW, h: Math.max(200, bottom - top - 20) };
              return [
                maskPart(textMask(["DESIGN", "BEYOND", "AI"], { x: c.x, y: c.y, w: c.w, h: c.h * 0.82 }, { weight: 800, max: 170, lineHeight: 0.96, align: "right" }), 2, 1, 0.52),
                maskPart(textMask(["— Kia Design AI Forum, 2026"], { x: c.x, y: c.y + c.h * 0.86, w: c.w, h: c.h * 0.1 }, { family: MONO, weight: 500, max: 22, align: "right" }), 2, 2, 0.05),
              ];
            }
            // Phones: the space under the keywords, at the end of the page.
            const below = copy ? copy.bottom + window.scrollY + 16 : top + sh;
            if (narrow && docH - 12 - below >= 90) {
              const c = { x: w * 0.05, y: below, w: w * 0.9, h: Math.min(h * 0.3, docH - 12 - below) };
              return [maskPart(textMask(["DESIGN", "BEYOND AI"], c, { weight: 800, max: 120, lineHeight: 0.98 }), 2, 1, 0.56)];
            }
            const b = narrow
              ? { x: w * 0.04, y: top - h * 0.04, w: w * 0.92, h: Math.min(h * 0.34, sh + h * 0.08) }
              : { x: w * 0.42, y: top - h * 0.06, w: w * 0.54, h: Math.min(h * 0.5, sh + h * 0.12) };
            return [
              maskPart(textMask(["DESIGN", "BEYOND AI"], { x: b.x, y: b.y, w: b.w, h: b.h * 0.8 }, { weight: 800, max: 200, lineHeight: 1 }), 2, 1, 0.52),
              maskPart(textMask(["— Kia Design AI Forum, 2026"], { x: b.x, y: b.y + b.h * 0.84, w: b.w, h: b.h * 0.12 }, { family: MONO, weight: 500, max: 24 }), 2, 2, 0.05),
            ];
          },
        },
      ],
      onFrame: (f) => {
        const els = anchors();
        // The hero is short: keep "AI DESIGN" until the visitor starts scrolling.
        const active = f.scrollY < f.h * 0.12 ? 0 : activeAnchor(els, f.h, 0.5);
        f.setScene(active);
        // Denoise: the hero on a timer at first load, later sections as
        // they scroll into place.
        let p: number;
        if (active === 0) p = f.reduced ? 1 : Math.min(1, f.t / 3.2);
        else p = enterProgress(els[active], f.h, 0.22);
        endBoost += ((atPageEnd() ? 1 : 0) - endBoost) * Math.min(1, f.dt * 1.2);
        if (active > 0) p = Math.max(p, f.reduced && endBoost > 0.01 ? 1 : endBoost);
        const sigma = SIGMA[active] * Math.pow(1 - p, 1.6);
        f.params(active, { sigma });
        // Shapes without a free column stay faint behind the copy, and the
        // lens (or the wandering lens on touch screens, or the steady reveal
        // of reduced motion) only half-forms them there.
        f.params(1, { reveal: free[1] ? REVEAL_FREE : REVEAL_FAINT, lens: free[1] ? 1 : LENS_FAINT });
        f.params(2, { reveal: free[2] ? REVEAL_FREE : REVEAL_FAINT, lens: free[2] ? 1 : LENS_FAINT });

        // The lecture photos further down are opaque: the hall fades where
        // they slide over it instead of peeking out around them.
        let visT = 1;
        if (active === 2 && lectureBox) {
          const rects = Array.from(document.querySelectorAll("[data-popaque]"), (e) => e.getBoundingClientRect());
          visT = 1 - smoothstep(0.1, 0.35, coveredShare(lectureBox, rects));
        }
        // (Eases back to 1 after the hall's section, so its particles do not
        // flare up while they morph into the next shape.)
        lectureVis = f.reduced ? visT : lectureVis + (visT - lectureVis) * Math.min(1, f.dt * 2.5);
        for (let g = 1; g <= LECTURE_GROUPS; g++) f.gate(g, lectureVis, lectureVis);

        // Signals ripple through the network's layers; in the lecture hall
        // the slide lights up while a lecture is pointed at and a wave of
        // attention runs through the rows. Reduced motion: steady light.
        const still = f.reduced;
        for (let g = 1; g <= LECTURE_GROUPS; g++) {
          let v = 0;
          if (active === 1 && g <= 5) {
            v = g === 1 ? (still ? 0.12 : 0.12 + 0.12 * Math.sin(f.t * 3)) : still ? 0.15 : Math.max(0, Math.sin(f.t * 2.4 - g * 0.95)) * 0.45;
          } else if (active === 2) {
            if (g === 2) v = hoverLecture ? 0.5 : 0.16;
            else if (g === 3) v = 0.1;
            else if (g >= 4) v = still ? 0.08 : Math.max(0, Math.sin(f.t * 2.2 - (g - 4) * 0.9)) * 0.32;
            v *= lectureVis;
          }
          f.glow(g, v);
        }

        if (f.t - hudAt > 0.08) {
          hudAt = f.t;
          const step = Math.round(STEPS * (1 - sigma / SIGMA[active]));
          const text = `${String(step).padStart(2, "0")}/${STEPS} · σ${(sigma / SIGMA[active]).toFixed(2)}`;
          if (text !== shown && hudRef.current) {
            shown = text;
            const out = hudRef.current.querySelector("[data-hud]");
            if (out) out.textContent = text;
            if (barRef.current) barRef.current.style.transform = `scaleX(${step / STEPS})`;
          }
          const op = f.ready ? "1" : "0";
          if (op !== shownOp && hudRef.current) {
            shownOp = op;
            hudRef.current.style.opacity = op;
          }
        }
      },
    });
    return () => {
      unregister();
      document.removeEventListener("pointerover", over);
    };
  }, [api]);

  return (
    <div
      ref={hudRef}
      aria-hidden="true"
      className="pointer-events-none fixed bottom-6 left-5 z-20 hidden w-[112px] font-mono text-[10px] leading-[1.5] tracking-[0.08em] transition-opacity duration-700 min-[1400px]:block"
      style={{ opacity: 0 }}
    >
      <p className="uppercase text-[#8a8a8a]">Diffusion</p>
      <p className="text-[#ededed]" data-hud>
        00/50 · σ 1.00
      </p>
      <span className="mt-1.5 block h-px w-full bg-[#2a2a2a]">
        <span ref={barRef} className="block h-px w-full origin-left bg-gradient-to-r from-[#8B5CF6] to-[#38BDF8]" style={{ transform: "scaleX(0)" }} />
      </span>
    </div>
  );
}
