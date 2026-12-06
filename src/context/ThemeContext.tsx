"use client";
import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";

/** "christmas" is a dark theme (night navy) with falling snow. */
export type Theme = "black" | "white" | "christmas";
interface ThemeCtx { theme: Theme; setTheme: (t: Theme) => void; isWhite: boolean; isSnow: boolean }

/** The theme of a first visit, and the one the server renders. */
const DEFAULT_THEME: Theme = "christmas";

/**
 * Where the visitor's choice is kept. The key changed when Christmas became
 * the default (the old "portfolio-theme" entry is left alone), so a returning
 * visitor lands in Christmas once, and what they pick from then on sticks.
 * The script in the root layout reads the same key: keep the two in step.
 */
const THEME_KEY = "portfolio-theme-v2";

/**
 * The theme lives in the classes on <html>: the root layout's script sets
 * them from the saved choice before the first paint, and setTheme moves
 * them. React follows them, so its state and the page never disagree.
 */
function readTheme(): Theme {
  const cl = document.documentElement.classList;
  if (cl.contains("theme-white")) return "white";
  if (cl.contains("theme-christmas")) return "christmas";
  if (cl.contains("theme-black")) return "black";
  return DEFAULT_THEME;
}

function applyTheme(t: Theme) {
  const cl = document.documentElement.classList;
  cl.toggle("theme-white", t === "white");
  // The Christmas theme is a dark theme: everything keyed to the dark
  // theme keeps working, and theme-christmas adds the night colours.
  cl.toggle("theme-black", t !== "white");
  cl.toggle("theme-christmas", t === "christmas");
}

const listeners = new Set<() => void>();

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function setTheme(t: Theme) {
  try {
    localStorage.setItem(THEME_KEY, t);
  } catch {
    // (storage blocked: the choice lasts for this page only)
  }
  applyTheme(t);
  listeners.forEach((fn) => fn());
}

const serverTheme = () => DEFAULT_THEME;

const ThemeContext = createContext<ThemeCtx>({ theme: DEFAULT_THEME, setTheme, isWhite: false, isSnow: true });

export function ThemeProvider({ children }: { children: ReactNode }) {
  // Hydration renders the server's theme; if <html> says otherwise, React
  // re-renders with it straight after.
  const theme = useSyncExternalStore(subscribe, readTheme, serverTheme);

  // Should the layout's script not have run, put the saved theme on <html> now.
  useEffect(() => {
    const cl = document.documentElement.classList;
    if (cl.contains("theme-black") || cl.contains("theme-white")) return;
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(THEME_KEY);
    } catch {}
    applyTheme(saved === "black" || saved === "white" ? saved : DEFAULT_THEME);
    listeners.forEach((fn) => fn());
  }, []);

  const value = useMemo(() => ({ theme, setTheme, isWhite: theme === "white", isSnow: theme === "christmas" }), [theme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
