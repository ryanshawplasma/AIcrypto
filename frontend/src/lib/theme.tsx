import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Theme } from "./types";
import { THEME_COLORS, type ThemeColors } from "./themeColors";

interface ThemeCtx {
  theme: Theme;
  colors: ThemeColors;
  setTheme: (t: Theme) => void;
}

const Ctx = createContext<ThemeCtx>({
  theme: "cyberpunk",
  colors: THEME_COLORS.cyberpunk,
  setTheme: () => {},
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(() => {
    return (localStorage.getItem("hub-theme") as Theme) ?? "cyberpunk";
  });

  const setTheme = (t: Theme) => {
    setThemeState(t);
    localStorage.setItem("hub-theme", t);
  };

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  return (
    <Ctx.Provider value={{ theme, colors: THEME_COLORS[theme], setTheme }}>
      {children}
    </Ctx.Provider>
  );
}

export function useTheme() {
  return useContext(Ctx);
}

