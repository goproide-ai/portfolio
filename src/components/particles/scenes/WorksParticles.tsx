"use client";

/**
 * Works: particles drift over the grid like dust in light. Hovering a card
 * pulls a share of them in to trace that product's silhouette (edges of the
 * actual photo) with a scan bar running across it. While scrolling, the
 * field leans toward the cards in view; on touch screens the card nearest
 * the centre assembles on its own.
 */

import { useEffect } from "react";
import { useParticleApi } from "../ParticleProvider";
import { domImagesMask, drawMask, maskPart, type Mask, type Part } from "../shapes";

const WEIGHTS = { edge: 1, fill: 0.22, floor: 0.12, gamma: 0.55 };

function photosLoaded(box: Element) {
  return Array.from(box.querySelectorAll("img")).every((im) => im.complete && im.naturalWidth > 0);
}

/** Stand-in while a card's photo is still lazy: a faint frame (page px). */
function frameMask(box: Element): Mask | null {
  const r = box.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return null;
  return drawMask({ x: r.left + window.scrollX, y: r.top + window.scrollY, w: r.width, h: r.height }, (ctx, w, h) => {
    ctx.strokeStyle = "rgb(150, 80, 0)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(4, 4, w - 8, h - 8);
  }, 0.5);
}

export default function WorksParticles() {
  const api = useParticleApi();

  useEffect(() => {
    if (!api) return;
    const cards = () => Array.from(document.querySelectorAll<HTMLElement>("[data-pwork]"));
    let hover = -1;
    const over = (e: PointerEvent) => {
      const el = (e.target as Element | null)?.closest?.("[data-pwork]");
      hover = el ? Number((el as HTMLElement).dataset.pwork) : -1;
    };
    const leave = () => {
      hover = -1;
    };
    document.addEventListener("pointerover", over, { passive: true });
    document.documentElement.addEventListener("pointerleave", leave, { passive: true });
    let scanT = 0;
    let last = -1;
    // The card photos load lazily. Reading one before the page has it would
    // mean downloading a second copy, so such a card starts as a frame and
    // its silhouette is swapped in (same particles) once the page's own
    // image has arrived.
    let build = 0;
    const swaps: Array<{ build: number; part: number; group: number; m: Mask }> = [];

    const unregister = api.register({
      key: "works",
      layer: "front",
      hue: 0.55,
      mouseMode: 0,
      mouseRadius: 130,
      flow: [0.0016, 0.07, 150],
      size: 1.25,
      streak: 0.03,
      freeAlpha: 0.2,
      shapeAlpha: 0.95,
      lens: 150,
      memory: 0.6,
      wander: false,
      clickFlash: false,
      scenes: [
        {
          id: "silhouettes",
          reveal: 1,
          lens: 0.35,
          sigma: 0,
          sharpen: 0,
          parts: async () => {
            const id = ++build;
            swaps.length = 0;
            const list = cards();
            const share = Math.min(0.12, 0.86 / Math.max(1, list.length));
            const boxes = list.map((c) => c.querySelector("[data-pwork-img]") ?? c);
            const masks = await Promise.all(
              boxes.map((box) => (photosLoaded(box) ? domImagesMask(box, "page", WEIGHTS, 0.5).catch(() => null) : Promise.resolve(frameMask(box))))
            );
            if (id !== build) return [];
            const parts: Part[] = [];
            masks.forEach((m, i) => {
              if (!m) return;
              const group = Number(list[i].dataset.pwork) + 1;
              const part = parts.length;
              parts.push(maskPart(m, 2, group, share));
              const box = boxes[i];
              const waiting = Array.from(box.querySelectorAll("img")).filter((im) => !(im.complete && im.naturalWidth > 0));
              if (!waiting.length) return;
              let left = waiting.length;
              const arrived = () => {
                if (--left > 0 || id !== build) return;
                domImagesMask(box, "page", WEIGHTS, 0.5)
                  .then((real) => {
                    if (real && id === build) swaps.push({ build: id, part, group, m: real });
                  })
                  .catch(() => {});
              };
              waiting.forEach((im) => im.addEventListener("load", arrived, { once: true }));
            });
            return parts;
          },
        },
      ],
      onFrame: (f) => {
        // (Only into a finished build: the part indices belong to it.)
        while (f.ready && swaps.length) {
          const s = swaps.shift();
          if (s && s.build === build) f.replace(0, s.part, maskPart(s.m, 2, s.group, 0));
        }
        const list = cards();
        let active = hover;
        if (active < 0 && f.mobile) {
          let best = Infinity;
          list.forEach((c) => {
            const r = c.getBoundingClientRect();
            const d = Math.abs(r.top + r.height * 0.4 - f.h * 0.5);
            if (d < best && r.bottom > 0 && r.top < f.h) {
              best = d;
              active = Number(c.dataset.pwork);
            }
          });
        }
        const flowing = Math.min(1, Math.abs(f.scrollVel) / 2500);
        for (const c of list) {
          const g = Number(c.dataset.pwork) + 1;
          const r = c.getBoundingClientRect();
          const visible = r.bottom > 0 && r.top < f.h ? 1 : 0;
          const on = active + 1 === g;
          f.gate(g, on ? 1 : visible * flowing * 0.3, on ? 1 : 0);
          f.glow(g, on ? 0.08 : 0);
        }
        if (active !== last) {
          last = active;
          scanT = 0;
        }
        scanT += f.dt;
        const el = active >= 0 ? list.find((c) => Number(c.dataset.pwork) === active) : null;
        if (el) {
          const r = el.getBoundingClientRect();
          const u = (scanT % 1.8) / 1.8;
          f.scan(r.left - 40 + (r.width + 80) * u, 34, 1.4);
        }
      },
    });

    return () => {
      unregister();
      document.removeEventListener("pointerover", over);
      document.documentElement.removeEventListener("pointerleave", leave);
    };
  }, [api]);

  return null;
}
