"use client";

/**
 * The particle graphic of the News and Activities pages, in the right-hand
 * column. The title of the item in focus is written in particles above a
 * map of Korea, and the city behind it pulses while the item is in focus
 * (cities already visited stay lit). Hovering an item rewrites the
 * headline. Cards span the full width and are opaque, so the graphic fades
 * out wherever they slide over it instead of peeking around them.
 *
 * What the page marks up:
 *   [data-phead]         the page header; its children are label, title, intro
 *   [data-pitem]         an item: data-ptitle is its headline, data-city its place
 *   [data-pitem="card"]  an item that spans the full width
 */

import { useEffect } from "react";
import { useParticleApi } from "../ParticleProvider";
import { aspectBox, coveredShare, smoothstep, textRect } from "../layout";
import { CITIES, cityMask, koreaMask, maskPart, textMask, type Box, type City, type Part } from "../shapes";
import { KOREA_BBOX } from "../koreaMap";

const CITY_LIST = Object.keys(CITIES) as City[];
/** (The map is group 1 and the cities follow it, so this stays above them.) */
const HEADLINE_GROUP = 12;
/** The same breakpoint the pages narrow their lists at. */
const WIDE = "(min-width: 900px)";
/**
 * Cities off the mainland. An unlit marker keeps a faint loose cloud of
 * its particles, which on land melts into the map but over the sea hangs
 * as a stray plume; so these gather only once their city is lit.
 */
const OFFSHORE: ReadonlySet<City> = new Set<City>(["jeju"]);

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

interface Props {
  /** Scene key (the page's name). */
  name: string;
  /** Headline of a page that has no item. */
  fallback: string;
}

