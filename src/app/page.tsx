"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import HomeParticles, { indexShowing } from "@/components/particles/scenes/HomeParticles";
import { useTheme } from "@/context/ThemeContext";
import { readCarolPreference, startCarol } from "@/components/carol/carol";

const INDEX = [
  { href: "/works", label: "WORKS", desc: "Selected industrial design · 2018–2026" },
  { href: "/about", label: "ABOUT", desc: "Profile, career, patents, awards" },
  { href: "/ai-design", label: "ACTIVITIES", desc: "AI design lectures, advisory & jury" },
  { href: "/sleev", label: "SLEEV", desc: "Arm-support wearable · Presidential Award" },
  { href: "/news", label: "NEWS", desc: "Press & media" },
  { href: "/contact", label: "CONTACT", desc: "Lectures, advisory, collaboration" },
];

// The page's colours follow the theme classes on <html> (globals.css, .home-page):
// the root layout's script sets those before the first paint, so the page the
// server sends shows the visitor's theme before React takes over.
const ink = "var(--home-ink)";
const muted = "var(--home-muted)";
const quiet = "var(--home-quiet)";
const rule = "var(--home-rule)";

/** Clicks on these do their own thing: they never gather the snow. */
const OWN_CLICK = "a, button, input, select, textarea, label, summary, [role=button]";

/** the carols have been offered once this visit (the first gathering starts them) */
let carolOffered = false;

