/**
 * Shape generators. Every shape is rasterised into a weight map and then
 * resampled into exactly as many target points as the scene budgets for it,
 * so any shape works with any particle count.
 *
 * Coordinates are CSS pixels, either viewport-relative (mode 1) or
 * page-relative (mode 2: the shader subtracts the scroll offset). Rig parts
 * (mode 3) store (position along the bone 0..1, offset from the bone in px).
 */

import { KOREA_BBOX, KOREA_RINGS } from "./koreaMap";

export type Mode = 1 | 2 | 3;

export interface Points {
  xy: Float32Array;
  b: Float32Array;
}

export interface Part {
  mode: Mode;
  group: number;
  /** Fraction of all particles this part receives. */
  share: number;
  sample(n: number): Points;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/* ------------------------------------------------------------------ masks */

/**
 * A weight map over a box. weight > 0 marks pixels that may receive a
 * particle (proportionally); bright is the per-pixel brightness 0..1.
 */
export interface Mask {
  ox: number;
  oy: number;
  /** CSS px per mask pixel */
  px: number;
  w: number;
  h: number;
  weight: Float32Array;
  bright: Float32Array;
}

function makeCanvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("2d context unavailable");
  return { c, ctx };
}

/**
 * Draw with Canvas 2D and turn the result into a mask.
 * Channel convention: alpha = coverage, red = brightness, green = density.
 * Plain white therefore means "bright, full density".
 */
export function drawMask(box: Box, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, res = 1): Mask {
  const w = Math.max(1, Math.ceil(box.w * res));
  const h = Math.max(1, Math.ceil(box.h * res));
  const { ctx } = makeCanvas(w, h);
  ctx.save();
  ctx.scale(res, res);
  draw(ctx, box.w, box.h);
  ctx.restore();
  const d = ctx.getImageData(0, 0, w, h).data;
  const weight = new Float32Array(w * h);
  const bright = new Float32Array(w * h);
  for (let i = 0, j = 0; i < weight.length; i++, j += 4) {
    const a = d[j + 3];
    if (a < 8) continue;
    weight[i] = (a / 255) * (d[j + 1] / 255);
    bright[i] = d[j] / 255;
  }
  return { ox: box.x, oy: box.y, px: 1 / res, w, h, weight, bright };
}

/** Low-discrepancy resampling of a mask into exactly n points. */
export function sampleMask(m: Mask, n: number, jitter = 1): Points {
  const xy = new Float32Array(n * 2);
  const b = new Float32Array(n);
  if (n <= 0) return { xy, b };
  const idx: number[] = [];
  const cum: number[] = [];
  let total = 0;
  for (let i = 0; i < m.weight.length; i++) {
    const wgt = m.weight[i];
    if (wgt > 0) {
      total += wgt;
      idx.push(i);
      cum.push(total);
    }
  }
  if (!idx.length) {
    // Nothing to sample: park the points in the box centre.
    for (let k = 0; k < n; k++) {
      xy[k * 2] = m.ox + (m.w * m.px) / 2;
      xy[k * 2 + 1] = m.oy + (m.h * m.px) / 2;
    }
    return { xy, b };
  }
  // Stratified resampling over the cumulative weight: even coverage and
  // proportional density like systematic resampling, but with a random
  // offset per stratum so the picks never line up into a moire lattice.
  const step = total / n;
  let j = 0;
  for (let k = 0; k < n; k++) {
    const u = (k + Math.random()) * step;
    while (j < cum.length - 1 && cum[j] < u) j++;
    const i = idx[j];
    const x = i % m.w;
    const y = (i - x) / m.w;
    xy[k * 2] = m.ox + (x + 0.5 + (Math.random() - 0.5) * jitter) * m.px;
    xy[k * 2 + 1] = m.oy + (y + 0.5 + (Math.random() - 0.5) * jitter) * m.px;
    b[k] = m.bright[i];
  }
  // Shuffle so that particle ids are spread over the shape.
  for (let k = n - 1; k > 0; k--) {
    const r = (Math.random() * (k + 1)) | 0;
    const tx = xy[k * 2], ty = xy[k * 2 + 1], tb = b[k];
    xy[k * 2] = xy[r * 2]; xy[k * 2 + 1] = xy[r * 2 + 1]; b[k] = b[r];
    xy[r * 2] = tx; xy[r * 2 + 1] = ty; b[r] = tb;
  }
  return { xy, b };
}

export function maskPart(m: Mask, mode: Mode, group: number, share: number): Part {
  return { mode, group, share, sample: (n) => sampleMask(m, n) };
}

export function pointsPart(mode: Mode, group: number, share: number, sample: (n: number) => Points): Part {
  return { mode, group, share, sample };
}

/* ------------------------------------------------------------------- text */

export function fontOf(el: Element) {
  const cs = getComputedStyle(el);
  return { font: `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`, size: parseFloat(cs.fontSize) };
}

