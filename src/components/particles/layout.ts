/** Small layout helpers shared by the page scenes. */

import type { Box } from "./shapes";

export function clamp01(v: number) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Index of the last anchor whose top edge has passed the reference line.
 * At the very end of the page the last sections may never reach the line,
 * so any anchor that is on screen by then counts.
 */
/** True when the window is scrolled (not at the top) to the very end. */
export function atPageEnd() {
  const doc = document.documentElement;
  return window.scrollY > 0 && window.scrollY + window.innerHeight >= doc.scrollHeight - 4;
}

export function activeAnchor(els: ReadonlyArray<Element | null>, h: number, line = 0.55) {
  let idx = 0;
  const atEnd = atPageEnd();
  for (let i = 0; i < els.length; i++) {
    const r = els[i]?.getBoundingClientRect();
    if (r && r.height > 0 && (r.top <= h * line || (atEnd && r.top < h * 0.9))) idx = i;
  }
  return idx;
}

/**
 * 0 while the element's top is below the viewport, rising to 1 when its top
 * reaches `end` (fraction of the viewport height from the top).
 */
export function enterProgress(el: Element | null, h: number, end = 0.35) {
  const r = el?.getBoundingClientRect();
  if (!r) return 0;
  return clamp01((h - r.top) / (h * (1 - end)));
}

/** A box on the "stage" side of the viewport: right half on wide screens, centred on phones. */
export function stageBox(w: number, h: number, mobile: boolean, o: { top?: number; bottom?: number; side?: number; left?: number } = {}): Box {
  const narrow = mobile || w < 900;
  if (narrow) {
    const top = h * (o.top ?? 0.16);
    const bottom = h * (o.bottom ?? 0.1);
    return { x: w * 0.06, y: top, w: w * 0.88, h: h - top - bottom };
  }
  const left = w * (o.left ?? 0.5);
  const side = w * (o.side ?? 0.05);
  const top = h * (o.top ?? 0.12);
  const bottom = h * (o.bottom ?? 0.08);
  return { x: left, y: top, w: w - left - side, h: h - top - bottom };
}

/** Viewport rect of an element's text itself (not its block box). */
export function textRect(el: Element): DOMRect {
  const r = document.createRange();
  r.selectNodeContents(el);
  return r.getBoundingClientRect();
}

/** Shrink a box to a given aspect ratio (w/h), centred. */
export function aspectBox(b: Box, aspect: number): Box {
  if (b.w / b.h > aspect) {
    const w = b.h * aspect;
    return { x: b.x + (b.w - w) / 2, y: b.y, w, h: b.h };
  }
  const h = b.w / aspect;
  return { x: b.x, y: b.y + (b.h - h) / 2, w: b.w, h };
}

export function inset(b: Box, fx: number, fy = fx): Box {
  return { x: b.x + b.w * fx, y: b.y + b.h * fy, w: b.w * (1 - 2 * fx), h: b.h * (1 - 2 * fy) };
}

export function smoothstep(a: number, b: number, x: number) {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

/** Share (0..1) of a viewport box that the given viewport rects cover. */
export function coveredShare(box: Box, rects: ReadonlyArray<DOMRect>) {
  const area = box.w * box.h;
  if (area <= 0) return 0;
  let sum = 0;
  for (const r of rects) {
    const w = Math.min(box.x + box.w, r.right) - Math.max(box.x, r.left);
    const h = Math.min(box.y + box.h, r.bottom) - Math.max(box.y, r.top);
    if (w > 0 && h > 0) sum += w * h;
  }
  return Math.min(1, sum / area);
}
