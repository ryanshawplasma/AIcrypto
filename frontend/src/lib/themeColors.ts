import type { Theme } from "./types";

export interface ThemeColors {
  bull: string;
  bear: string;
  neutral: string;
  accent: string;
  accent2: string;
  accent3: string;
  panel: string;
  border: string;
  muted: string;
  whalAcc: string;
  whalDist: string;
}

export const THEME_COLORS: Record<Theme, ThemeColors> = {
  cyberpunk: {
    bull:     "#3fb950",
    bear:     "#f85149",
    neutral:  "#7d8590",
    accent:   "#58a6ff",
    accent2:  "#d29922",
    accent3:  "#a371f7",
    panel:    "#161b22",
    border:   "#30363d",
    muted:    "#7d8590",
    whalAcc:  "#3fb950",
    whalDist: "#f85149",
  },
  daylight: {
    bull:     "#16a34a",
    bear:     "#dc2626",
    neutral:  "#94a3b8",
    accent:   "#2563eb",
    accent2:  "#d97706",
    accent3:  "#7c3aed",
    panel:    "#ffffff",
    border:   "#e2e8f0",
    muted:    "#64748b",
    whalAcc:  "#16a34a",
    whalDist: "#dc2626",
  },
  synthwave: {
    bull:     "#f472b6",
    bear:     "#38bdf8",
    neutral:  "#7c5a96",
    accent:   "#f472b6",
    accent2:  "#c084fc",
    accent3:  "#fb923c",
    panel:    "#1c0038",
    border:   "#3d0075",
    muted:    "#7c5a96",
    whalAcc:  "#f472b6",
    whalDist: "#38bdf8",
  },
  quantum: {
    bull:     "#6ee7b7",
    bear:     "#fca5a5",
    neutral:  "#6b7280",
    accent:   "#93c5fd",
    accent2:  "#fcd34d",
    accent3:  "#c4b5fd",
    panel:    "#16161e",
    border:   "#2a2a3c",
    muted:    "#6b7280",
    whalAcc:  "#6ee7b7",
    whalDist: "#fca5a5",
  },
};
