import { useState, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { useTheme } from "../lib/theme";

// ─── Types ────────────────────────────────────────────────────────────────────

interface ApiKeyMeta {
  env_var: string;
  field: string;
  category: string;
  label: string;
  usage: string;
  get_url: string | null;
  required: boolean;
  secret: boolean;
  is_set: boolean;
  masked: string;
}

// ─── Category metadata ────────────────────────────────────────────────────────

const CATEGORY_ICONS: Record<string, string> = {
  "AI / LLM":               "🧠",
  "Market Data":            "📊",
  "On-Chain & Whale":       "🐋",
  "Exchange (Live Trading)":"⚡",
};

function useCategoryColor(category: string): string {
  const { colors } = useTheme();
  const map: Record<string, string> = {
    "AI / LLM":               colors.accent,
    "Market Data":            colors.bull,
    "On-Chain & Whale":       colors.accent3 ?? "#00e5ff",
    "Exchange (Live Trading)": colors.accent2,
  };
  return map[category] ?? colors.bull;
}

// ─── Single key row ───────────────────────────────────────────────────────────

function KeyRow({
  meta,
  onSave,
}: {
  meta: ApiKeyMeta;
  onSave: (envVar: string, value: string) => Promise<void>;
}) {
  const { colors } = useTheme();
  const color = useCategoryColor(meta.category);
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [showText, setShowText] = useState(false);

  async function handleSave() {
    const trimmed = value.trim();
    if (!trimmed) return;
    setSaving(true);
    await onSave(meta.env_var, trimmed);
    setSaving(false);
    setValue("");
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  }

  return (
    <div
      className="rounded-lg border p-4"
      style={{ borderColor: "var(--t-border)", backgroundColor: "var(--t-bg)" }}
    >
      {/* Top row: status dot, name, status badge */}
      <div className="flex items-start gap-3">
        <div className="shrink-0 pt-1">
          <div
            className="w-2.5 h-2.5 rounded-full"
            style={{
              backgroundColor: meta.is_set ? colors.bull : "var(--t-border)",
              boxShadow: meta.is_set ? `0 0 6px ${colors.bull}` : "none",
            }}
          />
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono font-bold text-[13px]" style={{ color: "var(--t-text)" }}>
              {meta.label}
            </span>
            {meta.required && (
              <span
                className="font-mono text-[10px] px-1.5 py-0.5 rounded tracking-widest"
                style={{
                  color: colors.bear,
                  backgroundColor: colors.bear + "18",
                  border: `1px solid ${colors.bear}40`,
                }}
              >
                REQUIRED
              </span>
            )}
          </div>
          <div className="font-mono text-[11px] mt-0.5 leading-relaxed" style={{ color: "var(--t-muted)" }}>
            {meta.usage}
          </div>
          {meta.is_set && (
            <div className="font-mono text-[11px] mt-1 tracking-wider" style={{ color: color }}>
              Current: <span style={{ opacity: 0.8 }}>{meta.masked}</span>
            </div>
          )}
        </div>

        <div
          className="shrink-0 font-mono text-[10px] px-2 py-1 rounded tracking-widest"
          style={{
            color: meta.is_set ? colors.bull : "var(--t-muted)",
            backgroundColor: meta.is_set ? colors.bull + "15" : "transparent",
            border: `1px solid ${meta.is_set ? colors.bull + "40" : "var(--t-border)"}`,
          }}
        >
          {meta.is_set ? "✓ SET" : "NOT SET"}
        </div>
      </div>

      {/* Input row */}
      <div className="flex items-center gap-2 mt-3 pl-5">
        <input
          type={showText ? "text" : "password"}
          placeholder={meta.is_set ? "Enter new key to replace…" : "Paste API key here…"}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handleSave()}
          className="flex-1 font-mono text-[12px] px-3 py-2 rounded border bg-transparent outline-none transition-all"
          style={{
            borderColor: value ? color + "70" : "var(--t-border)",
            color: "var(--t-text)",
          }}
        />
        <button
          onClick={() => setShowText((x) => !x)}
          className="font-mono text-[13px] px-2.5 py-2 rounded border transition-opacity hover:opacity-70 shrink-0"
          style={{ borderColor: "var(--t-border)", color: "var(--t-muted)" }}
          title={showText ? "Hide key" : "Show key"}
        >
          {showText ? "🙈" : "👁"}
        </button>
        <button
          onClick={handleSave}
          disabled={!value.trim() || saving}
          className="font-mono text-[11px] px-4 py-2 rounded border tracking-widest transition-all shrink-0 disabled:opacity-30"
          style={{
            borderColor: saved ? colors.bull + "80" : color + "70",
            color:       saved ? colors.bull : color,
            backgroundColor: saved ? colors.bull + "10" : color + "0d",
          }}
        >
          {saving ? "…" : saved ? "✓ SAVED" : "SAVE"}
        </button>
        {meta.get_url && (
          <a
            href={meta.get_url}
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono text-[11px] px-3 py-2 rounded border tracking-widest transition-opacity hover:opacity-70 shrink-0"
            style={{ borderColor: "var(--t-border)", color: "var(--t-muted)" }}
          >
            GET KEY ↗
          </a>
        )}
      </div>
    </div>
  );
}

