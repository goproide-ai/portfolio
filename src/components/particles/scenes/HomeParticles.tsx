"use client";

/**
 * Home: the name hides in a nebula and comes into focus under the cursor
 * lens; scrolling scatters it and the same particles regroup into the
 * site index (WORKS, ABOUT, ...). Hovering a word makes it glow.
 */

import { useEffect, type RefObject } from "react";
import { useParticleApi } from "../ParticleProvider";
import { elementTextMask, fontsFor, fontsLoaded, maskPart, type Part } from "../shapes";
import type { FrameCtl } from "../stage";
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
    // Same for the index words: their phone size is a third of the desktop one.
    let indexSigma = 4;
    // A mouse or pen passing through the name parts the letters as the first
    // hero did: its reach followed the viewport, its push was the same at
    // every width. Where the type is set small (below the layout's 768 px
    // step, a phone or a narrow window), both shrink with it. The letters it
    // pushes down keep above the line under the name.
    let nameReach = 172.8;
    let namePush = 163.6;
    let nameFloor = 0;
    // The display face is only used here; arriving from another page it may
    // still be loading. Builds wait for it a little; if it lands later the
    // letters are redrawn in place (same particles).
    const NAME_SHARE = 0.42;
    const wordPart: number[] = [];
    let stale = false;
    let fontCheckAt = 0;
    const redraw = (f: FrameCtl) => {
      const el = nameRef.current;
      const m = el && elementTextMask(el, "page", { pad: 12 });
      if (m) f.replace(0, 0, maskPart(m, 2, 1, NAME_SHARE));
      words().forEach((e, i) => {
        const k = wordPart[i];
        const wm = k === undefined ? null : elementTextMask(e, "page", { pad: 6 });
        if (wm) f.replace(1, k, maskPart(wm, 2, i + 1, 0));
      });
    };

    const unregister = api.register({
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
          part: 1,
          parts: async (c) => {
            const el = nameRef.current;
            stale = false;
            if (el) {
              const fs = parseFloat(getComputedStyle(el).fontSize) || 136;
              nameSigma = Math.min(15, fs * 0.11);
              const small = c.w < 768 ? Math.min(1, Math.max(0.3, fs / 136)) : 1;
              nameReach = Math.min(220, Math.max(120, c.w * 0.12)) * small;
              // (that hero pushed 9 px a frame at the pointer against a
              // spring of 0.055 a frame: 9 / 0.055 = 163.6 px)
              namePush = 163.6 * small;
              // The subtitle starts about a quarter of the type size under the
              // name's box (more on a phone): the letters keep above a sixth,
              // which leaves the few px they overshoot it clear of the text.
              const r = el.getBoundingClientRect();
              nameFloor = r.bottom + window.scrollY + fs * 0.16;
              if (!(await fontsFor(el))) stale = true;
            }
            const m = el && elementTextMask(el, "page", { pad: 12 });
            return m ? [maskPart(m, 2, 1, NAME_SHARE)] : [];
          },
        },
        {
          id: "index",
          reveal: 0.9,
          lens: 1,
          sigma: 4,
          sharpen: 1,
          // These words are the only visible copy of the labels: they hold
          // together under the pointer.
          part: 0,
          parts: async () => {
            const els = words();
            if (els[0]) indexSigma = Math.max(1.2, Math.min(4, (parseFloat(getComputedStyle(els[0]).fontSize) || 112) * 0.036));
            // (Same face as the name: if that timed out, do not wait twice.)
            if (!(await Promise.all(els.map((e) => fontsFor(e, stale ? 0 : 3000)))).every(Boolean)) stale = true;
            const areas = els.map((e) => {
              const r = e.getBoundingClientRect();
              return Math.max(1, r.width * r.height);
            });
            const total = areas.reduce((a, b) => a + b, 0) || 1;
            const parts: Part[] = [];
            wordPart.length = 0;
            els.forEach((e, i) => {
              const m = elementTextMask(e, "page", { pad: 6 });
              if (!m) return;
              wordPart[i] = parts.length;
              parts.push(maskPart(m, 2, i + 1, 0.66 * (areas[i] / total)));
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
        if (stale && f.ready && f.t - fontCheckAt > 0.5) {
          fontCheckAt = f.t;
          const el = nameRef.current;
          if (el && fontsLoaded(el) && words().every(fontsLoaded)) {
            stale = false;
            redraw(f);
          }
        }
        const menu = menuRef.current;
        const mr = menu?.getBoundingClientRect();
        const inIndex = !!mr && mr.top < f.h * 0.62;
        f.setScene(inIndex ? 1 : 0);
        // Scrolling away blows the name apart before it regroups below.
        f.params(0, { reveal: 0.62 * (1 - clamp01(f.scrollY / (f.h * 0.55))), sigma: nameSigma, partRadius: nameReach, partPush: namePush, partFloor: nameFloor });
        f.params(1, { sigma: indexSigma });

        const els = words();
        const hovered = hoverRef.current ?? -1;
        let active = hovered;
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
        // The particles are the only visible copy of these words (the DOM
        // text is transparent), so every word stays fully formed. Only a
        // real hover lets the other words recede a little; the automatic
        // centre pick on touch screens just glows.
        const recede = hovered >= 0 ? 0.74 : 1;
        for (let i = 0; i < els.length; i++) {
          const on = focus === i;
          f.gate(i + 1, focus < 0 || on ? 1 : recede, 1);
          f.glow(i + 1, on ? 0.55 : 0);
        }
      },
      onReady,
      onLost,
    });
    return unregister;
  }, [api, nameRef, menuRef, hoverRef, onReady, onLost]);

  return null;
}
