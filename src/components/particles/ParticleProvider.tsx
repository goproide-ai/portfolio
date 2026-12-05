"use client";

/**
 * Site-wide particle layer. One fixed canvas lives for the whole visit, so
 * particles carry over between pages and re-form into each page's shapes.
 * Pages register a configuration with useParticleApi().register(...).
 */

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import ParticleField from "@/components/ParticleField";
import { webgl2Supported } from "./engine";
import type { PageConfig, ParticleStage } from "./stage";

export interface ParticleApi {
  register(cfg: PageConfig): () => void;
  /** "gl" once the GPU stage runs; "fallback"/"off" when it never will */
  mode(): "pending" | "gl" | "fallback" | "off";
}

const Ctx = createContext<ParticleApi | null>(null);

export function useParticleApi() {
  return useContext(Ctx);
}

export function ParticleProvider({ children }: { children: ReactNode }) {
  const layerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const netRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<ParticleStage | null>(null);
  const currentRef = useRef<PageConfig | null>(null);
  const modeRef = useRef<"pending" | "gl" | "fallback" | "off">("pending");
  const clearTimer = useRef(0);
  const [mode, setMode] = useState<"pending" | "gl" | "fallback" | "off">("pending");
  const [fallbackHue, setFallbackHue] = useState(0.4);

  useEffect(() => {
    const q = new URLSearchParams(location.search).get("particles");
    const settle = (m: "gl" | "fallback" | "off") => {
      modeRef.current = m;
      setMode(m);
      // The first page registered before this effect ran (children's effects
      // run first), so hand its hue to the 2D field here.
      if (m === "fallback") setFallbackHue(currentRef.current?.hue ?? 0.4);
    };
    if (q === "off") {
      settle("off");
      return;
    }
    if (!webgl2Supported()) {
      settle("fallback");
      return;
    }
    let cancelled = false;
    let stage: ParticleStage | null = null;
    // A lost GPU context usually comes back within a moment; if it does not,
    // switch to the 2D field for the rest of the visit.
    const canvas = canvasRef.current;
    let lostTimer = 0;
    const onLost = () => {
      window.clearTimeout(lostTimer);
      lostTimer = window.setTimeout(() => {
        stage?.dispose();
        stage = null;
        stageRef.current = null;
        settle("fallback");
      }, 4000);
    };
    const onRestored = () => window.clearTimeout(lostTimer);
    canvas?.addEventListener("webglcontextlost", onLost);
    canvas?.addEventListener("webglcontextrestored", onRestored);
    import("./stage")
      .then(({ ParticleStage }) => {
        if (cancelled || !canvasRef.current || !netRef.current) return;
        try {
          stage = new ParticleStage(canvasRef.current, netRef.current);
        } catch (e) {
          if (process.env.NODE_ENV !== "production") console.error(e);
          settle("fallback");
          return;
        }
        stageRef.current = stage;
        if (currentRef.current) stage.setConfig(currentRef.current);
        settle("gl");
        if (process.env.NODE_ENV !== "production" || location.search.includes("pdebug")) {
          (window as unknown as { __particles?: ParticleStage }).__particles = stage;
        }
        requestAnimationFrame(() => {
          if (layerRef.current) layerRef.current.style.opacity = "1";
        });
      })
      .catch(() => settle("fallback"));
    return () => {
      cancelled = true;
      window.clearTimeout(clearTimer.current);
      window.clearTimeout(lostTimer);
      canvas?.removeEventListener("webglcontextlost", onLost);
      canvas?.removeEventListener("webglcontextrestored", onRestored);
      stage?.dispose();
      stageRef.current = null;
    };
  }, []);

  const api = useMemo<ParticleApi>(
    () => ({
      register(cfg) {
        currentRef.current = cfg;
        window.clearTimeout(clearTimer.current);
        stageRef.current?.setConfig(cfg);
        if (modeRef.current === "fallback") setFallbackHue(cfg.hue ?? 0.4);
        return () => {
          if (currentRef.current !== cfg) return;
          currentRef.current = null;
          // Give the next page a moment to register so particles morph
          // straight into its shapes instead of dissolving first.
          clearTimer.current = window.setTimeout(() => {
            if (!currentRef.current) stageRef.current?.setConfig(null);
          }, 180);
        };
      },
      mode: () => modeRef.current,
    }),
    []
  );

  return (
    <Ctx.Provider value={api}>
      {children}
      <div
        ref={layerRef}
        aria-hidden="true"
        className="particle-layer pointer-events-none fixed inset-0"
        style={{ zIndex: -1, opacity: 0, transition: "opacity 0.9s ease" }}
      >
        {(mode === "pending" || mode === "gl") && (
          <>
            <canvas ref={canvasRef} className="particle-canvas absolute inset-0 block h-full w-full" />
            <canvas ref={netRef} className="particle-canvas absolute inset-0 block h-full w-full" style={{ display: "none" }} />
          </>
        )}
        {mode === "fallback" && <FallbackField hue={fallbackHue} />}
      </div>
    </Ctx.Provider>
  );
}

function FallbackField({ hue }: { hue: number }) {
  // The Canvas 2D field from before, for browsers without WebGL2.
  useEffect(() => {
    const layer = document.querySelector<HTMLDivElement>(".particle-layer");
    if (layer) layer.style.opacity = "1";
  }, []);
  return <ParticleField pattern="grid" hue={hue} density={420} />;
}
