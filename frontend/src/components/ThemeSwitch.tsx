import { useTheme } from "../lib/theme";
import { THEME_COLORS } from "../lib/themeColors";
import type { Theme } from "../lib/types";

const THEMES: { id: Theme; label: string; icon: string }[] = [
  { id: "cyberpunk", label: "CYBER",  icon: "◈" },
  { id: "synthwave", label: "SYNTH",  icon: "◉" },
  { id: "quantum",   label: "QM",     icon: "◎" },
  { id: "daylight",  label: "DAY",    icon: "○" },
];

export function ThemeSwitch() {
  const { theme, setTheme } = useTheme();

  return (
    <div className="flex items-center gap-0.5 p-0.5 rounded border border-[var(--t-border)] bg-[var(--t-panel)]">
      {THEMES.map((t) => {
        const active = theme === t.id;
        return (
          <button
            key={t.id}
            onClick={() => setTheme(t.id)}
            title={t.id.charAt(0).toUpperCase() + t.id.slice(1)}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded text-[12px] font-mono tracking-widest transition-all duration-200"
            style={
              active
                ? {
                    backgroundColor: THEME_COLORS[t.id].accent,
                    color: t.id === "daylight" ? "#ffffff" : "var(--t-bg)",
                    boxShadow: t.id === "daylight" ? "none" : `0 0 8px ${THEME_COLORS[t.id].accent}`,
                  }
                : {
                    color: "var(--t-muted)",
                  }
            }
          >
            <span>{t.icon}</span>
            <span>{t.label}</span>
          </button>
        );
      })}
    </div>
  );
}
