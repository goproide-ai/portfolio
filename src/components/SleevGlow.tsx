"use client";

/**
 * Sleev's cursor light. The page is a photographic microsite in an iframe,
 * where particles of any colour read as dust on the photos, so it has none:
 * only a soft, warm light that follows the pointer.
 *
 * The light lights what it falls on, like a lamp: it multiplies the page
 * (colour dodge with a faint warm colour: backdrop / (1 - colour)) rather
 * than adding to it, so cream paper and the photographs brighten a little
 * while text keeps its contrast: no haze, no disc of fog. It only shows on
 * the light sections. On the dark ones it goes out: there is little for it
 * to light, and multiplying near-black only draws faint banding rings.
 * Which kind of section lies under the pointer is read from the text colour
 * the section sets (not from the element under the pointer: buttons, badges
 * and emphasis inside a section bring their own).
 *
 * The light trails the pointer a little and dims as the pointer rests, and
 * over the nav, whose edge would cut it in half. It goes out when the pointer
 * leaves the page or passes over an embedded video player, which hides the
 * pointer from this page. Touch screens have no cursor to light and get
 * nothing; with reduced motion the light sits on the pointer.
 */

import { useEffect, useRef, type RefObject } from "react";

/**
 * A light that multiplies what it falls on by `gain` at its centre (red; green
 * and blue a little less, for a warm white), fading out with a Gaussian
 * falloff. Colour dodge with a constant colour c gives backdrop / (1 - c), and
 * its alpha a blends that back to backdrop * (1 + a (gain - 1)).
 */
function lamp(gain: number, sigma: number) {
  const c = [1, 0.96, 0.9].map((w) => (255 * (1 - 1 / (1 + (gain - 1) * w))).toFixed(2)).join(", ");
  const stops: string[] = [];
  for (let i = 0; i <= 10; i++) {
    const r = i / 10;
    const a = i === 10 ? 0 : Math.exp(-(r * r) / (sigma * sigma));
    stops.push(`rgba(${c}, ${a.toFixed(4)}) ${i * 10}%`);
  }
  return `radial-gradient(circle closest-side, ${stops.join(", ")})`;
}

/** a lift of about 6 % at most, barely warmer than white: any more reads as a yellow stain on the cream */
const LIGHT = lamp(1.062, 0.42);
/** how fast the light catches up with the pointer (1/s) */
const FOLLOW = 10;

/** the light while the pointer moves, over the nav, once it rests, and after a long rest */
const LIVE = 1;
const NAV = 0.35;
const REST = 0.6;
const DEEP = 0.3;
const REST_AFTER = 1800;
const DEEP_AFTER = 6000;
/** how long the light takes to go out (and keeps lighting where it was) */
const OUT_MS = 700;

