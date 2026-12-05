"use client";

/**
 * About: a particle portrait that hangs faintly in the nebula and comes into
 * focus under the cursor lens, then a background that changes with the
 * section in view: career timeline, CES, patent counts (11 · 14), a trophy
 * and a microphone.
 */

import { useEffect } from "react";
import { useParticleApi } from "../ParticleProvider";
import { aspectBox, activeAnchor, stageBox } from "../layout";
import { imageMask, loadImage, maskPart, micMask, optimizedSrc, textMask, timelineMask, trophyMask, MONO } from "../shapes";

const ANCHORS = ["portrait", "timeline", "ces", "patents", "awards", "service"];

export default function AboutParticles() {
  const api = useParticleApi();

  useEffect(() => {
    if (!api) return;
    const anchors = () => ANCHORS.map((k) => document.querySelector(`[data-pscene="${k}"]`));

    return api.register({
      key: "about",
      layer: "back",
      hue: 0.1,
      mouseMode: 0,
      flow: [0.0015, 0.06, 170],
      size: 1.4,
      freeAlpha: 0.34,
      shapeAlpha: 0.62,
      lens: 210,
      memory: 1.3,
      wander: true,
      // About is mostly copy: the section shapes stay half-formed in the
      // nebula and sharpen under the lens, so they never out-shout the text.
      scenes: [
        {
          id: "portrait",
          // Never zero: a portrait that existed only inside the lens showed
          // up as a cut-out disc of a face, which read as a glitch.
          reveal: 0.3,
          lens: 1,
          sigma: 2,
          sharpen: 1,
          parts: async ({ w, h, mobile, light }) => {
            // Light particles trace the bright face of the dark photo; dark
            // ink on the white theme traces the dark features of the photo
            // on white instead (the same photo the page shows), so the
            // portrait never turns into a negative.
            const img = await loadImage(optimizedSrc(light ? "/pptx/profile_white.jpg" : "/pptx/profile_dark.jpg", 750));
            const box = aspectBox(stageBox(w, h, mobile, { left: 0.5, top: 0.09, bottom: 0.02 }), img.naturalWidth / img.naturalHeight);
            return [maskPart(imageMask(img, box, { fit: "contain", edge: 1, fill: 0.75, floor: 0.1, gamma: 0.6, invert: light, feather: 0.12 }, 0.5), 1, 1, 0.74)];
          },
        },
        {
          id: "timeline",
          reveal: 0.28,
          lens: 1,
          sigma: 3,
          sharpen: 1,
          parts: ({ w, h, mobile }) => {
            const box = mobile || w < 900 ? { x: w * 0.04, y: h * 0.3, w: w * 0.92, h: h * 0.34 } : { x: w * 0.1, y: h * 0.28, w: w * 0.8, h: h * 0.42 };
            return [maskPart(timelineMask(box), 1, 1, 0.55)];
          },
        },
        {
          id: "ces",
          reveal: 0.26,
          lens: 1,
          sigma: 3,
          sharpen: 1,
          parts: ({ w, h, mobile }) => {
            const b = stageBox(w, h, mobile, { left: 0.46, top: 0.18, bottom: 0.18 });
            const big = { x: b.x, y: b.y, w: b.w, h: b.h * 0.72 };
            const small = { x: b.x, y: b.y + b.h * 0.76, w: b.w, h: b.h * 0.16 };
            return [
              maskPart(textMask(["CES"], big, { weight: 800, max: 420 }), 1, 1, 0.48),
              maskPart(textMask(["2018 · 2019 · 2020 · 2021 · 2022"], small, { family: MONO, weight: 600, max: 40 }), 1, 2, 0.1),
            ];
          },
        },
        {
          id: "patents",
          reveal: 0.26,
          lens: 1,
          sigma: 3,
          sharpen: 1,
          parts: ({ w, h, mobile }) => {
            const narrow = mobile || w < 900;
            const b = narrow ? { x: w * 0.04, y: h * 0.2, w: w * 0.92, h: h * 0.56 } : { x: w * 0.12, y: h * 0.2, w: w * 0.76, h: h * 0.6 };
            const half = b.w / 2;
            const numH = b.h * 0.78;
            return [
              maskPart(textMask(["11"], { x: b.x, y: b.y, w: half * 0.94, h: numH }, { weight: 800, max: 520 }), 1, 1, 0.28),
              maskPart(textMask(["14"], { x: b.x + half * 1.06, y: b.y, w: half * 0.94, h: numH }, { weight: 800, max: 520 }), 1, 2, 0.28),
            ];
          },
        },
        {
          id: "trophy",
          reveal: 0.32,
          lens: 1,
          sigma: 2,
          sharpen: 1,
          parts: ({ w, h, mobile }) => [maskPart(trophyMask(aspectBox(stageBox(w, h, mobile, { left: 0.5, top: 0.12, bottom: 0.08 }), 1)), 1, 1, 0.6)],
        },
        {
          id: "mic",
          reveal: 0.28,
          lens: 1,
          sigma: 2,
          sharpen: 1,
          parts: ({ w, h, mobile }) => [maskPart(micMask(aspectBox(stageBox(w, h, mobile, { left: 0.5, top: 0.12, bottom: 0.08 }), 1)), 1, 1, 0.55)],
        },
      ],
      onFrame: (f) => {
        f.setScene(activeAnchor(anchors(), f.h, 0.5));
      },
    });
  }, [api]);

  return null;
}
