"use client";

import { useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { getCarolSnapshot, readCarolPreference, startCarol, stopCarol } from "@/components/carol/carol";

/** The video id of a youtu.be or youtube.com link (watch, shorts, embed, live), or null. */
export function youTubeId(url: string): string | null {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^(www|m)\./, "");
    if (host === "youtu.be") return u.pathname.split("/")[1] || null;
    if (host === "youtube.com" || host === "youtube-nocookie.com") {
      if (u.pathname === "/watch") return u.searchParams.get("v");
      return /^\/(?:shorts|embed|live)\/([\w-]+)/.exec(u.pathname)?.[1] ?? null;
    }
  } catch {
    // not a URL
  }
  return null;
}

/**
 * A YouTube video played on the page itself: only the player, in a window
 * over the dimmed page (no YouTube page around it). The close button, Esc or
 * a click beside the video closes it, and the keyboard goes back to what
 * opened it; the page behind can be neither scrolled nor reached meanwhile.
 * Carols playing (Christmas theme) fade out while it is open and come back
 * when it closes.
 */
export default function VideoModal({ id, title, onClose }: { id: string; title: string; onClose: () => void }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const carolWasOn = useRef(false);

  // (inside the click or key press that closes it: carols may only start in one)
  const close = useCallback(() => {
    if (carolWasOn.current && readCarolPreference() !== "off") startCarol();
    carolWasOn.current = false;
    onClose();
  }, [onClose]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const opener = document.activeElement as HTMLElement | null;
    carolWasOn.current = getCarolSnapshot().playing;
    if (carolWasOn.current) stopCarol();

    // the rest of the page sits out until it closes: no focus, no screen reader, no scrolling
    const others = Array.from(document.body.children).filter((el) => el !== root && !el.hasAttribute("inert"));
    others.forEach((el) => el.setAttribute("inert", ""));
    const html = document.documentElement;
    const overflow = html.style.overflow;
    html.style.overflow = "hidden";
    closeRef.current?.focus();

    return () => {
      others.forEach((el) => el.removeAttribute("inert"));
      html.style.overflow = overflow;
      opener?.focus?.({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [close]);

  return createPortal(
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm sm:p-8"
      style={{ animation: "fadeIn 0.2s ease-out" }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="relative w-full" style={{ maxWidth: "min(1280px, calc((100vh - 8rem) * 16 / 9))" }}>
        <button
          ref={closeRef}
          type="button"
          onClick={close}
          aria-label="영상 닫기"
          className="absolute -top-12 right-0 flex h-10 w-10 items-center justify-center text-2xl leading-none text-[#ddd] transition-colors hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#a78bfa]"
        >
          <span aria-hidden="true">✕</span>
        </button>
        <div className="relative aspect-video w-full overflow-hidden bg-black shadow-2xl">
          <iframe
            className="absolute inset-0 h-full w-full"
            src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0&playsinline=1`}
            title={title}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </div>
      </div>
    </div>,
    document.body,
  );
}
