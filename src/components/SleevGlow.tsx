"use client";

/**
 * Sleev's cursor light. The page is a photographic microsite in an iframe,
 * where particles of any colour read as dust on the photos, so it has none:
 * only a soft, warm light that follows the pointer.
 *
 * The light lights what it falls on, like a lamp: it multiplies the page
 * (colour dodge with a faint warm colour: backdrop / (1 - colour)) rather
 * than adding to it, so cream paper and the photographs brighten and warm up
 * while text keeps its contrast: no haze, no disc of fog. It only shows on
 * the light sections. On the dark ones it goes out: there is little for it
 * to light, and multiplying near-black only draws faint banding rings.
 * Which kind of section lies under the pointer is read from its text colour.
 *
 * Two soft discs trail the pointer at different speeds and breathe slowly.
 * The light settles when the pointer rests and goes out when it leaves the
 * page (or passes over an embedded video player, which hides the pointer from
 * this page). Touch screens have no cursor to light and get nothing; with
 * reduced motion the light sits on the pointer, without trailing or
 * breathing.
 */

import { useEffect, useRef, type RefObject } from "react";

/**
 * A light that multiplies what it falls on by `gain` at its centre (red; green
 * and blue a little less, for a warm white), fading out with a Gaussian
 * falloff. Colour dodge with a constant colour c gives backdrop / (1 - c), and
 * its alpha a blends that back to backdrop * (1 + a (gain - 1)).
 */
function lamp(gain: number, sigma = 0.45) {
  const c = [1, 0.9, 0.78].map((w) => (255 * (1 - 1 / (1 + (gain - 1) * w))).toFixed(2)).join(", ");
  const stops: string[] = [];
  for (let i = 0; i <= 10; i++) {
    const r = i / 10;
    const a = i === 10 ? 0 : Math.exp(-(r * r) / (sigma * sigma));
    stops.push(`rgba(${c}, ${a.toFixed(4)}) ${i * 10}%`);
  }
  return `radial-gradient(circle closest-side, ${stops.join(", ")})`;
}

interface Disc {
  /** share of the light's radius */
  size: number;
  background: string;
  /** how fast it catches up with the pointer (1/s) */
  follow: number;
  /** slow breathing: scale amplitude and period (ms) */
  breathe: [number, number];
}

const DISCS: Disc[] = [
  { size: 1, background: lamp(1.05), follow: 6, breathe: [0.05, 7400] },
  { size: 0.5, background: lamp(1.04), follow: 12, breathe: [0.03, 5200] },
];

/** the light while the pointer moves, and once it rests */
const LIVE = 1;
const REST = 0.6;
const REST_AFTER = 1800;

