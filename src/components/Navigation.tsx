"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useTheme } from "@/context/ThemeContext";
import { stopCarol, toggleCarol, useCarol } from "@/components/carol/carol";

const navItems = [
  { href: "/", label: "Home" },
  { href: "/about", label: "About" },
  { href: "/works", label: "Works" },
  { href: "/ai-design", label: "Activities" },
  { href: "/sleev", label: "Sleev" },
  { href: "/news", label: "News" },
  { href: "/contact", label: "Contact" },
];

/**
 * The carol toggle's bars bounce while music plays and hold still under
 * reduced motion. React hoists this into <head> once, however many toggles
 * are mounted.
 */
const CAROL_CSS = `
@keyframes carol-bar { 0%, 100% { transform: scaleY(0.3); } 50% { transform: scaleY(1); } }
.carol-bar { transform-box: fill-box; transform-origin: 50% 100%; transform: scaleY(0.25); transition: transform 0.3s ease; }
.carol-toggle[aria-pressed="true"] .carol-bar { animation: carol-bar 0.9s ease-in-out infinite; }
.carol-toggle[aria-pressed="true"] .carol-bar:nth-child(2) { animation-duration: 0.66s; animation-delay: -0.2s; }
.carol-toggle[aria-pressed="true"] .carol-bar:nth-child(3) { animation-duration: 1.1s; animation-delay: -0.45s; }
@media (prefers-reduced-motion: reduce) {
  .carol-toggle[aria-pressed="true"] .carol-bar { animation: none; transform: scaleY(0.7); }
  .carol-toggle[aria-pressed="true"] .carol-bar:nth-child(2) { transform: scaleY(1); }
  .carol-toggle[aria-pressed="true"] .carol-bar:nth-child(3) { transform: scaleY(0.5); }
}
`;

/**
 * Plays or stops the Christmas carols (shown only in the Christmas theme:
 * globals.css hides it in the others, from the first paint on).
 * The Sleev page lays a light nav over its page, so there the toggle takes
 * that page's dark ink instead of the usual grey and white. (That page
 * inks the rest of the nav inline; data-carol-toggle keeps it off the
 * toggle, whose hover would otherwise stop working.)
 */
