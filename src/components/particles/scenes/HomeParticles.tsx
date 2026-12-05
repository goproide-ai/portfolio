"use client";

/**
 * Home: the name hides in a nebula and comes into focus under the cursor
 * lens; scrolling scatters it and the same particles regroup into the
 * site index (WORKS, ABOUT, ...). Hovering a word makes it glow.
 */

import { useEffect, type RefObject } from "react";
import { useParticleApi } from "../ParticleProvider";
import { elementTextMask, maskPart, type Part } from "../shapes";
import { clamp01 } from "../layout";

interface Props {
  nameRef: RefObject<HTMLElement | null>;
  menuRef: RefObject<HTMLElement | null>;
  hoverRef: RefObject<number>;
  onReady: () => void;
  onLost: () => void;
}

export default function HomeParticles({ nameRef, menuRef, hoverRef, onReady, onLost }: Props) {
  const api = useParticleApi();

  useEffect(() => {
    if (!api) return;
    const words = () => Array.from(menuRef.current?.querySelectorAll<HTMLElement>("[data-pword]") ?? []);
    let focus = -1;
    // The blur that hides the name scales with its type size, so the small
    // name on a phone stays legible while the lens is elsewhere.
    let nameSigma = 15;

    return api.register({
      key: "home",
      layer: "back",
      hue: 0.12,
      mouseMode: 0,
      mouseRadius: 170,
      flow: [0.0017, 0.065, 240],
      size: 1.45,
      streak: 0.026,
      freeAlpha: 0.5,
      shapeAlpha: 0.9,
      lens: 230,
      memory: 1.2,
      wander: true,
      clickFlash: true,
      scenes: [
        {
          id: "name",
          reveal: 0.62,
          lens: 1,
          sigma: 15,
          sharpen: 1,
          parts: () => {
            const el = nameRef.current;
            if (el) nameSigma = Math.min(15, (parseFloat(getComputedStyle(el).fontSize) || 136) * 0.11);
            const m = el && elementTextMask(el, "page", { pad: 12 });
            return m ? [maskPart(m, 2, 1, 0.42)] : [];
          },
        },
        {
          id: "index",
          reveal: 0.9,
          lens: 1,
          sigma: 4,
          sharpen: 1,
          parts: () => {
            const els = words();
            const areas = els.map((e) => {
              const r = e.getBoundingClientRect();
              return Math.max(1, r.width * r.height);
            });
            const total = areas.reduce((a, b) => a + b, 0) || 1;
            const parts: Part[] = [];
            els.forEach((e, i) => {
              const m = elementTextMask(e, "page", { pad: 6 });
              if (m) parts.push(maskPart(m, 2, i + 1, 0.66 * (areas[i] / total)));
            });
            return parts;
          },
        },
      ],
      intro: () => {
        const r = nameRef.current?.getBoundingClientRect();
        return r ? { x0: r.left, x1: r.right, hold: 1.1 } : null;
      },
      onFrame: (f) => {
        const menu = menuRef.current;
        const mr = menu?.getBoundingClientRect();
        const inIndex = !!mr && mr.top < f.h * 0.62;
        f.setScene(inIndex ? 1 : 0);
        // Scrolling away blows the name apart before it regroups below.
        f.params(0, { reveal: 0.62 * (1 - clamp01(f.scrollY / (f.h * 0.55))), sigma: nameSigma });

        const els = words();
        let active = hoverRef.current ?? -1;
        if (active < 0 && (f.mobile || !f.mouse.present) && inIndex) {
          // No hover on touch screens: light the word nearest the centre.
          let best = Infinity;
          els.forEach((e, i) => {
            const r = e.getBoundingClientRect();
            const d = Math.abs(r.top + r.height / 2 - f.h * 0.5);
            if (d < best) {
              best = d;
              active = i;
            }
          });
        }
        if (active !== focus) focus = active;
        for (let i = 0; i < els.length; i++) {
          const on = focus === i;
          f.gate(i + 1, focus < 0 || on ? 1 : 0.5, 1);
          f.glow(i + 1, on ? 0.55 : 0);
        }
      },
      onReady,
      onLost,
    });
  }, [api, nameRef, menuRef, hoverRef, onReady, onLost]);

  return null;
}
