"use client";

/**
 * Home: the name hides in a nebula and comes into focus under the cursor
 * lens; scrolling scatters it and the same particles regroup into the
 * site index (WORKS, ABOUT, ...). Hovering a word makes it glow.
 *
 * In the Christmas theme the name is heavy snow instead: it falls until a
 * click or tap on the hero gathers the snow into the name, which holds for
 * a few seconds and then falls apart into snow again. The hero shows only
 * the snow until then: its lines, buttons and corner marks come in as the
 * name completes and go when it lets go (data-hero, globals.css).
 */

import { useEffect, type RefObject } from "react";
import { useParticleApi } from "../ParticleProvider";
import { elementTextMask, fontsFor, fontsLoaded, maskPart, type Part } from "../shapes";
import type { FrameCtl, GatherPhase } from "../stage";
import { clamp01 } from "../layout";

/** seconds the gathered name holds before it falls apart into snow again */
const GATHER_HOLD = 5;

/** what the hero shows (its data-hero, see globals.css) in each phase of a gathering */
const HERO: Record<GatherPhase, string> = { none: "idle", forming: "forming", held: "held", releasing: "releasing" };

/** the keyboard is on one of the hero's own controls */
function keyFocus(block: HTMLElement) {
  const a = document.activeElement;
  if (!(a instanceof HTMLElement) || !block.contains(a)) return false;
  try {
    return a.matches(":focus-visible");
  } catch {
    return true;
  }
}

/** the index has come up far enough to take the particles over from the name */
export function indexShowing(menu: HTMLElement | null, viewH: number) {
  const r = menu?.getBoundingClientRect();
  return !!r && r.top < viewH * 0.62;
}

interface Props {
  nameRef: RefObject<HTMLElement | null>;
  menuRef: RefObject<HTMLElement | null>;
  hoverRef: RefObject<number>;
  /** counts the clicks and taps that gather the snow into the name (Christmas) */
  gatherRef: RefObject<number>;
  /** the hero: its data-hero follows the gathering (Christmas) */
  heroRef: RefObject<HTMLElement | null>;
  /** the name with its lines and buttons: a pointer resting on it, or the
   *  keyboard on its buttons, keeps the gathered name (Christmas) */
  blockRef: RefObject<HTMLElement | null>;
  onReady: () => void;
  onLost: () => void;
}