/** The CSS font shorthands an element's visible text is set in. */
function textFonts(el: Element) {
  const fonts = new Set<string>();
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const p = n.parentElement;
    if (!p || !(n.textContent ?? "").trim()) continue;
    const cs = getComputedStyle(p);
    fonts.add(`${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`);
  }
  return Array.from(fonts);
}

/** True when every face an element's text needs has loaded. */
export function fontsLoaded(el: Element) {
  if (!document.fonts?.check) return true;
  const text = el.textContent ?? "";
  return textFonts(el).every((f) => {
    try {
      return document.fonts.check(f, text);
    } catch {
      return true;
    }
  });
}

/**
 * Wait (up to `timeout` ms) for the faces an element's text uses, so a mask
 * of it is drawn in the real font rather than a fallback. Resolves to
 * whether they all arrived in time.
 */
export async function fontsFor(el: Element, timeout = 3000): Promise<boolean> {
  if (!document.fonts?.load) return true;
  const text = el.textContent ?? "";
  let timer = 0;
  await Promise.race([
    Promise.all(textFonts(el).map((f) => document.fonts.load(f, text).catch(() => []))),
    new Promise<void>((done) => (timer = window.setTimeout(done, timeout))),
  ]);
  window.clearTimeout(timer);
  return fontsLoaded(el);
}

/**
 * Rasterise the text of a live element exactly where the browser lays it out
 * (per character, so wrapping, letter-spacing and mixed spans all match).
 */
export function elementTextMask(
  el: Element,
  coords: "page" | "viewport",
  opts: { pad?: number; res?: number; stroke?: number } = {}
): Mask | null {
  const er = el.getBoundingClientRect();
  if (er.width < 1 || er.height < 1) return null;
  // Unwrappable text can overflow its element (a long name on a narrow
  // phone): cover the text itself as well, or the overflow is clipped.
  const range = document.createRange();
  range.selectNodeContents(el);
  const tr = range.getBoundingClientRect();
  const has = tr.width > 0 && tr.height > 0;
  const left = has ? Math.min(er.left, tr.left) : er.left;
  const top = has ? Math.min(er.top, tr.top) : er.top;
  const r = {
    left,
    top,
    width: (has ? Math.max(er.right, tr.right) : er.right) - left,
    height: (has ? Math.max(er.bottom, tr.bottom) : er.bottom) - top,
  };
  const pad = opts.pad ?? 8;
  const sx = coords === "page" ? window.scrollX : 0;
  const sy = coords === "page" ? window.scrollY : 0;
  const box = { x: r.left - pad + sx, y: r.top - pad + sy, w: r.width + pad * 2, h: r.height + pad * 2 };
  return drawMask(
    box,
    (ctx) => {
      ctx.fillStyle = "#fff";
      ctx.strokeStyle = "#fff";
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement;
        if (!parent) continue;
        const pcs = getComputedStyle(parent);
        if (pcs.visibility === "hidden" || pcs.display === "none") continue;
        ctx.font = `${pcs.fontStyle} ${pcs.fontWeight} ${pcs.fontSize} ${pcs.fontFamily}`;
        if (opts.stroke) ctx.lineWidth = opts.stroke;
        // A glyph's client rect spans the font's ascent + descent; place the
        // alphabetic baseline at the same ratio so particles sit exactly on
        // the DOM text (a "middle" baseline drifts with the font's metrics).
        ctx.textBaseline = "alphabetic";
        const fm = ctx.measureText("Hg");
        const asc = fm.fontBoundingBoxAscent;
        const desc = fm.fontBoundingBoxDescent;
        const metric = asc > 0 && desc >= 0;
        ctx.textBaseline = metric ? "alphabetic" : "middle";
        const text = node.textContent ?? "";
        for (let i = 0; i < text.length; i++) {
          const ch = text[i];
          if (ch.trim() === "") continue;
          // Keep surrogate pairs together.
          const code = text.charCodeAt(i);
          const len = code >= 0xd800 && code <= 0xdbff ? 2 : 1;
          range.setStart(node, i);
          range.setEnd(node, i + len);
          const cr = range.getClientRects()[0];
          if (cr && cr.width > 0) {
            const glyph = text.slice(i, i + len);
            const x = cr.left - r.left + pad;
            const y = cr.top - r.top + pad + (metric ? (cr.height * asc) / (asc + desc) : cr.height / 2);
            ctx.fillText(glyph, x, y);
            if (opts.stroke) ctx.strokeText(glyph, x, y);
          }
          i += len - 1;
        }
      }
    },
    opts.res ?? 1
  );
}

