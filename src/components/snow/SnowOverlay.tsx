"use client";

/**
 * Christmas theme: the snow in front of the page (the engine is snow.ts).
 *
 * One fixed canvas over the content, under the navigation and the Home
 * controls. It lives in the root layout, so the drift and any snowmen stay
 * while people move between pages; it steps aside on /sleev, a full-screen
 * microsite, and picks up where it was on the way back. The engine is only
 * loaded the first time the theme is switched on.
 */

import { useEffect, useRef, type CSSProperties } from "react";
import { usePathname } from "next/navigation";
import { useTheme } from "@/context/ThemeContext";
import type { SnowScene } from "./snow";

// Never re-rendered with other values, so React leaves the opacity and
// display the engine sets alone.
const CANVAS_STYLE: CSSProperties = {
  position: "fixed",
  inset: 0,
  width: "100%",
  height: "100%",
  pointerEvents: "none",
  zIndex: 15,
  display: "none",
  opacity: 0,
  filter: "none",
};

export default function SnowOverlay() {
  const { isSnow } = useTheme();
  const pathname = usePathname();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<SnowScene | null>(null);
  const aliveRef = useRef(false);
  const loadingRef = useRef(false);
  const reducedRef = useRef(false);
  /** what the scene should be doing, for when the engine finishes loading */
  const wantRef = useRef({ active: false, keep: false });

  const away = pathname === "/sleev" || pathname.startsWith("/sleev/");
  const active = isSnow && !away;

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      sceneRef.current?.dispose();
      sceneRef.current = null;
    };
  }, []);

  // The visit outlives a settings change: follow reduced motion live.
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => {
      reducedRef.current = mq.matches;
      sceneRef.current?.setReduced(mq.matches);
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    // Leaving for /sleev keeps the snow for the way back; switching the
    // theme off clears it.
    wantRef.current = { active, keep: isSnow };
    const scene = sceneRef.current;
    if (scene) {
      scene.setActive(active, isSnow);
      return;
    }
    // (hydration renders the server's theme, Christmas: a visitor in another
    // theme, already on <html>, does not load the engine for that moment)
    if (!active || loadingRef.current || !document.documentElement.classList.contains("theme-christmas")) return;
    loadingRef.current = true;
    import("./snow")
      .then(({ SnowScene }) => {
        loadingRef.current = false;
        const canvas = canvasRef.current;
        if (!aliveRef.current || !canvas || sceneRef.current) return;
        let s: SnowScene;
        try {
          s = new SnowScene(canvas);
        } catch (e) {
          if (process.env.NODE_ENV !== "production") console.error(e);
          return;
        }
        sceneRef.current = s;
        s.setReduced(reducedRef.current);
        if (process.env.NODE_ENV !== "production") (window as unknown as { __snow?: SnowScene }).__snow = s;
        s.setActive(wantRef.current.active, wantRef.current.keep);
      })
      .catch(() => {
        loadingRef.current = false;
      });
  }, [active, isSnow]);

  useEffect(() => {
    sceneRef.current?.routeChanged();
  }, [pathname]);

  return <canvas ref={canvasRef} className="snow-canvas" aria-hidden="true" style={CANVAS_STYLE} />;
}
