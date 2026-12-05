"use client";

/**
 * Activities (AI design): the cursor is a neuron. Nearby nodes link up and
 * signals hop along the links. The background works like a diffusion model:
 * each section starts as pure noise and denoises into its image as it
 * scrolls in (AI DESIGN, a network, a lecture poster, DESIGN BEYOND AI).
 * A small readout shows the denoising step.
 */

import { useEffect, useRef } from "react";
import { useParticleApi } from "../ParticleProvider";
import { activeAnchor, aspectBox, atPageEnd, enterProgress, stageBox, textRect } from "../layout";
import { imageMask, loadImage, maskPart, networkMasks, optimizedSrc, textMask, MONO } from "../shapes";

const ANCHORS = ["hero", "network", "poster", "beyond"];
const SIGMA = [230, 170, 150, 170];
const STEPS = 50;

export default function ActivitiesParticles() {
  const api = useParticleApi();
  const hudRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!api) return;
    const anchors = () => ANCHORS.map((k) => document.querySelector(`[data-pscene="${k}"]`));
    let hudAt = 0;
    let shown = "";
    // The last section cannot scroll up to the reference line; at the end
    // of the page its denoising completes on its own.
    let endBoost = 0;

    return api.register({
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
            const b = aspectBox(stageBox(w, h, mobile, { left: 0.44, top: 0.14, bottom: 0.1 }), 1.25);
            const { nodes, edges } = networkMasks(b);
            return [maskPart(nodes, 1, 1, 0.26), ...edges.map((m, i) => maskPart(m, 1, 2 + i, 0.08))];
          },
        },
        {
          id: "poster",
          reveal: 0.6,
          lens: 1,
          sigma: SIGMA[2],
          sharpen: 1,
          parts: async ({ w, h, mobile }) => {
            const img = await loadImage(optimizedSrc("/pptx/lecture_kia.webp", 750));
            const b = aspectBox(stageBox(w, h, mobile, { left: 0.5, top: 0.08, bottom: 0.04 }), img.naturalWidth / img.naturalHeight);
            return [maskPart(imageMask(img, b, { fit: "contain", edge: 1, fill: 0.55, floor: 0.12, gamma: 0.6 }, 0.5), 1, 1, 0.66)];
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

        // Signals ripple through the network's layers.
        if (active === 1) {
          for (let g = 2; g <= 5; g++) f.glow(g, Math.max(0, Math.sin(f.t * 2.4 - g * 0.95)) * 0.45);
          f.glow(1, 0.12 + 0.12 * Math.sin(f.t * 3));
        } else {
          for (let g = 1; g <= 5; g++) f.glow(g, 0);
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
            hudRef.current.style.opacity = f.ready ? "1" : "0";
          }
        }
      },
    });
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