export interface TextOpts {
  family?: string;
  weight?: number | string;
  /** maximum font size in px; text shrinks to fit the box */
  max?: number;
  lineHeight?: number;
  align?: "left" | "center" | "right";
  valign?: "top" | "middle" | "bottom";
  letterSpacing?: number;
  /** fill style; red = brightness, green = density */
  fill?: string;
  outline?: number;
}

export const SANS = "Geist, 'Noto Sans KR', 'Noto Sans', 'Apple SD Gothic Neo', 'Malgun Gothic', Arial, sans-serif";
export const MONO = "'Geist Mono', ui-monospace, SFMono-Regular, Menlo, monospace";

function fitSize(ctx: CanvasRenderingContext2D, lines: string[], box: Box, o: TextOpts) {
  const family = o.family ?? SANS;
  const weight = o.weight ?? 700;
  const lh = o.lineHeight ?? 1.05;
  let size = o.max ?? box.h;
  size = Math.min(size, box.h / (lines.length * lh));
  for (let it = 0; it < 30; it++) {
    ctx.font = `${weight} ${size}px ${family}`;
    if ("letterSpacing" in ctx && o.letterSpacing) (ctx as unknown as { letterSpacing: string }).letterSpacing = `${o.letterSpacing * size}px`;
    let widest = 0;
    for (const l of lines) widest = Math.max(widest, ctx.measureText(l).width);
    if (widest <= box.w || size < 6) break;
    size *= Math.max(0.6, (box.w / widest) * 0.98);
  }
  return size;
}

/** Text fitted into a box (shrinks to fit, centred by default). */
export function textMask(lines: string[], box: Box, o: TextOpts = {}, res = 1): Mask {
  return drawMask(
    box,
    (ctx, w, h) => {
      const size = fitSize(ctx, lines, { x: 0, y: 0, w, h }, o);
      const lh = size * (o.lineHeight ?? 1.05);
      const total = lh * lines.length;
      const align = o.align ?? "center";
      const valign = o.valign ?? "middle";
      ctx.textAlign = align;
      ctx.textBaseline = "middle";
      ctx.fillStyle = o.fill ?? "#fff";
      const x = align === "left" ? 0 : align === "right" ? w : w / 2;
      let y = valign === "top" ? lh / 2 : valign === "bottom" ? h - total + lh / 2 : (h - total) / 2 + lh / 2;
      for (const l of lines) {
        ctx.fillText(l, x, y);
        if (o.outline) {
          ctx.lineWidth = o.outline;
          ctx.strokeStyle = o.fill ?? "#fff";
          ctx.strokeText(l, x, y);
        }
        y += lh;
      }
    },
    res
  );
}

/* ------------------------------------------------------------------ images */

const imageCache = new Map<string, Promise<HTMLImageElement>>();

export function loadImage(src: string): Promise<HTMLImageElement> {
  let p = imageCache.get(src);
  if (!p) {
    p = new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("image failed: " + src));
      img.src = src;
    });
    imageCache.set(src, p);
    p.catch(() => imageCache.delete(src));
  }
  return p;
}

/**
 * A small optimised copy of a local asset (next/image endpoint). Large source
 * PNGs would cost megabytes; a 640px WebP is plenty for particle targets.
 * Width and quality must be in the image config allow-list (defaults).
 */
export function optimizedSrc(src: string, w = 640) {
  if (!src.startsWith("/") || src.startsWith("/_next/")) return src;
  return `/_next/image?url=${encodeURIComponent(src)}&w=${w}&q=75`;
}

/** The original asset behind a next/image element (falls back to currentSrc). */
export function originalSrc(img: HTMLImageElement) {
  try {
    const u = new URL(img.currentSrc || img.src, location.href);
    if (u.pathname.startsWith("/_next/image")) return u.searchParams.get("url") ?? u.href;
    return u.href;
  } catch {
    return img.src;
  }
}

export interface Fit {
  fit?: "cover" | "contain" | "fill";
  /** object-position as fractions 0..1 */
  pos?: [number, number];
}

/** Where an image lands inside a box for a given object-fit. */
export function fitRect(iw: number, ih: number, box: Box, f: Fit = {}): Box {
  const fit = f.fit ?? "contain";
  if (fit === "fill" || !iw || !ih) return { ...box };
  const s = fit === "cover" ? Math.max(box.w / iw, box.h / ih) : Math.min(box.w / iw, box.h / ih);
  const w = iw * s;
  const h = ih * s;
  const [px, py] = f.pos ?? [0.5, 0.5];
  return { x: box.x + (box.w - w) * px, y: box.y + (box.h - h) * py, w, h };
}

export interface ImageWeights {
  /** weight of Sobel edges (outline) */
  edge?: number;
  /** weight of luminance (fill) */
  fill?: number;
  /** luminance below this is treated as background */
  floor?: number;
  /** use darkness instead of brightness (dark ink on light paper) */
  invert?: boolean;
  /** gamma on the edge response; < 1 thickens faint edges */
  gamma?: number;
}