// ─── Category section ─────────────────────────────────────────────────────────

function CategorySection({
  category,
  keys,
  onSave,
}: {
  category: string;
  keys: ApiKeyMeta[];
  onSave: (envVar: string, value: string) => Promise<void>;
}) {
  const color = useCategoryColor(category);
  const configured = keys.filter((k) => k.is_set).length;

  return (
    <div className="mb-7">
      {/* Section header */}
      <div className="flex items-center gap-3 mb-3">
        <span className="text-xl shrink-0">{CATEGORY_ICONS[category] ?? "🔑"}</span>
        <div>
          <div className="font-mono font-bold text-[12px] tracking-widest uppercase" style={{ color }}>
            {category}
          </div>
          <div className="font-mono text-[10px]" style={{ color: "var(--t-muted)" }}>
            {configured} / {keys.length} configured
          </div>
        </div>
        <div className="flex-1 h-px" style={{ backgroundColor: color + "25" }} />
        <div
          className="font-mono text-[10px] px-2 py-0.5 rounded"
          style={{
            color: configured === keys.length ? color : "var(--t-muted)",
            backgroundColor: color + "10",
            border: `1px solid ${color}25`,
          }}
        >
          {configured}/{keys.length}
        </div>
      </div>

      <div className="space-y-2">
        {keys.map((k) => (
          <KeyRow key={k.env_var} meta={k} onSave={onSave} />
        ))}
      </div>
    </div>
  );
}

// ─── Upgrade path panel ───────────────────────────────────────────────────────

