"use client";

/**
 * Contact: loose particles drift over a fine web that covers the whole
 * background, and settle into the email address itself. The page does not
 * follow a mouse (orbit rings round the cursor, and the web parting round
 * them and lighting up along its way, made it stutter on desktops): it runs
 * as on a touch screen, where a finger still draws them for a moment.
 */

import { useEffect } from "react";
import { useParticleApi } from "../ParticleProvider";
import { maskPart, textMask } from "../shapes";

const EMAIL = "sungchan@seoultech.ac.kr";

export default function ContactParticles() {
  const api = useParticleApi();

  useEffect(() => {
    if (!api) return;
    let hoverEmail = false;
    const over = (e: PointerEvent) => {
      hoverEmail = !!(e.target as Element | null)?.closest?.("[data-pemail]");
    };
    document.addEventListener("pointerover", over, { passive: true });
    let ghosted = "";
    let wanted = -1;
    let since = 0;
    // Only with a mouse (or trackpad) may the particles take over the
    // address: on touch screens and for keyboard visitors the real text
    // stays visible.
    const finePointer = matchMedia("(hover: hover) and (pointer: fine)");

    const unregister = api.register({
      key: "contact",
      layer: "back",
      hue: 0.3,
      mouseMode: 2,
      mouseRadius: 190,
      flow: [0.0016, 0.07, 170],
      size: 1.45,
      streak: 0.03,
      freeAlpha: 0.42,
      shapeAlpha: 0.8,
      lens: 180,
      memory: 0.8,
      wander: false,
      clickFlash: true,
      web: true,
      cursor: false,
      scenes: [
        { id: "orbit", reveal: 0, lens: 0, sigma: 0, sharpen: 0, parts: () => [] },
        {
          id: "email",
          reveal: 0.95,
          lens: 1,
          sigma: 0,
          sharpen: 0,
          parts: ({ w, h }) => {
            // Centre the address on the real email button's row. Narrow
            // screens break it after the "@" so the letters stay large
            // enough to read in particles.
            const btn = document.querySelector("[data-pemail]")?.getBoundingClientRect();
            // (The event view has no address to spell.)
            if (!btn) return [];
            const cy = btn.top + btn.height / 2;
            const split = w < 700;
            const bh = split ? Math.min(h * 0.24, w * 0.3) : Math.min(h * 0.2, w * 0.075);
            const box = { x: w * 0.04, y: cy - bh / 2 + window.scrollY, w: w * 0.92, h: bh };
            const at = EMAIL.indexOf("@") + 1;
            const lines = split ? [EMAIL.slice(0, at), EMAIL.slice(at)] : [EMAIL];
            return [maskPart(textMask(lines, box, { weight: 700, max: 150, lineHeight: 1.02 }), 2, 1, 0.72)];
          },
        },
      ],
      onLost: () => {
        ghosted = "0";
        document.querySelectorAll<HTMLElement>("[data-pemail]").forEach((el) => (el.dataset.pghost = "0"));
      },
      onFrame: (f) => {
        const m = f.mouse;
        const idleGather = m.present ? m.idle > 2.2 : f.t > 1.6;
        const hasEmail = !!document.querySelector("[data-pemail]");
        const want = hasEmail && (hoverEmail || idleGather) ? 1 : 0;
        f.setScene(want);
        if (want !== wanted) {
          wanted = want;
          since = f.t;
        }
        // Once the particles have mostly spelled the address, the real
        // (small) one fades out beneath them; it is still there to click and
        // copy, and returns the moment the particles leave.
        // (the mouse is not followed here, so it is never "present")
        const resting = finePointer.matches && !m.touch;
        const ghost = f.ready && want === 1 && resting && f.t - since > 1.1 && !f.reduced ? "1" : "0";
        if (ghost !== ghosted) {
          ghosted = ghost;
          document.querySelectorAll<HTMLElement>("[data-pemail]").forEach((el) => (el.dataset.pghost = ghost));
        }
      },
    });

    return () => {
      unregister();
      document.removeEventListener("pointerover", over);
      document.querySelectorAll<HTMLElement>("[data-pemail]").forEach((el) => delete el.dataset.pghost);
    };
  }, [api]);

  return null;
}