export default function SleevGlow({ frameRef }: { frameRef: RefObject<HTMLIFrameElement | null> }) {
  const refs = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    // no cursor, no light (phones, tablets, pens without hover)
    if (!matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    const outer = refs.current.slice(0, DISCS.length);
    if (outer.some((el) => !el)) return;
    const els = outer as HTMLDivElement[];
    const inner = els.map((el) => el.firstElementChild as HTMLDivElement);
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let reduced = motion.matches;

    // ---- following
    const radii = DISCS.map(() => 0);
    const pos = DISCS.map(() => [-9999, -9999]);
    let tx = -9999;
    let ty = -9999;
    let raf = 0;
    let last = 0;
    const place = (i: number, x: number, y: number) => {
      pos[i][0] = x;
      pos[i][1] = y;
      els[i].style.transform = `translate3d(${x - radii[i]}px, ${y - radii[i]}px, 0)`;
    };
    const frame = (now: number) => {
      raf = 0;
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
      last = now;
      let moving = false;
      DISCS.forEach((d, i) => {
        const k = reduced ? 1 : 1 - Math.exp(-dt * d.follow);
        const x = pos[i][0] + (tx - pos[i][0]) * k;
        const y = pos[i][1] + (ty - pos[i][1]) * k;
        if (Math.abs(tx - x) + Math.abs(ty - y) > 0.25) moving = true;
        place(i, x, y);
      });
      if (moving) raf = requestAnimationFrame(frame);
      else last = 0;
    };
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };

    // ---- size: the light spans most of the shorter side of the window
    const resize = () => {
      const r = Math.min(440, Math.max(280, 0.42 * Math.min(innerWidth, innerHeight)));
      DISCS.forEach((d, i) => {
        radii[i] = Math.round(r * d.size);
        els[i].style.width = els[i].style.height = `${2 * radii[i]}px`;
        place(i, pos[i][0], pos[i][1]);
      });
    };

    // ---- breathing (compositor animations on the inner discs)
    let breaths: Animation[] = [];
    const breathe = (on: boolean) => {
      breaths.forEach((a) => a.cancel());
      breaths = [];
      if (!on || reduced || typeof inner[0]?.animate !== "function") return;
      DISCS.forEach((d, i) => {
        const [amp, period] = d.breathe;
        breaths.push(
          inner[i].animate([{ transform: "scale(1)" }, { transform: `scale(${1 + amp})` }], {
            duration: period / 2,
            direction: "alternate",
            iterations: Infinity,
            easing: "ease-in-out",
          })
        );
      });
    };

    let present = false;

    // ---- surface: the light sections set dark text, the dark ones light text
    let lit = -1;
    const setLit = (on: number) => {
      if (on === lit) return;
      lit = on;
      // (while the light is out it simply takes the new state)
      const ms = present ? 600 : 0;
      for (const el of inner) {
        el.style.transition = `opacity ${ms}ms ease`;
        el.style.opacity = String(on);
      }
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
        const el = win.document.elementFromPoint(tx - r.left, ty - r.top);
        const rgb = el && win.getComputedStyle(el).color.match(/[\d.]+/g);
        if (!rgb || rgb.length < 3) return;
        const [cr, cg, cb] = rgb.map(Number);
        setLit(0.2126 * cr + 0.7152 * cg + 0.0722 * cb > 140 ? 0 : 1);
      } catch {
        // the frame is between documents: keep the state
      }
    };
    // at most every 120 ms, always ending on where the pointer is
    const wantSurface = () => {
      if (!surfaceTimer) surfaceTimer = window.setTimeout(readSurface, 120);
    };

    // ---- level: in when the pointer comes, down when it rests, out when it leaves
    let resting = false;
    let restTimer = 0;
    let outTimer = 0;
    const level = (v: number, ms: number) => {
      for (const el of els) {
        el.style.transition = `opacity ${ms}ms ease`;
        el.style.opacity = String(v);
      }
    };
    const at = (x: number, y: number) => {
      window.clearTimeout(outTimer);
      tx = x;
      ty = y;
      if (!present) {
        // light up where the pointer is, as fits what lies there, rather
        // than sliding in from where it left
        DISCS.forEach((_, i) => place(i, x, y));
        readSurface();
        present = true;
        level(LIVE, 450);
        breathe(true);
      } else {
        if (resting) level(LIVE, 300);
        wantSurface();
      }
      resting = false;
      window.clearTimeout(restTimer);
      restTimer = window.setTimeout(() => {
        resting = true;
        level(REST, 1400);
      }, REST_AFTER);
      kick();
    };
    const out = () => {
      window.clearTimeout(outTimer);
      present = false;
      resting = false;
      window.clearTimeout(restTimer);
      level(0, 700);
      breathe(false);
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
      if (isMouse(e)) at(e.clientX, e.clientY);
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
      const fmove = (e: PointerEvent) => {
        if (!isMouse(e)) return;
        const r = iframe.getBoundingClientRect();
        at(e.clientX + r.left, e.clientY + r.top);
      };
      // an embedded player is another document: the pointer vanishes into it
      const fover = (e: PointerEvent) => {
        if (isMouse(e) && (e.target as Element | null)?.tagName === "IFRAME") soonOut();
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
      breathe(present);
    };
    motion.addEventListener("change", onMotion);
    setLit(1);
    resize();
    window.addEventListener("resize", resize);

    return () => {
      window.clearInterval(poll);
      window.clearTimeout(restTimer);
      window.clearTimeout(outTimer);
      window.clearTimeout(surfaceTimer);
      cancelAnimationFrame(raf);
      breathe(false);
      detachFrame?.();
      iframe?.removeEventListener("load", onLoad);
      window.removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", soonOut);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("resize", resize);
      motion.removeEventListener("change", onMotion);
    };
  }, [frameRef]);

  return (
    <>
      {DISCS.map((d, i) => (
        <div
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          aria-hidden="true"
          className="sleev-glow pointer-events-none fixed left-0 top-0"
          style={{ zIndex: 40, opacity: 0, mixBlendMode: "color-dodge", willChange: "transform, opacity" }}
        >
          <div className="absolute inset-0" style={{ background: d.background }} />
        </div>
      ))}
    </>
  );
}