function UpgradePath({ keys }: { keys: ApiKeyMeta[] }) {
  const { colors } = useTheme();
  const missing = keys.filter((k) => !k.is_set && k.required);
  const optional = keys.filter((k) => !k.is_set && !k.required);

  const steps = [
    {
      num: "1",
      label: "Anthropic API Key",
      desc: "Biggest quality jump — enables real Claude AI signals",
      set: keys.find((k) => k.env_var === "ANTHROPIC_API_KEY")?.is_set ?? false,
      color: colors.accent,
    },
    {
      num: "2",
      label: "CoinGecko API Key",
      desc: "Free Demo key — removes price data rate limits",
      set: keys.find((k) => k.env_var === "COINGECKO_API_KEY")?.is_set ?? false,
      color: colors.bull,
    },
    {
      num: "3",
      label: "CryptoNews API Key",
      desc: "Real news headlines instead of RSS fallback",
      set: keys.find((k) => k.env_var === "CRYPTONEWS_API_KEY")?.is_set ?? false,
      color: colors.bull,
    },
    {
      num: "4",
      label: "Whale Alert API Key",
      desc: "Live whale transactions instead of simulation",
      set: keys.find((k) => k.env_var === "WHALE_ALERT_API_KEY")?.is_set ?? false,
      color: colors.accent3 ?? "#00e5ff",
    },
    {
      num: "5",
      label: "LunarCrush + Bitquery + Etherscan",
      desc: "Full on-chain and social intelligence unlock",
      set: (keys.find((k) => k.env_var === "LUNARCRUSH_API_KEY")?.is_set &&
            keys.find((k) => k.env_var === "BITQUERY_API_KEY")?.is_set &&
            keys.find((k) => k.env_var === "ETHERSCAN_API_KEY")?.is_set) ?? false,
      color: colors.accent3 ?? "#00e5ff",
    },
  ];

  return (
    <div
      className="rounded-lg border p-5 mb-6"
      style={{ borderColor: "var(--t-border)", backgroundColor: "var(--t-panel)" }}
    >
      <div className="font-mono text-[12px] font-bold tracking-widest mb-4" style={{ color: "var(--t-muted)" }}>
        RECOMMENDED SETUP ORDER
      </div>
      <div className="space-y-2">
        {steps.map((s) => (
          <div key={s.num} className="flex items-center gap-3 font-mono text-[12px]">
            <div
              className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0"
              style={{
                backgroundColor: s.set ? s.color + "25" : "var(--t-bg)",
                border: `1px solid ${s.set ? s.color : "var(--t-border)"}`,
                color: s.set ? s.color : "var(--t-muted)",
              }}
            >
              {s.set ? "✓" : s.num}
            </div>
            <span style={{ color: s.set ? s.color : "var(--t-text)", textDecoration: s.set ? "line-through" : "none", opacity: s.set ? 0.6 : 1 }}>
              {s.label}
            </span>
            <span style={{ color: "var(--t-muted)" }}>— {s.desc}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export function ApiKeysPage() {
  const navigate = useNavigate();
  const { colors } = useTheme();
  const [keys, setKeys]     = useState<ApiKeyMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError]   = useState<string | null>(null);

  async function loadKeys() {
    try {
      const r = await fetch("/api/settings/api-keys");
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const data = await r.json();
      setKeys(data.keys);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadKeys(); }, []);

  const handleSave = useCallback(async (envVar: string, value: string) => {
    try {
      await fetch("/api/settings/api-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updates: { [envVar]: value } }),
      });
      await loadKeys();
    } catch {
      // silently re-trigger on next interaction
    }
  }, []);

  const categories = Array.from(new Set(keys.map((k) => k.category)));
  const configuredTotal = keys.filter((k) => k.is_set).length;

  return (
    <div
      className="min-h-screen flex flex-col"
      style={{ backgroundColor: "var(--t-bg)", color: "var(--t-text)" }}
    >
      {/* ── Top bar ── */}
      <div
        className="flex items-center justify-between px-6 py-3 border-b shrink-0"
        style={{ borderColor: "var(--t-border)", backgroundColor: "var(--t-panel)" }}
      >
        <div>
          <div className="font-mono font-bold text-sm tracking-widest neon-green">◈ AI CRYPTO HUB</div>
          <div className="font-mono text-[11px] tracking-widest" style={{ color: "var(--t-muted)" }}>
            API KEY MANAGEMENT
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => navigate("/features")}
            className="font-mono text-[12px] px-3 py-1.5 rounded border transition-opacity hover:opacity-80"
            style={{ borderColor: "var(--t-border)", color: "var(--t-muted)" }}
          >
            ◈ FEATURES
          </button>
          <button
            onClick={() => navigate("/")}
            className="font-mono text-[12px] px-3 py-1.5 rounded border transition-opacity hover:opacity-80"
            style={{ borderColor: "var(--t-border)", color: "var(--t-muted)" }}
          >
            ← HUB
          </button>
        </div>
      </div>

      {/* ── Body ── */}
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-3xl mx-auto px-6 py-8">

          {/* Hero */}
          <div className="mb-6">
            <div className="font-mono text-2xl font-bold mb-2" style={{ color: "var(--t-green)" }}>
              {loading
                ? "Loading API status…"
                : `${configuredTotal} / ${keys.length} APIs Configured`
              }
            </div>
            <p className="font-mono text-[12px] leading-relaxed" style={{ color: "var(--t-muted)" }}>
              Keys are saved to{" "}
              <span style={{ color: "var(--t-green)" }}>backend/.env</span>{" "}
              and applied to memory immediately. Every integration has a graceful
              fallback — the platform runs fully without any keys.
            </p>
          </div>

          {/* Error */}
          {error && (
            <div
              className="mb-6 rounded-lg border p-4 font-mono text-[12px]"
              style={{ borderColor: colors.bear + "60", backgroundColor: colors.bear + "10", color: colors.bear }}
            >
              Failed to load API keys: {error}. Is the backend running at port 8080?
            </div>
          )}

          {!loading && !error && (
            <>
              {/* Upgrade path checklist */}
              <UpgradePath keys={keys} />

              {/* Categories */}
              {categories.map((cat) => (
                <CategorySection
                  key={cat}
                  category={cat}
                  keys={keys.filter((k) => k.category === cat)}
                  onSave={handleSave}
                />
              ))}

              {/* Footer notes */}
              <div
                className="mt-2 rounded-lg border p-4"
                style={{ borderColor: "var(--t-border)", backgroundColor: "var(--t-panel)" }}
              >
                <div className="font-mono text-[11px] font-bold tracking-widest mb-2" style={{ color: "var(--t-muted)" }}>
                  NOTES
                </div>
                <ul className="space-y-1.5 font-mono text-[11px]" style={{ color: "var(--t-muted)" }}>
                  <li>
                    • Keys are written to{" "}
                    <code style={{ color: "var(--t-green)" }}>backend/.env</code>{" "}
                    and applied in memory immediately — no restart required for most services.
                  </li>
                  <li>
                    • WebSocket-based services (Whale Alert, Binance) pick up the new key on
                    their next auto-reconnect cycle (typically within 30–60 s).
                  </li>
                  <li>
                    • For live trading set{" "}
                    <code style={{ color: "var(--t-green)" }}>EXCHANGE_ID</code>{" "}
                    directly in <code style={{ color: "var(--t-green)" }}>.env</code>{" "}
                    (default: <code>binance</code>). Also set{" "}
                    <code style={{ color: "var(--t-green)" }}>LIVE_TRADING_ENABLED=true</code>.
                  </li>
                  <li style={{ color: colors.bear }}>
                    • Never share your API keys. Keep them in your local .env file only.
                  </li>
                </ul>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
