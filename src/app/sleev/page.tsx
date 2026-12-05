"use client";

import { useEffect, useRef } from "react";
import SleevGlow from "@/components/SleevGlow";
import { useSleevMusic } from "@/components/sleevMusic";
import { useParticleApi } from "@/components/particles/ParticleProvider";

export default function SleevPage() {
  const frameRef = useRef<HTMLIFrameElement>(null);
  useSleevMusic(frameRef);

  // No particles on this page: its photographs make any of them read as dust.
  // An empty field still has to be registered, or the stage would fill the
  // ambient one behind the frame.
  const particles = useParticleApi();
  useEffect(
    () =>
      particles?.register({
        key: "sleev",
        layer: "back",
        population: 0,
        scenes: [],
        wander: false,
        clickFlash: false,
        clickStrength: 0,
      }),
    [particles]
  );

  useEffect(() => {
    // Override nav style for Sleev page — beige translucent
    const nav = document.querySelector("nav");
    if (nav) {
      nav.dataset.originalBg = nav.style.cssText;
      nav.style.cssText =
        "background: rgba(239, 236, 228, 0.55) !important; backdrop-filter: blur(20px) !important; border-bottom: 1px solid rgba(200, 195, 180, 0.2) !important;";
      // Change text colors (not the carol toggle's: it inks itself for this page and keeps its hover)
      const links = nav.querySelectorAll("a, span, button:not([data-carol-toggle])");
      links.forEach((el) => {
        const htmlEl = el as HTMLElement;
        htmlEl.dataset.originalColor = htmlEl.style.color;
        if (!htmlEl.classList.contains("gradient-text")) {
          htmlEl.style.color = "#4a4a46";
        }
      });
      // Hamburger lines
      const bars = nav.querySelectorAll("button span");
      bars.forEach((b) => {
        (b as HTMLElement).style.backgroundColor = "#4a4a46";
      });
    }
    return () => {
      if (nav) {
        nav.style.cssText = "";
        const links = nav.querySelectorAll("a, span, button:not([data-carol-toggle])");
        links.forEach((el) => {
          const htmlEl = el as HTMLElement;
          htmlEl.style.color = "";
        });
        const bars = nav.querySelectorAll("button span");
        bars.forEach((b) => {
          (b as HTMLElement).style.backgroundColor = "";
        });
      }
    };
  }, []);

  return (
    <div className="w-full" style={{ marginTop: "-64px" }}>
      <SleevGlow frameRef={frameRef} />
      <iframe
        ref={frameRef}
        src="/sleev/index.html"
        className="w-full border-0"
        style={{ height: "100vh", minHeight: "100vh" }}
        title="Sleev — Arm Support Robot"
        allowFullScreen
      />
    </div>
  );
}
