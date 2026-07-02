import type { Config } from "tailwindcss";

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        cyber: {
          bg:      "#0d1117",
          panel:   "#161b22",
          border:  "#30363d",
          green:   "#3fb950",
          green2:  "#2ea043",
          amber:   "#d29922",
          red:     "#f85149",
          purple:  "#a371f7",
          blue:    "#58a6ff",
          muted:   "#7d8590",
          text:    "#e6edf3",
        },
      },
      fontFamily: {
        mono: ["'JetBrains Mono'", "'Fira Code'", "monospace"],
        sans: ["'Inter'", "system-ui", "sans-serif"],
      },
      animation: {
        "pulse-green": "pulseGreen 1.5s ease-in-out infinite",
        "blink": "blink 0.8s step-end infinite",
        "scan": "scan 3s linear infinite",
        "glow": "glow 2s ease-in-out infinite",
      },
      keyframes: {
        pulseGreen: {
          "0%, 100%": { opacity: "1", boxShadow: "0 0 6px #3fb950" },
          "50%": { opacity: "0.7", boxShadow: "0 0 16px #3fb950" },
        },
        blink: {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: "0" },
        },
        scan: {
          "0%": { backgroundPosition: "0% 0%" },
          "100%": { backgroundPosition: "0% 100%" },
        },
        glow: {
          "0%, 100%": { textShadow: "0 0 3px currentColor" },
          "50%": { textShadow: "0 0 10px currentColor, 0 0 20px currentColor" },
        },
      },
      boxShadow: {
        "cyber-green": "0 0 12px #3fb95040, inset 0 0 12px #3fb95010",
        "cyber-amber": "0 0 12px #d2992240, inset 0 0 12px #d2992210",
        "cyber-red":   "0 0 12px #f8514940, inset 0 0 12px #f8514910",
        "cyber-purple":"0 0 12px #a371f740, inset 0 0 12px #a371f710",
      },
    },
  },
  plugins: [],
} satisfies Config;
