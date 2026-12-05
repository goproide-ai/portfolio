"use client";

/**
 * News: a particle news graphic in the right-hand column. The headline of
 * the article in focus is written in particles above a map of Korea, and
 * the city behind the story pulses as its article scrolls past (cities
 * already visited stay lit). Hovering an article rewrites the headline.
 */

import { useEffect } from "react";
import { useParticleApi } from "../ParticleProvider";
import { aspectBox } from "../layout";
import { CITIES, cityMask, koreaMask, maskPart, textMask, type City, type Part } from "../shapes";
import { KOREA_BBOX } from "../koreaMap";

const CITY_LIST = Object.keys(CITIES) as City[];
const HEADLINE_GROUP = 12;

function wrap(title: string, max: number) {
  const words = title.replace(/\s+/g, " ").trim().split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > max && cur) {
      lines.push(cur);
      cur = w;
    } else cur = (cur + " " + w).trim();
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 3);
}

export default function NewsParticles() {
  const api = useParticleApi();

  useEffect(() => {
    if (!api) return;
    const items = () => Array.from(document.querySelectorAll<HTMLElement>("[data-pnews]"));
    let hover: HTMLElement | null = null;
    const over = (e: PointerEvent) => {
      hover = ((e.target as Element | null)?.closest?.("[data-pnews]") as HTMLElement | null) ?? null;
    };
    document.addEventListener("pointerover", over, { passive: true });

    let size = { w: 0, h: 0, mobile: false };
    let current: HTMLElement | null = null;
    let pending: HTMLElement | null = null;
    let pendingSince = 0;
    let shownAt = -99;
    const lit = new Set<City>();

    // The right-hand column next to the article list is free on wide
    // screens: headline on top, map below. Phones have no free column (the
    // copy and opaque cards span the width), so they get the map alone,
    // beside the page title; the article itself is the headline there.
    const narrowNow = () => size.mobile || size.w < 900;
    const headlinePart = (title: string): Part => {
      const { w, h } = size;
      return maskPart(
        textMask(wrap(title, 16), { x: w * 0.56, y: h * 0.1, w: w * 0.4, h: h * 0.21 }, { weight: 800, max: 64, lineHeight: 1.12, align: "left" }),
        1,
        HEADLINE_GROUP,
        0.3
      );
    };

    const unregister = api.register({
      key: "news",
      layer: "back",
      hue: 0.88,
      mouseMode: 0,
      flow: [0.0016, 0.065, 180],
      size: 1.4,
      freeAlpha: 0.34,
      shapeAlpha: 0.66,
      lens: 240,
      memory: 1.5,
      wander: true,
      scenes: [
        {
          id: "map",
          reveal: 0.55,
          lens: 1,
          sigma: 0,
          sharpen: 0,
          parts: ({ w, h, mobile }) => {
            size = { w, h, mobile };
            const [lon0, lat0, lon1, lat1] = KOREA_BBOX;
            const aspect = ((lon1 - lon0) * Math.cos((((lat0 + lat1) / 2) * Math.PI) / 180)) / (lat1 - lat0);
            const narrow = mobile || w < 900;
            const box = aspectBox(narrow ? { x: w * 0.36, y: h * 0.07, w: w * 0.6, h: h * 0.5 } : { x: w * 0.58, y: h * 0.34, w: w * 0.38, h: h * 0.62 }, aspect);
            const r = Math.max(6, Math.min(box.w, box.h) * 0.022);
            const first = items()[0];
            const title = current?.dataset.ptitle ?? first?.dataset.ptitle ?? "Press & Media";
            return [
              maskPart(koreaMask(box), 1, 1, narrow ? 0.5 : 0.34),
              ...CITY_LIST.map((c, i) => maskPart(cityMask(box, c, r), 1, 2 + i, 0.022)),
              ...(narrow ? [] : [headlinePart(title)]),
            ];
          },
        },
      ],
      onFrame: (f) => {
        const list = items();
        // The article in focus: hovered, else the one nearest the centre line.
        let focus: HTMLElement | null = hover && list.includes(hover) ? hover : null;
        if (!focus) {
          let best = Infinity;
          for (const el of list) {
            const r = el.getBoundingClientRect();
            if (r.bottom < 0 || r.top > f.h) continue;
            const d = Math.abs(r.top + r.height / 2 - f.h * 0.5);
            if (d < best) {
              best = d;
              focus = el;
            }
          }
        }
        // Debounce headline rewrites so fast scrolling does not thrash.
        if (focus !== pending) {
          pending = focus;
          pendingSince = f.t;
        }
        if (pending && pending !== current && f.t - pendingSince > 0.22 && f.ready) {
          current = pending;
          const title = current.dataset.ptitle;
          if (title && !narrowNow()) {
            f.replace(0, 1 + CITY_LIST.length, headlinePart(title));
            shownAt = f.t;
          }
        }
        const city = (current?.dataset.city as City | undefined) ?? null;
        if (city) lit.add(city);
        CITY_LIST.forEach((c, i) => {
          const g = 2 + i;
          const on = c === city;
          f.gate(g, on ? 1 : lit.has(c) ? 0.7 : 0.18, 1);
          f.glow(g, on ? 0.35 + 0.25 * Math.sin(f.t * 4) : 0);
        });
        // The headline holds while its article is in focus; a fresh one
        // sparkles as the particles stream into the new letters.
        const age = f.t - shownAt;
        f.gate(HEADLINE_GROUP, current ? 0.78 : 0.5, 1);
        f.glow(HEADLINE_GROUP, age < 1.2 ? 0.35 * (1 - age / 1.2) : 0);
      },
    });

    return () => {
      unregister();
      document.removeEventListener("pointerover", over);
    };
  }, [api]);

  return null;
}