function CarolToggle({ onSleev }: { onSleev: boolean }) {
  const { playing, title, supported } = useCarol();
  if (!supported) return null;
  const ink = onSleev ? "text-[#4a4a46] hover:text-[#1d1d1b]" : playing ? "text-white" : "text-[#999] hover:text-white";
  return (
    <button
      type="button"
      onClick={toggleCarol}
      data-carol-toggle=""
      aria-label="Christmas carol"
      aria-pressed={playing}
      title={playing ? `Now playing: ${title || "Jingle Bells"} (public-domain carol) - click to stop` : "Play Christmas carols"}
      className={`carol-toggle inline-flex h-7 w-7 shrink-0 items-center justify-center gap-[3px] rounded-sm transition-colors ${ink}`}
    >
      <style href="carol-toggle" precedence="medium">
        {CAROL_CSS}
      </style>
      {/* an eighth note; dimmed and struck through while the music is off */}
      <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" className="shrink-0 overflow-visible">
        <g fill="currentColor" opacity={playing ? 1 : 0.55}>
          <ellipse cx="5.4" cy="12.3" rx="2.75" ry="2.05" transform="rotate(-22 5.4 12.3)" />
          <path d="M7.4 12.2V1.6h1.4c.25 1.65 1.15 2.6 2.35 3.4 1.1.75 1.7 1.8 1.45 3.1-.1.55-.35 1.05-.75 1.45.15-.5.2-1 .1-1.5-.25-1.15-1.05-1.85-2.2-2.35-.4-.15-.75-.35-1-.55v7.05z" />
        </g>
        {!playing && <path d="M1.5 1.5 14.5 14.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />}
      </svg>
      {/* three level bars, drawn in SVG rather than spans: the Sleev page paints every span in the nav */}
      <svg viewBox="0 0 9 10" width="9" height="10" aria-hidden="true" className={`shrink-0 overflow-visible transition-opacity ${playing ? "" : "opacity-40"}`}>
        <rect className="carol-bar" x="0" width="2" height="10" rx="1" fill="currentColor" />
        <rect className="carol-bar" x="3.5" width="2" height="10" rx="1" fill="currentColor" />
        <rect className="carol-bar" x="7" width="2" height="10" rx="1" fill="currentColor" />
      </svg>
    </button>
  );
}

export default function Navigation() {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const { isSnow } = useTheme();
  const onSleev = pathname === "/sleev";

  // Leaving the Christmas theme ends the carols and closes their AudioContext.
  // (Navigation lives in the root layout, so moving between pages keeps them playing.)
  useEffect(() => {
    if (!isSnow) stopCarol({ close: true });
  }, [isSnow]);

  return (
    <nav className="fixed top-0 left-0 right-0 z-50 bg-[#0a0a0a]/80 backdrop-blur-md border-b border-[#1a1a1a]">
      <div className="h-16 flex items-center justify-between" style={{ paddingLeft: "clamp(1.5rem, 4vw, 3rem)", paddingRight: "clamp(1rem, 3.5vw, 3rem)" }}>
        <Link href="/" className="font-mono text-sm tracking-[0.3em] text-[#999] hover:text-white transition-colors">
          SUNGCHAN KO
        </Link>

        {/* Desktop Nav (768 px is already full: in the Christmas theme the links
            close up a little there to make room for the carol toggle; globals.css
            keys that to the theme on <html>, so the first paint has it right) */}
        <div className="nav-links hidden md:flex items-center gap-8">
          {navItems.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`transition-all relative ${
                item.href === "/busan-is-good"
                  ? "opacity-80 hover:opacity-100"
                  : `text-xs tracking-[0.15em] uppercase transition-colors ${
                      pathname === item.href
                        ? "text-white"
                        : "text-[#999] hover:text-[#999]"
                    }`
              }`}
            >
              {item.href === "/busan-is-good" ? (
                <Image src="/pptx/busan_logo.png" alt="BUSAN IS GOOD" width={100} height={28} className="h-5 w-auto" />
              ) : (
                item.label
              )}
              {pathname === item.href && (
                <span className="absolute -bottom-1 left-0 w-full h-[1px] bg-gradient-to-r from-[#8B5CF6] to-[#38BDF8]" />
              )}
            </Link>
          ))}
          <CarolToggle onSleev={onSleev} />
        </div>

        {/* Mobile: the carol toggle sits just left of the hamburger */}
        <div className="md:hidden flex items-center">
          <CarolToggle onSleev={onSleev} />
          <button
            className="md:hidden flex flex-col items-center justify-center gap-1.5 p-3"
            onClick={() => setMobileOpen(!mobileOpen)}
            aria-label="Toggle menu"
          >
            <span className={`w-5 h-[1px] bg-[#999] transition-transform ${mobileOpen ? "rotate-45 translate-y-[4px]" : ""}`} />
            <span className={`w-5 h-[1px] bg-[#999] transition-opacity ${mobileOpen ? "opacity-0" : ""}`} />
            <span className={`w-5 h-[1px] bg-[#999] transition-transform ${mobileOpen ? "-rotate-45 -translate-y-[4px]" : ""}`} />
          </button>
        </div>
      </div>

      {/* Mobile menu */}
      {mobileOpen && (
        <div
          className="md:hidden bg-[#0a0a0a]/95 backdrop-blur-md border-b border-[#1a1a1a] animate-fadeIn overflow-y-auto overscroll-contain"
          style={{ maxHeight: "calc(100vh - 4rem)", WebkitOverflowScrolling: "touch" }}
        >
          <div className="px-6 py-6 flex flex-col gap-5">
            {navItems.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={`text-sm tracking-[0.15em] uppercase transition-colors py-1 ${
                  pathname === item.href ? "text-white" : "text-[#999]"
                }`}
              >
                {item.href === "/busan-is-good" ? (
                  <Image src="/pptx/busan_logo.png" alt="BUSAN IS GOOD" width={100} height={28} className="h-5 w-auto" />
                ) : (
                  item.label
                )}
              </Link>
            ))}
          </div>
        </div>
      )}
    </nav>
  );
}