export default function HomeParticles({ nameRef, menuRef, hoverRef, gatherRef, heroRef, blockRef, onReady, onLost }: Props) {
  const api = useParticleApi();

  useEffect(() => {
    if (!api) return;
    const words = () => Array.from(menuRef.current?.querySelectorAll<HTMLElement>("[data-pword]") ?? []);
    // gatherings asked for before this registration are not replayed
    let gatherSeen = gatherRef.current;
    const showHero = (state: string) => {
      const el = heroRef.current;
      if (el && el.dataset.hero !== state) el.dataset.hero = state;
    };
    // The name is never lost for good: when the particles cannot carry it
    // (no WebGL2, a GPU context lost and not back within 3 s, a stage that
    // is not ready after 10 s) the hero shows its own copy ("fallback").
    // Should the particles come back, what it showed stays ("kept") until
    // the snow next forms the name: shown once, nothing goes again unasked.
    // (The root layout's script shows it too, should these scripts arrive
    // only after a long while: then it is kept from the start. Taking the
    // hero over here stands that script down.)
    const pre = heroRef.current?.dataset.hero;
    let fallback = pre === "fallback";
    let kept = pre === "kept";
    if (!pre) showHero("idle");
    let ready = false;
    // Only time in sight counts: a page in a background tab draws no frames,
    // so its particles cannot get ready there (stage.ts start()).
    let seenFor = 0;
    let seenSince = document.hidden ? -1 : performance.now();
    const inSight = (now: number) => seenFor + (seenSince >= 0 ? now - seenSince : 0);
    const onVisibility = () => {
      const now = performance.now();
      if (document.hidden) {
        if (seenSince >= 0) seenFor += now - seenSince;
        seenSince = -1;
      } else if (seenSince < 0) seenSince = now;
    };
    document.addEventListener("visibilitychange", onVisibility);
    let lostAt = -1;
    const watch = () => {
      if (fallback) return;
      const mode = api.mode();
      const seen = inSight(performance.now());
      if (mode === "fallback" || mode === "off" || (!ready && (lostAt >= 0 ? seen - lostAt > 3000 : seen > 10000))) {
        fallback = true;
        kept = false;
        showHero("fallback");
      }
    };
    const watchTimer = window.setInterval(watch, 500);
    const firstWatch = window.setTimeout(watch, 0);
    // (the snow taking over from shapes: see onFrame)
    let snowWas = false;
    let indexWas = false;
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
      // Christmas: heavy snow. Far flakes are small, dim and slow, near ones
      // larger and faster; the air sways them gently. A click gathers them
      // (see onFrame) instead of the intro, the ripple and the flash. (90 a
      // 10,000 px²: about 11,700 flakes on a laptop screen, 3,000 on a phone,
      // which every quality tier has particles for.)
      snow: {
        quiet: true,
        density: 90,
        size: 1.7,
        depth: 1,
        alpha: 0.85,
        sway: 8,
        fall: 200,
        parallax: 0.4,
        // (a breeze: a field wider than the screen, so the flakes drift
        // together instead of bunching into lanes)
        flow: [0.0005, 0.04, 28],
        glints: 0.1,
      },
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
        const inIndex = indexShowing(menuRef.current, f.h);
        f.setScene(inIndex ? 1 : 0);
        // Christmas: arriving from another page or theme, or coming back up
        // from the index, the snow takes over from the shapes that held the
        // particles and lies evenly at once, instead of falling as a curtain
        // where they were.
        if (f.snow && (!snowWas || (indexWas && !inIndex))) f.refill();
        snowWas = f.snow;
        indexWas = inIndex;
        const part = { partRadius: nameReach, partPush: namePush, partFloor: nameFloor };
        if (f.snow) {
          // Christmas: the name is snow, neither drawn in nor found with the
          // lens, until a click or tap gathers it (with reduced motion
          // nothing falls: the name stands formed and still).
          f.params(0, { reveal: f.reduced ? 1 : 0, lens: 0, sigma: f.reduced ? 0 : nameSigma, ...part });
          const asked = gatherRef.current;
          const r = nameRef.current?.getBoundingClientRect();
          if (asked !== gatherSeen && f.ready) {
            gatherSeen = asked;
            if (r && !inIndex) f.gather(0, r.left, r.right, GATHER_HOLD);
          }
          const block = blockRef.current;
          if (block && r && f.ready && !f.reduced && !inIndex) {
            const phase = f.gathered;
            const keys = keyFocus(block);
            if (keys && (phase === "none" || phase === "releasing")) {
              // Tabbing onto the hidden buttons gathers the name, so nothing
              // the keyboard is on goes unseen.
              f.gather(0, r.left, r.right, GATHER_HOLD);
            } else if (phase === "forming" || phase === "held") {
              // The name holds while a mouse or pen rests on it, its lines or
              // its buttons, or the keyboard is on them; its time starts over
              // once they move on.
              const b = block.getBoundingClientRect();
              const m = f.mouse;
              const over = m.present && !m.finger && m.x >= b.left && m.x <= b.right && m.y >= b.top && m.y <= b.bottom;
              if (over || keys) f.holdGather(GATHER_HOLD);
            }
          }
          // (what a fallback showed goes over to the snow once it holds the
          // name whole; with reduced motion the name stands formed anyway)
          if (kept && (f.reduced || f.gathered === "held")) kept = false;
          // (all of it shows at once with reduced motion: the name stands formed)
          if (!fallback && !kept) showHero(f.reduced ? "idle" : HERO[f.gathered]);
        } else {
          gatherSeen = gatherRef.current;
          kept = false;
          if (!fallback) showHero("idle");
          // Scrolling away blows the name apart before it regroups below.
          f.params(0, { reveal: 0.62 * (1 - clamp01(f.scrollY / (f.h * 0.55))), lens: 1, sigma: nameSigma, ...part });
        }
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
      onReady: () => {
        ready = true;
        lostAt = -1;
        // The particles are back, but the name and its lines the fallback
        // showed stay up (no fading out what was just read) until a click
        // or tap has the snow form the name: then the gathering takes over.
        if (fallback) {
          fallback = false;
          kept = true;
          showHero("kept");
        }
        onReady();
      },
      onLost: () => {
        ready = false;
        lostAt = inSight(performance.now());
        onLost();
      },
    });
    return () => {
      window.clearInterval(watchTimer);
      window.clearTimeout(firstWatch);
      document.removeEventListener("visibilitychange", onVisibility);
      unregister();
    };
  }, [api, nameRef, menuRef, hoverRef, gatherRef, heroRef, blockRef, onReady, onLost]);

  return null;
}