/** Luminance + edge weights for an already-drawn canvas region. */
function weightsFromPixels(d: Uint8ClampedArray, w: number, h: number, o: ImageWeights) {
  const n = w * h;
  const lum = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const a = d[j + 3] / 255;
    let l = (0.2126 * d[j] + 0.7152 * d[j + 1] + 0.0722 * d[j + 2]) / 255;
    if (o.invert) l = 1 - l;
    lum[i] = l * a;
  }
  const edge = new Float32Array(n);
  let emax = 1e-6;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = -lum[i - w - 1] - 2 * lum[i - 1] - lum[i + w - 1] + lum[i - w + 1] + 2 * lum[i + 1] + lum[i + w + 1];
      const gy = -lum[i - w - 1] - 2 * lum[i - w] - lum[i - w + 1] + lum[i + w - 1] + 2 * lum[i + w] + lum[i + w + 1];
      const e = Math.sqrt(gx * gx + gy * gy);
      edge[i] = e;
      if (e > emax) emax = e;
    }
  }
  const ew = o.edge ?? 1;
  const fw = o.fill ?? 0.35;
  const floor = o.floor ?? 0.06;
  const gamma = o.gamma ?? 0.7;
  const weight = new Float32Array(n);
  const bright = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const l = lum[i];
    const e = Math.pow(edge[i] / emax, gamma);
    const fillTerm = l > floor ? (l - floor) / (1 - floor) : 0;
    const wgt = e * ew + fillTerm * fw;
    if (wgt < 0.02) continue;
    weight[i] = wgt;
    bright[i] = Math.min(1, 0.35 + e * 0.9 + fillTerm * 0.4);
  }
  return { weight, bright };
}

/**
 * An image drawn into a box (object-fit aware) and turned into a mask.
 * `feather` fades the weights out towards the image's borders (a fraction of
 * its width/height), so a subject cut by the photo frame (shoulders at the
 * bottom of a portrait) dissolves instead of ending in a straight line.
 */
export function imageMask(
  img: CanvasImageSource & { naturalWidth?: number; naturalHeight?: number; width: number; height: number },
  box: Box,
  f: Fit & ImageWeights & { feather?: number } = {},
  res = 0.5
): Mask {
  const w = Math.max(2, Math.ceil(box.w * res));
  const h = Math.max(2, Math.ceil(box.h * res));
  const { ctx } = makeCanvas(w, h);
  const iw = (img.naturalWidth ?? img.width) || 1;
  const ih = (img.naturalHeight ?? img.height) || 1;
  const r = fitRect(iw, ih, { x: 0, y: 0, w, h }, f);
  ctx.drawImage(img, r.x, r.y, r.w, r.h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const { weight, bright } = weightsFromPixels(d, w, h, f);
  const fe = f.feather ?? 0;
  if (fe > 0) {
    const fx = Math.max(1, r.w * fe);
    const fy = Math.max(1, r.h * fe);
    const ease = (v: number) => {
      const t = Math.min(1, Math.max(0, v));
      return t * t * (3 - 2 * t);
    };
    for (let y = 0; y < h; y++) {
      const ky = ease((y + 0.5 - r.y) / fy) * ease((r.y + r.h - y - 0.5) / fy);
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!weight[i]) continue;
        weight[i] *= ky * ease((x + 0.5 - r.x) / fx) * ease((r.x + r.w - x - 0.5) / fx);
      }
    }
  }
  return { ox: box.x, oy: box.y, px: 1 / res, w, h, weight, bright };
}

function parseObjectPosition(v: string): [number, number] {
  const parts = v.split(/\s+/);
  const conv = (s: string | undefined, dflt: number) => {
    if (!s) return dflt;
    if (s === "left" || s === "top") return 0;
    if (s === "right" || s === "bottom") return 1;
    if (s === "center") return 0.5;
    if (s.endsWith("%")) return parseFloat(s) / 100;
    return dflt;
  };
  return [conv(parts[0], 0.5), conv(parts[1], 0.5)];
}

/**
 * Rasterise every <img> inside a container exactly as laid out (including
 * CSS transforms and object-fit), clipped to the container, then weight by
 * edges and luminance. Returns null until the images can be loaded.
 */
