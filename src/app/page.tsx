"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import ParticleHero from "@/components/ParticleHero";
import { useTheme } from "@/context/ThemeContext";

export default function Home() {
  const { theme, setTheme, isWhite } = useTheme();
  const nameRef = useRef<HTMLHeadingElement>(null);
  const [particlesReady, setParticlesReady] = useState(false);

  const ink = isWhite ? "#111" : "#ededed";
  const muted = isWhite ? "#4a4a4a" : "#a3a3a3";
  const quiet = isWhite ? "#6b6b6b" : "#7a7a7a";
  const rule = isWhite ? "#c4c4c4" : "#2e2e2e";

  return (
    <div
      className={`home-hero relative min-h-[calc(100svh-4rem)] flex items-center justify-center overflow-hidden transition-colors duration-500 ${
        isWhite ? "theme-white" : "theme-black"
      }`}
    >
      <ParticleHero targetRef={nameRef} theme={theme} onReady={() => setParticlesReady(true)} />

      <div className="relative z-10 w-full max-w-6xl pointer-events-none" style={{ paddingInline: "clamp(1.25rem, 4vw, 2.5rem)" }}>
        <div className="relative" style={{ padding: "clamp(2.5rem, 6vw, 5rem) clamp(1.25rem, 5vw, 4rem)" }}>
          {/* CAD corner markers */}
          {["top-0 left-0 border-t border-l", "top-0 right-0 border-t border-r", "bottom-0 left-0 border-b border-l", "bottom-0 right-0 border-b border-r"].map(
            (pos) => (
              <span
                key={pos}
                aria-hidden="true"
                className={`absolute w-8 h-8 md:w-10 md:h-10 transition-colors ${pos}`}
                style={{ borderColor: rule }}
              />
            )
          )}

          <h1
            ref={nameRef}
            className="font-sans font-bold leading-[0.95] tracking-[-0.02em] whitespace-nowrap transition-colors duration-700"
            style={{
              fontSize: "clamp(2.6rem, 10.5vw, 8.5rem)",
              color: particlesReady ? "transparent" : ink,
            }}
          >
            SUNGCHAN KO
          </h1>

          <p
            className="font-sans text-base md:text-xl font-medium tracking-[0.02em] animate-fadeIn"
            style={{ color: ink, marginTop: "clamp(1.25rem, 2.5vw, 2rem)", animationDelay: "1.1s", animationFillMode: "both" }}
          >
            Industrial Designer <span style={{ color: quiet }}>&amp;</span> Professor
          </p>
          <p
            className="font-sans text-sm md:text-[15px] leading-relaxed animate-fadeIn"
            style={{ color: muted, marginTop: "0.5rem", animationDelay: "1.25s", animationFillMode: "both" }}
          >
            Seoul National University of Science and Technology
            <span className="hidden sm:inline" style={{ color: quiet }}> · </span>
            <br className="sm:hidden" />
            Dept. of Industrial Design
          </p>

          <div
            className="flex flex-wrap items-center gap-3 pointer-events-auto animate-fadeIn"
            style={{ marginTop: "clamp(2rem, 4vw, 2.75rem)", animationDelay: "1.4s", animationFillMode: "both" }}
          >
            <Link
              href="/works"
              className="hero-cta group inline-flex items-center gap-3 text-sm font-medium tracking-[0.04em] transition-colors"
              style={{ padding: "0.8rem 1.25rem", background: ink, color: isWhite ? "#f5f5f5" : "#0a0a0a" }}
            >
              View works
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" className="transition-transform duration-200 group-hover:translate-x-1">
                <path d="M3 8h10m0 0L9 4m4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </Link>
            <Link
              href="/about"
              className="hero-cta inline-flex items-center text-sm font-medium tracking-[0.04em] border transition-colors"
              style={{ padding: "0.8rem 1.25rem", borderColor: rule, color: ink }}
            >
              About
            </Link>
          </div>
        </div>
      </div>

      {/* Interaction hint */}
      <p
        className="absolute bottom-6 left-6 md:left-10 z-20 font-sans text-xs animate-fadeIn"
        style={{ color: quiet, animationDelay: "2s", animationFillMode: "both" }}
      >
        <span className="hidden md:inline">Move to scatter · Click to send a pulse</span>
        <span className="md:hidden">Touch to scatter · Tap to pulse</span>
      </p>

      {/* Theme toggle */}
      <div className="absolute bottom-5 right-6 md:right-10 z-20 flex items-center gap-2" role="group" aria-label="Color theme">
        {(["black", "white"] as const).map((t) => {
          const active = theme === t;
          return (
            <button
              key={t}
              onClick={() => setTheme(t)}
              aria-pressed={active}
              aria-label={t === "black" ? "Dark theme" : "Light theme"}
              className="w-7 h-7 border transition-colors duration-300"
              style={{
                backgroundColor: t === "black" ? "#0a0a0a" : "#f0f0f0",
                borderColor: active ? "#8B5CF6" : isWhite ? "#bbb" : "#444",
                boxShadow: active ? "inset 0 0 0 2px " + (t === "black" ? "#0a0a0a" : "#f0f0f0") + ", inset 0 0 0 3px #8B5CF6" : "none",
              }}
            />
          );
        })}
      </div>
    </div>
  );
}