export default function Home() {
  const { theme, setTheme, isWhite, isSnow } = useTheme();
  const nameRef = useRef<HTMLHeadingElement>(null);
  const menuRef = useRef<HTMLElement>(null);
  const hoverRef = useRef(-1);
  const gatherRef = useRef(0);
  const heroRef = useRef<HTMLDivElement>(null);
  const blockRef = useRef<HTMLDivElement>(null);
  const [particlesReady, setParticlesReady] = useState(false);
  const onReady = useCallback(() => setParticlesReady(true), []);
  const onLost = useCallback(() => setParticlesReady(false), []);

  // Christmas: a click or tap on the hero gathers the falling snow into the
  // name (HomeParticles). Nothing gathers under reduced motion, where the
  // name stands formed.
  const onHeroClick = useCallback(
    (e: MouseEvent<HTMLDivElement>) => {
      if (!isSnow || !particlesReady) return;
      if (e.target instanceof Element && e.target.closest(OWN_CLICK)) return;
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      // (scrolled on to the index, the particles carry its words: no name to gather)
      if (indexShowing(menuRef.current, window.innerHeight)) return;
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) return;
      gatherRef.current += 1;
      // The first gathering of the visit starts the carols, right here inside
      // the click (browsers only let sound start in a gesture), unless the
      // visitor switched them off with the nav toggle. Later ones leave the
      // music alone.
      if (!carolOffered) {
        carolOffered = true;
        if (readCarolPreference() !== "off") startCarol();
      }
    },
    [isSnow, particlesReady]
  );

  // Christmas: the hint and the theme chips come in a moment after the page
  // (data-intro, globals.css). Once they are in, a later switch to the snow
  // leaves them where they are.
  useEffect(() => {
    const id = window.setTimeout(() => heroRef.current?.removeAttribute("data-intro"), 3500);
    return () => window.clearTimeout(id);
  }, []);
  // ...and only for a visit that arrives in the snow: arriving in another
  // theme, or leaving the snow, they are in already and stay (a switch to
  // the snow must not hide the chip just pressed, nor restart the hint).
  useEffect(() => {
    if (!document.documentElement.classList.contains("theme-christmas")) heroRef.current?.removeAttribute("data-intro");
  }, [theme]);

  return (
    <>
    <HomeParticles
      nameRef={nameRef}
      menuRef={menuRef}
      hoverRef={hoverRef}
      gatherRef={gatherRef}
      heroRef={heroRef}
      blockRef={blockRef}
      onReady={onReady}
      onLost={onLost}
    />
    {/* (data-nosnow: on the hero a press gathers the snow, so the snow overlay's
        own press games, the snowball and the flurry, stay out of it)
        Christmas: until the snow forms the name, the hero shows the snow alone.
        globals.css hides the name, its lines, buttons and corner marks from the
        first paint, keyed on the theme class on <html> and on data-hero, which
        HomeParticles sets from the gathering (none until then). They stay in
        the page for search engines, screen readers and the keyboard.
        (suppressHydrationWarning: should this page's scripts arrive late, the
        root layout's script may have set data-hero by then; React leaves it be) */}
    <div
      ref={heroRef}
      suppressHydrationWarning
      className={`home-page home-hero relative min-h-[calc(100svh-4rem)] flex items-center justify-center overflow-hidden transition-colors duration-500 ${
        isWhite ? "theme-white" : "theme-black"
      }`}
      data-nosnow=""
      data-intro=""
      onClick={onHeroClick}
    >

      <div className="relative z-10 w-full max-w-6xl pointer-events-none" style={{ paddingInline: "clamp(1.25rem, 4vw, 2.5rem)" }}>
        <div ref={blockRef} className="relative" style={{ padding: "clamp(2.5rem, 6vw, 5rem) clamp(1.25rem, 5vw, 4rem)" }}>
          {/* CAD corner markers */}
          {["top-0 left-0 border-t border-l", "top-0 right-0 border-t border-r", "bottom-0 left-0 border-b border-l", "bottom-0 right-0 border-b border-r"].map(
            (pos) => (
              <span
                key={pos}
                aria-hidden="true"
                className={`hero-reveal absolute w-8 h-8 md:w-10 md:h-10 transition-colors ${pos}`}
                style={{ borderColor: rule, "--reveal-at": "0.05s" } as CSSProperties}
              />
            )
          )}

          <h1
            ref={nameRef}
            className="hero-name font-sans font-bold leading-[0.95] tracking-[-0.02em] whitespace-nowrap transition-colors duration-700"
            style={{
              fontSize: "clamp(2.6rem, 10.5vw, 8.5rem)",
              color: particlesReady ? "transparent" : ink,
            }}
          >
            SUNGCHAN KO
          </h1>

          <p
            className="hero-reveal font-sans text-base md:text-xl font-medium tracking-[0.02em] animate-fadeIn"
            style={{ color: ink, marginTop: "clamp(1.25rem, 2.5vw, 2rem)", animationDelay: "1.1s", animationFillMode: "both", "--reveal-at": "0.15s" } as CSSProperties}
          >
            Industrial Designer <span style={{ color: quiet }}>&amp;</span> Professor
          </p>
          <p
            className="hero-reveal font-sans text-sm md:text-[15px] leading-relaxed animate-fadeIn"
            style={{ color: muted, marginTop: "0.5rem", animationDelay: "1.25s", animationFillMode: "both", "--reveal-at": "0.25s" } as CSSProperties}
          >
            Seoul National University of Science and Technology
            <span className="hidden sm:inline" style={{ color: quiet }}> · </span>
            <br className="sm:hidden" />
            Dept. of Industrial Design
          </p>

          <div
            className="hero-reveal flex flex-wrap items-center gap-3 pointer-events-auto animate-fadeIn"
            style={{ marginTop: "clamp(2rem, 4vw, 2.75rem)", animationDelay: "1.4s", animationFillMode: "both", "--reveal-at": "0.35s" } as CSSProperties}
          >
            <Link
              href="/works"
              className="hero-cta group inline-flex items-center gap-3 text-sm font-medium tracking-[0.04em] transition-colors"
              style={{ padding: "0.8rem 1.25rem", background: ink, color: "var(--home-on-ink)" }}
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

      {/* Interaction hint and theme toggle share the bottom row: the hint
          takes the width the toggle leaves, whatever the number of buttons. */}
      <div className="pointer-events-none absolute inset-x-6 bottom-5 md:inset-x-10 z-20 flex items-end justify-between gap-4">
        {/* (globals.css shows the hint of the theme on <html>, which is right
            from the first paint, and lifts it above the drift in the snow) */}
        <p
          className="home-hint min-w-0 font-sans text-xs leading-5 animate-fadeIn transition-[margin] duration-500 motion-reduce:transition-none"
          style={{ color: quiet, animationDelay: "2s", animationFillMode: "both" }}
        >
          {/* A click or tap gathers the snow, so the hint follows the pointer, not
              the width. Under reduced motion nothing falls: the name stands
              formed, and only the index is left to find. */}
          {/* (where the particles cannot carry the name, data-hero="fallback",
              nothing gathers either: globals.css leaves the index part only) */}
          <span className="home-hint-snow">
            <span className="home-hint-gather motion-reduce:hidden">
              <span className="hidden pointer-fine:inline">Click to gather the snow into a name · Scroll for the index</span>
              <span className="pointer-fine:hidden">Tap to gather the snow · Scroll for the index</span>
            </span>
            <span className="home-hint-index hidden motion-reduce:inline">Scroll for the index</span>
          </span>
          <span className="home-hint-plain">
            {/* Clicking assembles nothing under reduced motion, so that part goes there. */}
            <span className="hidden pointer-fine:inline">
              {/* (Nor does the name part under reduced motion: there the lens only focuses it.) */}
              <span className="motion-reduce:hidden">Sweep through the name · Click to assemble</span>
              <span className="hidden motion-reduce:inline">Move to bring the name into focus</span> · Scroll for the index
            </span>
            <span className="pointer-fine:hidden">
              Touch to focus<span className="motion-reduce:hidden"> · Tap to assemble</span> · Scroll for the index
            </span>
          </span>
        </p>

        {/* Theme toggle (globals.css shows it at once when the keyboard is on it
            before it has come in; from then on it stays) */}
        <div
          className="home-chips pointer-events-auto flex shrink-0 items-center gap-2"
          role="group"
          aria-label="Color theme"
          onFocus={() => heroRef.current?.removeAttribute("data-intro")}
        >
          {(["black", "white", "christmas"] as const).map((t) => {
            const active = theme === t;
            const bg = t === "black" ? "#0a0a0a" : t === "white" ? "#f0f0f0" : "#0e1c36";
            return (
              <button
                key={t}
                onClick={() => {
                  setTheme(t);
                  // Carols may only start inside a click, so the Christmas button starts them right here
                  // (unless the visitor switched them off with the nav toggle).
                  if (t === "christmas" && readCarolPreference() !== "off") startCarol();
                }}
                aria-pressed={active}
                aria-label={t === "black" ? "Dark theme" : t === "white" ? "Light theme" : "Christmas theme (snow)"}
                title={t === "christmas" ? "Christmas" : undefined}
                // (globals.css rings the chip of the theme on <html>)
                data-chip={t}
                className="theme-chip group flex w-7 h-7 items-center justify-center border transition-colors duration-300"
                style={{ backgroundColor: bg, "--chip-bg": bg } as CSSProperties}
              >
                {t === "christmas" && (
                  <svg
                    viewBox="0 0 24 24"
                    width="14"
                    height="14"
                    aria-hidden="true"
                    className="transition-transform duration-700 ease-out group-hover:rotate-[60deg] motion-reduce:transition-none"
                    fill="none"
                    stroke="#eaf2ff"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  >
                    <path d="M12 2v20M3.34 7l17.32 10M3.34 17 20.66 7" />
                    <path d="M9.5 3.5 12 6l2.5-2.5M9.5 20.5 12 18l2.5 2.5M3.3 10.6l3.4-.9-.9-3.4M20.7 13.4l-3.4.9.9 3.4M3.3 13.4l3.4.9-.9 3.4M20.7 10.6l-3.4-.9.9-3.4" />
                  </svg>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>

    {/* Index: the name's particles regroup into these words */}
    <section
      ref={menuRef}
      aria-label="Site index"
      className={`home-page relative min-h-[100svh] flex items-center ${isWhite ? "theme-white" : "theme-black"}`}
      style={{ paddingBlock: "clamp(4rem, 10vh, 7rem)" }}
    >
      <div className="w-full max-w-6xl mx-auto" style={{ paddingInline: "clamp(1.25rem, 4vw, 2.5rem)" }}>
        <p className="font-mono text-xs tracking-[0.3em] uppercase" style={{ color: quiet }}>
          Index
        </p>
        <ul className="mt-6 border-b" style={{ borderColor: rule }}>
          {INDEX.map((m, i) => (
            <li key={m.href} className="border-t" style={{ borderColor: rule }}>
              <Link
                href={m.href}
                onPointerEnter={() => (hoverRef.current = i)}
                onPointerLeave={() => (hoverRef.current = -1)}
                onFocus={() => (hoverRef.current = i)}
                onBlur={() => (hoverRef.current = -1)}
                className="group grid grid-cols-[2.25rem_1fr] md:grid-cols-[3.5rem_1fr_auto] items-baseline gap-x-3 md:gap-x-6 py-2 md:py-3"
              >
                <span className="font-mono text-xs md:text-sm" style={{ color: quiet }}>
                  {String(i + 1).padStart(2, "0")}
                </span>
                <span
                  data-pword={i}
                  className="font-sans font-bold leading-[1] tracking-[-0.02em] transition-colors duration-700"
                  style={{
                    fontSize: "clamp(2.5rem, 8.4vw, 7rem)",
                    color: particlesReady ? "transparent" : ink,
                    WebkitTextStroke: particlesReady ? `1px ${isWhite ? "rgba(0,0,0,0.14)" : "rgba(255,255,255,0.12)"}` : undefined,
                  }}
                >
                  {m.label}
                </span>
                <span className="col-start-2 md:col-start-3 text-sm md:text-[15px] md:text-right pb-1 transition-colors group-hover:text-[#a78bfa]" style={{ color: muted }}>
                  {m.desc}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
    </>
  );
}