export default function SleevGlow({ frameRef }: { frameRef: RefObject<HTMLIFrameElement | null> }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // no cursor, no light (phones and tablets without a mouse or trackpad)
    if (!matchMedia("(any-hover: hover)").matches) return;
    const el = ref.current;
    const inner = el?.firstElementChild as HTMLDivElement | null;
    if (!el || !inner) return;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let reduced = motion.matches;

    // ---- following
    let radius = 0;
    let x = -9999;
    let y = -9999;
    let tx = -9999;
    let ty = -9999;
    let raf = 0;
    let last = 0;
    const place = (px: number, py: number) => {
      x = px;
      y = py;
      el.style.transform = `translate3d(${px - radius}px, ${py - radius}px, 0)`;
    };
    const frame = (now: number) => {
      raf = 0;
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
      last = now;
      const k = reduced ? 1 : 1 - Math.exp(-dt * FOLLOW);
      place(x + (tx - x) * k, y + (ty - y) * k);
      if (Math.abs(tx - x) + Math.abs(ty - y) > 0.25) raf = requestAnimationFrame(frame);
      else last = 0;
    };
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };

    // ---- size: the light spans most of the shorter side of the window
    const resize = () => {
      radius = Math.round(Math.min(440, Math.max(280, 0.42 * Math.min(innerWidth, innerHeight))));
      el.style.width = el.style.height = `${2 * radius}px`;
      place(x, y);
    };

    let present = false;
    let outAt = -Infinity;

    // ---- surface: the light sections set dark text, the dark ones light text
    let lit = -1;
    const setLit = (on: 0 | 1) => {
      if (on === lit) return;
      lit = on;
      // out quickly, before it can draw rings on the dark; back in gently
      // (while the light is away it simply takes the new state)
      const ms = present ? (on ? 600 : 300) : 0;
      inner.style.transition = `opacity ${ms}ms ease`;
      inner.style.opacity = String(on);
    };
    let surfaceTimer = 0;
    const readSurface = () => {
      window.clearTimeout(surfaceTimer);
      surfaceTimer = 0;
      const iframe = frameRef.current;
      const win = iframe?.contentWindow;
      if (!iframe || !win) return;
      try {
        const r = iframe.getBoundingClientRect();
        const section = win.document.elementFromPoint(tx - r.left, ty - r.top)?.closest("section, footer");
        // (outside the sections, e.g. over the music button, keep the state)
        const color = section ? win.getComputedStyle(section).color : "";
        const rgb = color.startsWith("rgb") ? color.match(/[\d.]+/g) : null;
        if (!rgb || rgb.length < 3) return;
        const [cr, cg, cb] = rgb.map(Number);
        setLit(0.2126 * cr + 0.7152 * cg + 0.0722 * cb > 140 ? 0 : 1);
      } catch {
        // the frame is between documents: keep the state
      }
    };
    // at most every 80 ms, always ending on where the pointer is
    const wantSurface = () => {
      if (!surfaceTimer) surfaceTimer = window.setTimeout(readSurface, 80);
    };

    // ---- level: in when the pointer comes, down as it rests, out when it leaves
    let shown = 0;
    const level = (v: number, ms: number) => {
      if (v === shown) return;
      shown = v;
      el.style.transition = `opacity ${ms}ms ease`;
      el.style.opacity = String(v);
    };
    let restTimer = 0;
    let deepTimer = 0;
    let outTimer = 0;
    const at = (px: number, py: number, overNav: boolean) => {
      window.clearTimeout(outTimer);
      tx = px;
      ty = py;
      const top = overNav ? NAV : LIVE;
      if (!present) {
        // light up where the pointer is, as fits what lies there, rather than
        // sliding in from where it went out (unless it is still going out)
        if (performance.now() - outAt > OUT_MS) place(px, py);
        readSurface();
        present = true;
        level(top, 450);
      } else {
        level(top, 300);
        wantSurface();
      }
      window.clearTimeout(restTimer);
      window.clearTimeout(deepTimer);
      restTimer = window.setTimeout(() => level(Math.min(top, REST), 1400), REST_AFTER);
      deepTimer = window.setTimeout(() => level(Math.min(top, DEEP), 2400), DEEP_AFTER);
      kick();
    };
    const out = () => {
      window.clearTimeout(outTimer);
      window.clearTimeout(restTimer);
      window.clearTimeout(deepTimer);
      if (present) outAt = performance.now();
      present = false;
      level(0, OUT_MS);
    };
    // Crossing between the nav (this document) and the frame leaves one
    // document just before the other reports a move: wait a moment first.
    const soonOut = () => {
      window.clearTimeout(outTimer);
      outTimer = window.setTimeout(out, 90);
    };
    const onVisibility = () => {
      if (document.hidden) out();
    };

    // ---- pointer, in this document (the nav) and in the frame
    const isMouse = (e: PointerEvent) => e.pointerType === "mouse" || e.pointerType === "pen";
    const move = (e: PointerEvent) => {
      if (isMouse(e)) at(e.clientX, e.clientY, !!(e.target as Element | null)?.closest?.("nav"));
    };
    window.addEventListener("pointermove", move, { passive: true });
    document.documentElement.addEventListener("pointerleave", soonOut, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);

    let detachFrame: (() => void) | null = null;
    const tryAttach = () => {
      const iframe = frameRef.current;
      const win = iframe?.contentWindow;
      if (!iframe || !win) return false;
      let doc: Document;
      try {
        doc = win.document;
        // a fresh iframe first holds an about:blank document that already reports "complete"
        if (!doc || doc.readyState === "loading" || doc.URL === "about:blank") return false;
      } catch {
        return false;
      }
      const inFrame = (e: PointerEvent) => {
        const r = iframe.getBoundingClientRect();
        at(e.clientX + r.left, e.clientY + r.top, false);
      };
      const fmove = (e: PointerEvent) => {
        if (isMouse(e)) inFrame(e);
      };
      // An embedded player is another document: the pointer vanishes into it.
      // Back over the page (also when a player scrolls away from under a still
      // pointer, which reports no move) the light comes back.
      const fover = (e: PointerEvent) => {
        if (!isMouse(e)) return;
        if ((e.target as Element | null)?.tagName === "IFRAME") soonOut();
        else if (!present) inFrame(e);
      };
      // scrolling under a resting pointer brings other sections beneath it
      const fscroll = () => {
        if (present) wantSurface();
      };
      win.addEventListener("pointermove", fmove, { passive: true });
      win.addEventListener("pointerover", fover, { passive: true });
      win.addEventListener("scroll", fscroll, { passive: true });
      doc.documentElement.addEventListener("pointerleave", soonOut, { passive: true });
      detachFrame = () => {
        win.removeEventListener("pointermove", fmove);
        win.removeEventListener("pointerover", fover);
        win.removeEventListener("scroll", fscroll);
        doc.documentElement.removeEventListener("pointerleave", soonOut);
      };
      return true;
    };
    // a (re)load replaces the frame's document and drops its listeners
    const iframe = frameRef.current;
    const onLoad = () => {
      detachFrame?.();
      detachFrame = null;
      tryAttach();
    };
    iframe?.addEventListener("load", onLoad);
    let tries = 0;
    const poll = tryAttach()
      ? 0
      : window.setInterval(() => {
          if (detachFrame || tryAttach() || ++tries > 80) window.clearInterval(poll);
        }, 150);

    const onMotion = () => {
      reduced = motion.matches;
    };
    motion.addEventListener("change", onMotion);
    setLit(1);
    resize();
    window.addEventListener("resize", resize);

    return () => {
      window.clearInterval(poll);
      window.clearTimeout(restTimer);
      window.clearTimeout(deepTimer);
      window.clearTimeout(outTimer);
      window.clearTimeout(surfaceTimer);
      cancelAnimationFrame(raf);
      detachFrame?.();
      iframe?.removeEventListener("load", onLoad);
      window.removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", soonOut);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("resize", resize);
      motion.removeEventListener("change", onMotion);
      el.style.transition = inner.style.transition = "";
      el.style.opacity = "0";
      inner.style.opacity = "";
    };
  }, [frameRef]);

  return (
    <div
      ref={ref}
      aria-hidden="true"
      className="sleev-glow pointer-events-none fixed left-0 top-0"
      style={{ zIndex: 40, opacity: 0, mixBlendMode: "color-dodge", willChange: "transform, opacity" }}
    >
      <div className="absolute inset-0" style={{ background: LIGHT }} />
    </div>
  );
}
