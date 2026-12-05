"use client";

import { useEffect, useRef } from "react";
import SleevParticles from "@/components/particles/scenes/SleevParticles";

export default function SleevPage() {
  const frameRef = useRef<HTMLIFrameElement>(null);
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
      <SleevParticles frameRef={frameRef} />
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