export async function domImagesMask(container: Element, coords: "page" | "viewport", o: ImageWeights = {}, res = 0.5): Promise<Mask | null> {
  const cr = container.getBoundingClientRect();
  if (cr.width < 2 || cr.height < 2) return null;
  const imgs = Array.from(container.querySelectorAll("img"));
  if (!imgs.length) return null;
  const loaded = await Promise.all(
    imgs.map(async (el) => {
      // Reuse what the page already decoded; otherwise fetch a light copy.
      if (el.complete && el.naturalWidth > 0) return { el, img: el as HTMLImageElement };
      try {
        const src = originalSrc(el);
        const path = src.startsWith(location.origin) ? src.slice(location.origin.length) : src;
        return { el, img: await loadImage(optimizedSrc(path)) };
      } catch {
        return null;
      }
    })
  );
  // Layout may have moved while images loaded: measure now.
  const r2 = container.getBoundingClientRect();
  const w = Math.max(2, Math.ceil(r2.width * res));
  const h = Math.max(2, Math.ceil(r2.height * res));
  // Left transparent: weights scale with alpha, so letterbox margins carry
  // no weight (a black fill would become the heaviest area when inverted).
  const { ctx } = makeCanvas(w, h);
  for (const item of loaded) {
    if (!item) continue;
    const { el, img } = item;
    const ir = el.getBoundingClientRect();
    const cs = (el.ownerDocument.defaultView ?? window).getComputedStyle(el);
    const of = cs.objectFit || "fill";
    const fit: Fit["fit"] = of === "cover" || of === "fill" ? of : "contain";
    const pos = parseObjectPosition(cs.objectPosition || "50% 50%");
    const box = { x: (ir.left - r2.left) * res, y: (ir.top - r2.top) * res, w: ir.width * res, h: ir.height * res };
    const fr = fitRect(img.naturalWidth, img.naturalHeight, box, { fit, pos });
    const blend = cs.mixBlendMode;
    ctx.globalCompositeOperation = blend === "lighten" ? "lighten" : "source-over";
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
    ctx.drawImage(img, fr.x, fr.y, fr.w, fr.h);
    ctx.restore();
  }
  ctx.globalCompositeOperation = "source-over";
  const d = ctx.getImageData(0, 0, w, h).data;
  const { weight, bright } = weightsFromPixels(d, w, h, o);
  const sx = coords === "page" ? window.scrollX : 0;
  const sy = coords === "page" ? window.scrollY : 0;
  return { ox: r2.left + sx, oy: r2.top + sy, px: 1 / res, w, h, weight, bright };
}

/* ------------------------------------------------------- procedural shapes */

