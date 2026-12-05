"use client";
import { createContext, useContext, useEffect, useSyncExternalStore, ReactNode } from "react";

type Theme = "black" | "white";
interface ThemeCtx { theme: Theme; setTheme: (t: Theme) => void; isWhite: boolean }

const STORAGE_KEY = "portfolio-theme";
const DEFAULT_THEME: Theme = "black";

const ThemeContext = createContext<ThemeCtx>({ theme: DEFAULT_THEME, setTheme: () => {}, isWhite: false });

/*
 * The saved theme lives outside React (localStorage), so it is read through
 * useSyncExternalStore rather than copied into state from an effect. The server
 * render and hydration use the default, then React re-renders with the saved
 * theme right after hydrating, so the server HTML never depends on storage.
 * Choices are persisted in setTheme, not in an effect: an effect would write
 * the default over the saved theme during hydration.
 */
const listeners = new Set<() => void>();
let currentTheme: Theme | null = null; // read lazily on the client; kept in memory if storage is blocked

function readSavedTheme(): Theme {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "white" || saved === "black") return saved;
  } catch {
    // Storage unavailable (e.g. blocked by privacy settings): use the default.
  }
  return DEFAULT_THEME;
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

function getSnapshot(): Theme {
  if (currentTheme === null) currentTheme = readSavedTheme();
  return currentTheme;
}

function getServerSnapshot(): Theme {
  return DEFAULT_THEME;
}

function setTheme(theme: Theme) {
  currentTheme = theme;
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // Not persisted, but the choice still applies until the page is reloaded.
  }
  listeners.forEach((notify) => notify());
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const theme = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    document.documentElement.classList.toggle("theme-white", theme === "white");
    document.documentElement.classList.toggle("theme-black", theme === "black");
  }, [theme]);

  return (
    <ThemeContext.Provider value={{ theme, setTheme, isWhite: theme === "white" }}>
      {children}
    </ThemeContext.Provider>
  );
}

export const useTheme = () => useContext(ThemeContext);
