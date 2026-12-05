"use client";
import { createContext, useContext, useState, useEffect, ReactNode } from "react";

/** "christmas" is a dark theme (night navy) with falling, settling snow. */
export type Theme = "black" | "white" | "christmas";
interface ThemeCtx { theme: Theme; setTheme: (t: Theme) => void; isWhite: boolean; isSnow: boolean }

const ThemeContext = createContext<ThemeCtx>({ theme: "black", setTheme: () => {}, isWhite: false, isSnow: false });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>("black");

  useEffect(() => {
    const saved = localStorage.getItem("portfolio-theme") as Theme | null;
    if (saved === "white" || saved === "black" || saved === "christmas") setTheme(saved);
  }, []);

  useEffect(() => {
    localStorage.setItem("portfolio-theme", theme);
    const cl = document.documentElement.classList;
    cl.toggle("theme-white", theme === "white");
    // The Christmas theme is a dark theme: everything keyed to the dark
    // theme keeps working, and theme-christmas adds the night colours.
    cl.toggle("theme-black", theme !== "white");
    cl.toggle("theme-christmas", theme === "christmas");
  }, [theme]);

  return (
    <ThemeContext.Provider value={{ theme, setTheme, isWhite: theme === "white", isSnow: theme === "christmas" }}>
      {children}
    </ThemeContext.Provider>
  );
}

export const useTheme = () => useContext(ThemeContext);