/** Trophy: cup, handles, stem, base and a star above. */
export function trophyMask(box: Box): Mask {
  return drawMask(box, (ctx, w, h) => {
    const s = Math.min(w, h) / 100;
    ctx.translate(w / 2, h / 2);
    ctx.scale(s, s);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    // Cup body: dim fill, bright rim.
    ctx.beginPath();
    ctx.moveTo(-24, -30);
    ctx.lineTo(24, -30);
    ctx.bezierCurveTo(24, -2, 14, 12, 0, 14);
    ctx.bezierCurveTo(-14, 12, -24, -2, -24, -30);
    ctx.closePath();
    ctx.fillStyle = "rgb(150, 70, 0)";
    ctx.fill();
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2.2;
    ctx.stroke();
    // Rim highlight
    ctx.beginPath();
    ctx.ellipse(0, -30, 24, 3.2, 0, 0, Math.PI * 2);
    ctx.stroke();
    // Handles
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(-23, -24);
    ctx.bezierCurveTo(-38, -24, -38, -4, -16, 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(23, -24);
    ctx.bezierCurveTo(38, -24, 38, -4, 16, 2);
    ctx.stroke();
    // Stem and base
    ctx.fillStyle = "rgb(220, 140, 0)";
    ctx.fillRect(-3.5, 14, 7, 12);
    ctx.fillStyle = "rgb(255, 170, 0)";
    ctx.fillRect(-14, 26, 28, 5);
    ctx.fillStyle = "rgb(200, 120, 0)";
    ctx.fillRect(-20, 31, 40, 7);
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1.4;
    ctx.strokeRect(-20, 31, 40, 7);
    // Star
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const r = i % 2 ? 3.6 : 8.5;
      const x = Math.cos(a) * r;
      const y = -14 + Math.sin(a) * r;
      if (i) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = "#fff";
    ctx.fill();
    // Laurel dots
    ctx.fillStyle = "rgb(255, 150, 0)";
    for (let i = 0; i < 9; i++) {
      const a = Math.PI * (0.62 + i * 0.07);
      ctx.beginPath();
      ctx.ellipse(Math.cos(a) * 44, -6 + Math.sin(a) * 40, 2.6, 1.3, a, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(-Math.cos(a) * 44, -6 + Math.sin(a) * 40, 2.6, 1.3, -a, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

/** Microphone with radiating sound waves. */
export function micMask(box: Box): Mask {
  return drawMask(box, (ctx, w, h) => {
    const s = Math.min(w, h) / 100;
    ctx.translate(w / 2, h / 2);
    ctx.scale(s, s);
    ctx.lineCap = "round";
    // Head
    ctx.beginPath();
    ctx.roundRect(-9, -38, 18, 34, 9);
    ctx.fillStyle = "rgb(140, 90, 0)";
    ctx.fill();
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2;
    ctx.stroke();
    // Grille
    ctx.lineWidth = 0.9;
    for (let y = -32; y < -8; y += 4) {
      ctx.beginPath();
      ctx.moveTo(-7, y);
      ctx.lineTo(7, y);
      ctx.stroke();
    }
    // Yoke, stand, base
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(0, -14, 15, 0.1 * Math.PI, 0.9 * Math.PI);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, 1);
    ctx.lineTo(0, 22);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-12, 23);
    ctx.lineTo(12, 23);
    ctx.stroke();
    // Waves
    for (let k = 0; k < 3; k++) {
      ctx.globalAlpha = 1 - k * 0.22;
      ctx.lineWidth = 1.6;
      const r = 26 + k * 10;
      ctx.beginPath();
      ctx.arc(0, -21, r, -0.28 * Math.PI, 0.28 * Math.PI);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, -21, r, 0.72 * Math.PI, 1.28 * Math.PI);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  });
}

/** Layered neural network diagram; edges dim, nodes bright. Edge groups per layer gap. */
export function networkMasks(box: Box, layers = [4, 7, 7, 5, 3]): { nodes: Mask; edges: Mask[] } {
  const xs = layers.map((_, i) => (i + 0.5) / layers.length);
  const pos = layers.map((n, i) => Array.from({ length: n }, (_, k) => [xs[i], (k + 0.5) / n] as [number, number]));
  const edges: Mask[] = [];
  for (let L = 0; L < layers.length - 1; L++) {
    edges.push(
      drawMask(box, (ctx, w, h) => {
        ctx.strokeStyle = "rgb(150, 120, 0)";
        ctx.lineWidth = 1.4;
        for (const a of pos[L]) {
          for (const b of pos[L + 1]) {
            ctx.beginPath();
            ctx.moveTo(a[0] * w, a[1] * h);
            ctx.lineTo(b[0] * w, b[1] * h);
            ctx.stroke();
          }
        }
      }, 0.5)
    );
  }
  const nodes = drawMask(box, (ctx, w, h) => {
    const r = Math.max(5, Math.min(w, h) * 0.022);
    for (const col of pos) {
      for (const [x, y] of col) {
        ctx.beginPath();
        ctx.arc(x * w, y * h, r, 0, Math.PI * 2);
        ctx.fillStyle = "rgb(255, 255, 0)";
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x * w, y * h, r * 1.7, 0, Math.PI * 2);
        ctx.strokeStyle = "rgb(200, 60, 0)";
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }
  });
  return { nodes, edges };
}

/**
 * A lecture seen from the back of the hall: a projection screen with an
 * "AI" slide, the speaker at a lectern, and curved rows of the audience
 * (heads and shoulders, nearest row largest). Drawn on a 100 x 110 grid
 * centred in the box. Separate masks so each can glow on its own.
 */
export function lectureMasks(box: Box, rows = 4): { screen: Mask; slide: Mask; speaker: Mask; audience: Mask[] } {
  const frame = (ctx: CanvasRenderingContext2D, w: number, h: number) => {
    const s = Math.min(w / 100, h / 110);
    ctx.translate(w / 2, h / 2);
    ctx.scale(s, s);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
  };
  const screen = drawMask(box, (ctx, w, h) => {
    frame(ctx, w, h);
    // Faint projector beam from the back of the hall.
    ctx.beginPath();
    ctx.moveTo(-4, 55);
    ctx.lineTo(-40, -11);
    ctx.lineTo(40, -11);
    ctx.lineTo(4, 55);
    ctx.closePath();
    ctx.fillStyle = "rgb(80, 22, 0)";
    ctx.fill();
    // Screen: dim surface, bright frame, two hanging wires.
    ctx.beginPath();
    ctx.roundRect(-42, -53, 84, 42, 1.5);
    ctx.fillStyle = "rgb(95, 42, 0)";
    ctx.fill();
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.strokeStyle = "rgb(150, 90, 0)";
    ctx.lineWidth = 0.7;
    for (const x of [-30, 30]) {
      ctx.beginPath();
      ctx.moveTo(x, -53);
      ctx.lineTo(x, -55);
      ctx.stroke();
    }
  });
  const slide = drawMask(box, (ctx, w, h) => {
    frame(ctx, w, h);
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `800 25px ${SANS}`;
    ctx.fillText("AI", 0, -32);
  });
  const speaker = drawMask(box, (ctx, w, h) => {
    frame(ctx, w, h);
    // Head and shoulders behind a lectern, stage right, clear of the
    // screen's corner and of the front row.
    ctx.fillStyle = "rgb(235, 150, 0)";
    ctx.beginPath();
    ctx.arc(40, -2.5, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgb(170, 90, 0)";
    ctx.beginPath();
    ctx.ellipse(40, 4.6, 5.4, 3.8, 0, Math.PI, 0);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(33.5, 4.5);
    ctx.lineTo(46.5, 4.5);
    ctx.lineTo(45, 15);
    ctx.lineTo(35, 15);
    ctx.closePath();
    ctx.fillStyle = "rgb(120, 60, 0)";
    ctx.fill();
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1.1;
    ctx.stroke();
  });
  const audience: Mask[] = [];
  for (let k = 0; k < rows; k++) {
    audience.push(
      drawMask(box, (ctx, w, h) => {
        frame(ctx, w, h);
        const y0 = 21 + k * 10.5;
        const r = 2 + k * 0.45;
        const n = 10 + k;
        const half = 32 + k * 5;
        const curve = 3 + k;
        const step = (half * 2) / n;
        for (let i = 0; i < n; i++) {
          // Staggered seats; the rows bend round towards the stage.
          const x = -half + step * (i + (k % 2 ? 0.25 : 0.75));
          const u = x / half;
          const y = y0 - curve * u * u;
          ctx.fillStyle = "rgb(140, 70, 0)";
          ctx.beginPath();
          ctx.ellipse(x, y + r * 1.9, r * 1.6, r * 1.15, 0, Math.PI, 0);
          ctx.fill();
          ctx.fillStyle = "rgb(235, 150, 0)";
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }, 0.5)
    );
  }
  return { screen, slide, speaker, audience };
}

/** Horizontal timeline 2010 -> 2026 with ticks, a highlighted span and labels. */
export function timelineMask(box: Box, from = 2010, to = 2026): Mask {
  return drawMask(box, (ctx, w, h) => {
    const y = h * 0.55;
    const x0 = w * 0.06;
    const x1 = w * 0.94;
    const X = (yr: number) => x0 + ((yr - from) / (to - from)) * (x1 - x0);
    ctx.strokeStyle = "rgb(170, 120, 0)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
    ctx.stroke();
    for (let yr = from; yr <= to; yr++) {
      const major = yr === from || yr === to || yr % 5 === 0;
      ctx.lineWidth = major ? 2 : 1.2;
      ctx.strokeStyle = major ? "#fff" : "rgb(150, 110, 0)";
      ctx.beginPath();
      ctx.moveTo(X(yr), y - (major ? 16 : 8));
      ctx.lineTo(X(yr), y + (major ? 16 : 8));
      ctx.stroke();
    }
    // Samsung span (2010-2026) as a bright band above the line
    ctx.fillStyle = "rgb(255, 90, 0)";
    ctx.fillRect(X(2010), y - 34, X(2026) - X(2010), 6);
    // Milestones
    for (const [yr, r] of [[2010, 9], [2018, 6], [2022, 6], [2026, 12]] as const) {
      ctx.beginPath();
      ctx.arc(X(yr), y, r, 0, Math.PI * 2);
      ctx.fillStyle = "#fff";
      ctx.fill();
    }
    // Phones: fewer particles over a narrow box, so bigger years and short
    // labels that still read.
    const narrow = w < 520;
    const size = narrow ? Math.min(h * 0.26, w * 0.17) : Math.min(h * 0.26, w * 0.09);
    ctx.font = `700 ${size}px ${SANS}`;
    ctx.fillStyle = "#fff";
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    ctx.fillText(String(from), x0, y + 30);
    ctx.textAlign = "right";
    ctx.fillText(String(to), x1, y + 30);
    ctx.font = `600 ${narrow ? size * 0.34 : size * 0.32}px ${MONO}`;
    ctx.fillStyle = "rgb(210, 170, 0)";
    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";
    ctx.fillText(narrow ? "SAMSUNG" : "SAMSUNG ELECTRONICS · SAMSUNG RESEARCH", X(2010), y - 44);
    ctx.textAlign = "right";
    ctx.fillText("SEOULTECH", x1, y - 44);
  });
}

/* -------------------------------------------------------------- Korea map */

export const CITIES = {
  seoul: [126.978, 37.566],
  sejong: [127.289, 36.48],
  daejeon: [127.385, 36.351],
  gwangju: [126.852, 35.16],
  busan: [129.075, 35.18],
  jeonju: [127.148, 35.824],
  andong: [128.729, 36.568],
} as const;

export type City = keyof typeof CITIES;

/** Equirectangular projection (cos-latitude corrected) of Korea into a box. */
export function koreaProjection(box: Box) {
  const [lon0, lat0, lon1, lat1] = KOREA_BBOX;
  const k = Math.cos(((lat0 + lat1) / 2) * (Math.PI / 180));
  const gw = (lon1 - lon0) * k;
  const gh = lat1 - lat0;
  const s = Math.min(box.w / gw, box.h / gh);
  const ox = box.x + (box.w - gw * s) / 2;
  const oy = box.y + (box.h - gh * s) / 2;
  return (lon: number, lat: number): [number, number] => [ox + (lon - lon0) * k * s, oy + (lat1 - lat) * s];
}

/** The peninsula: bright coastline, sparse interior. */
export function koreaMask(box: Box): Mask {
  return drawMask(
    box,
    (ctx) => {
      const P = koreaProjection({ x: 0, y: 0, w: box.w, h: box.h });
      const path = new Path2D();
      for (const ring of KOREA_RINGS) {
        ring.forEach(([lon, lat], i) => {
          const [x, y] = P(lon, lat);
          if (i) path.lineTo(x, y);
          else path.moveTo(x, y);
        });
        path.closePath();
      }
      ctx.fillStyle = "rgb(110, 38, 0)";
      ctx.fill(path, "evenodd");
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.lineJoin = "round";
      ctx.stroke(path);
    },
    0.75
  );
}

/** A city marker: a dot plus a ring, in map coordinates. */
export function cityMask(box: Box, city: City, r: number): Mask {
  const P = koreaProjection(box);
  const [cx, cy] = P(CITIES[city][0], CITIES[city][1]);
  const R = r * 2.4;
  return drawMask({ x: cx - R, y: cy - R, w: R * 2, h: R * 2 }, (ctx) => {
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(R, R, r * 0.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgb(255, 120, 0)";
    ctx.lineWidth = Math.max(1.5, r * 0.18);
    ctx.beginPath();
    ctx.arc(R, R, r * 1.45, 0, Math.PI * 2);
    ctx.stroke();
  });
}

/* --------------------------------------------------------------------- rig */

export interface Bone {
  /** radius profile along the bone, t in 0..1 */
  radius: (t: number) => number;
}

/**
 * Points along rig bones for mode 3. Each point stores (t, offset); the
 * shader places it on the live bone between joints[group] and joints[group+1].
 * bands: extra bright rings (the wearable) as [bone, t0, t1, extra radius].
 */
export function rigPart(bone: number, share: number, radius: (t: number) => number, bands: Array<[number, number, number]> = [], rim = 0.55): Part {
  return pointsPart(3, bone, share, (n) => {
    const xy = new Float32Array(n * 2);
    const b = new Float32Array(n);
    const nb = Math.floor(n * (bands.length ? 0.38 : 0));
    for (let k = 0; k < n; k++) {
      let t: number;
      let off: number;
      let br: number;
      if (k < nb) {
        const [t0, t1, extra] = bands[k % bands.length];
        t = t0 + Math.random() * (t1 - t0);
        const r = radius(t) + extra;
        const side = Math.random() < 0.5 ? -1 : 1;
        off = side * r * (0.86 + Math.random() * 0.14);
        br = 1;
      } else {
        t = Math.random();
        const r = radius(t);
        const u = Math.random() * 2 - 1;
        // Bias toward the rim for a lit-edge look.
        const edge = Math.random() < rim;
        off = edge ? Math.sign(u || 1) * r * (0.9 + Math.random() * 0.1) : u * r;
        br = edge ? 0.85 : 0.35;
      }
      xy[k * 2] = t;
      xy[k * 2 + 1] = off;
      b[k] = br;
    }
    return { xy, b };
  });
}

/* ------------------------------------------------------------ scene build */

export interface BuiltScene {
  data: Float32Array;
  /** particle ids owned by each part (for partial rewrites) */
  slots: Int32Array[];
}

/**
 * Lay parts out over the particle ids. Ids not claimed by any part stay
 * free (mode 0) and drift with the flow field.
 */
export function buildScene(count: number, texels: number, parts: Part[]): BuiltScene {
  const data = new Float32Array(texels * 4);
  const perm = new Int32Array(count);
  for (let i = 0; i < count; i++) perm[i] = i;
  for (let i = count - 1; i > 0; i--) {
    const r = (Math.random() * (i + 1)) | 0;
    const t = perm[i];
    perm[i] = perm[r];
    perm[r] = t;
  }
  const totalShare = parts.reduce((a, p) => a + Math.max(0, p.share), 0);
  const norm = totalShare > 1 ? 1 / totalShare : 1;
  let k = 0;
  const slots: Int32Array[] = [];
  for (const part of parts) {
    const n = Math.min(count - k, Math.floor(Math.max(0, part.share) * norm * count));
    const ids = perm.slice(k, k + n);
    k += n;
    slots.push(ids);
    writePart(data, ids, part);
  }
  return { data, slots };
}

export function writePart(data: Float32Array, ids: Int32Array, part: Part) {
  const n = ids.length;
  if (!n) return;
  const pts = part.sample(n);
  const code = part.mode * 16 + (part.group & 15);
  for (let j = 0; j < n; j++) {
    const o = ids[j] * 4;
    data[o] = pts.xy[j * 2];
    data[o + 1] = pts.xy[j * 2 + 1];
    data[o + 2] = code;
    data[o + 3] = pts.b[j];
  }
}