export default function HeadlineMapParticles({ name, fallback }: Props) {
  const api = useParticleApi();

  useEffect(() => {
    if (!api) return;
    const items = () => Array.from(document.querySelectorAll<HTMLElement>("[data-pitem]"));
    const cards = () => Array.from(document.querySelectorAll<HTMLElement>('[data-pitem="card"]'));
    // Only the cities this page's items name get a marker.
    const named = new Set(items().map((el) => el.dataset.city));
    const cities = CITY_LIST.filter((c) => named.has(c));
    // Hover is a mouse thing: a finger that starts a swipe on an item must
    // not pin it while the list scrolls on.
    let hover: HTMLElement | null = null;
    const over = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      hover = ((e.target as Element | null)?.closest?.("[data-pitem]") as HTMLElement | null) ?? null;
    };
    const leave = () => {
      hover = null;
    };
    document.addEventListener("pointerover", over, { passive: true });
    document.documentElement.addEventListener("pointerleave", leave, { passive: true });

    const wideQuery = matchMedia(WIDE);
    let size = { w: 0, h: 0 };
    let wide = wideQuery.matches;
    let current: HTMLElement | null = null;
    let pending: HTMLElement | null = null;
    let pendingSince = 0;
    let shownAt = -99;
    const lit = new Set<City>();
    // Viewport boxes of the wide-screen graphic (null on narrow screens,
    // where the map is a small emblem beside the page title and scrolls
    // with it).
    let mapBox: Box | null = null;
    let headBox: Box | null = null;
    let mapVis = 1;
    let headVis = 1;
    let visInit = false;

    // Wide screens: the lists keep to the left column (see the pages), so
    // the right-hand column is free: headline on top, map below. Narrow
    // screens have no free column (the copy and opaque cards span the
    // width), so they get a small map beside the page title instead; the
    // item itself is the headline there.
    //
    // (The headline keeps clear of the navigation bar in a short window.)
    const headlineBox = (w: number, h: number): Box => ({ x: w * 0.56, y: Math.max(h * 0.1, 72), w: w * 0.4, h: h * 0.21 });
    const headlinePart = (title: string): Part =>
      maskPart(
        textMask(wrap(title, 16), headlineBox(size.w, size.h), { weight: 800, max: 64, lineHeight: 1.12, align: "left" }),
        1,
        HEADLINE_GROUP,
        0.3
      );

    /** Narrow screens: the free band right of the header's label and title, above the intro (page px). */
    const emblemBox = (w: number, aspect: number): Box | null => {
      const head = document.querySelector("[data-phead]");
      if (!head) return null;
      const [label, title, intro] = Array.from(head.children);
      if (!label || !title || !intro) return null;
      const sy = window.scrollY;
      const left = Math.max(textRect(label).right, textRect(title).right) + 18;
      const right = Math.min(w * 0.96, head.getBoundingClientRect().right);
      const top = Math.max(72, label.getBoundingClientRect().top + sy - 64);
      const bottom = intro.getBoundingClientRect().top + sy - 14;
      // (The map is tall: a band 64 px wide still holds one almost 90 px
      // high, as beside the long label on Activities.)
      if (right - left < 64 || bottom - top < 100) return null;
      const b = aspectBox({ x: left, y: top, w: right - left, h: bottom - top }, aspect);
      // Right-aligned with the copy's edge.
      return { ...b, x: right - b.w };
    };

    const unregister = api.register({
      key: name,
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
          parts: ({ w, h }) => {
            size = { w, h };
            wide = wideQuery.matches;
            const [lon0, lat0, lon1, lat1] = KOREA_BBOX;
            const aspect = ((lon1 - lon0) * Math.cos((((lat0 + lat1) / 2) * Math.PI) / 180)) / (lat1 - lat0);
            if (!wide) {
              mapBox = null;
              headBox = null;
              const box = emblemBox(w, aspect);
              if (!box) return [];
              const r = Math.max(3.5, Math.min(box.w, box.h) * 0.026);
              return [maskPart(koreaMask(box), 2, 1, 0.14), ...cities.map((c, i) => maskPart(cityMask(box, c, r), 2, 2 + i, 0.01))];
            }
            headBox = headlineBox(w, h);
            const top = Math.max(h * 0.34, headBox.y + headBox.h + h * 0.03);
            const box = aspectBox({ x: w * 0.58, y: top, w: w * 0.38, h: h * 0.96 - top }, aspect);
            mapBox = box;
            const r = Math.max(6, Math.min(box.w, box.h) * 0.022);
            const first = items()[0];
            const title = current?.dataset.ptitle ?? first?.dataset.ptitle ?? fallback;
            return [
              maskPart(koreaMask(box), 1, 1, 0.34),
              ...cities.map((c, i) => maskPart(cityMask(box, c, r), 1, 2 + i, 0.022)),
              headlinePart(title),
            ];
          },
        },
      ],
      onFrame: (f) => {
        const list = items();
        // The item in focus: hovered, else the one nearest the centre line.
        let focus: HTMLElement | null = null;
        if (hover && list.includes(hover)) {
          const r = hover.getBoundingClientRect();
          if (r.bottom > 0 && r.top < f.h) focus = hover;
        }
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
          if (title && wide) {
            f.replace(0, 1 + cities.length, headlinePart(title));
            shownAt = f.t;
          }
        }

        // Fade the graphic where the opaque cards cover it.
        let mapT = 1;
        let headT = 1;
        if (mapBox && headBox) {
          const rects = cards().map((c) => c.getBoundingClientRect());
          mapT = 1 - smoothstep(0.12, 0.4, coveredShare(mapBox, rects));
          headT = 1 - smoothstep(0.08, 0.3, coveredShare(headBox, rects));
        }
        if (!visInit || f.reduced) {
          visInit = true;
          mapVis = mapT;
          headVis = headT;
        } else {
          const k = Math.min(1, f.dt * 2.5);
          mapVis += (mapT - mapVis) * k;
          headVis += (headT - headVis) * k;
        }
        f.gate(1, mapVis, mapVis);

        const city = (current?.dataset.city as City | undefined) ?? null;
        if (city) lit.add(city);
        // The item's city pulses (holds steady with reduced motion).
        const pulse = f.reduced ? 0.45 : 0.35 + 0.25 * Math.sin(f.t * 4);
        cities.forEach((c, i) => {
          const g = 2 + i;
          const on = c === city;
          const idle = OFFSHORE.has(c) ? 0 : 0.18;
          f.gate(g, (on ? 1 : lit.has(c) ? 0.7 : idle) * mapVis, mapVis);
          f.glow(g, on ? pulse * mapVis : 0);
        });
        // The headline holds while its item is in focus; a fresh one
        // sparkles as the particles stream into the new letters.
        const age = f.t - shownAt;
        f.gate(HEADLINE_GROUP, (current ? 0.78 : 0.5) * headVis, headVis);
        f.glow(HEADLINE_GROUP, age < 1.2 && !f.reduced ? 0.35 * (1 - age / 1.2) * headVis : 0);
      },
    });

    return () => {
      unregister();
      document.removeEventListener("pointerover", over);
      document.documentElement.removeEventListener("pointerleave", leave);
    };
  }, [api, name, fallback]);

  return null;
}
