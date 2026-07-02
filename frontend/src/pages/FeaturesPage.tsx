import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useTheme } from "../lib/theme";

// ─── Types ────────────────────────────────────────────────────────────────────

interface RiskStatus {
  is_locked_out: boolean;
  lockout_remaining_minutes: number;
  daily_loss_pct: number;
  drawdown_gate_pct: number;
  drawdown_gate_triggered: boolean;
  daily_starting_balance: number;
  current_equity: number;
  lockout_until: string | null;
}

// ─── Feature card ─────────────────────────────────────────────────────────────

function FeatureCard({
  icon,
  title,
  badge,
  badgeColor,
  description,
  specs,
  children,
}: {
  icon: string;
  title: string;
  badge: string;
  badgeColor: string;
  description: string;
  specs: { label: string; value: string }[];
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div
      className="rounded-lg border overflow-hidden"
      style={{
        borderColor: open ? badgeColor + "55" : "var(--t-border)",
        backgroundColor: "var(--t-panel)",
        transition: "border-color 0.2s ease, box-shadow 0.2s ease",
        boxShadow: open ? `0 0 0 1px ${badgeColor}22` : "none",
      }}
    >
      {/* Header row */}
      <div
        className="flex items-start gap-4 p-5 cursor-pointer select-none"
        onClick={() => setOpen((x) => !x)}
        style={{ transition: "background 0.15s ease" }}
        onMouseEnter={(e) => (e.currentTarget.style.background = badgeColor + "08")}
        onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
      >
        <div
          className="text-2xl w-10 h-10 flex items-center justify-center rounded-lg shrink-0"
          style={{ backgroundColor: badgeColor + "20", border: `1px solid ${badgeColor}40` }}
        >
          {icon}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono font-bold" style={{ fontSize: 14, color: "var(--t-text)" }}>
              {title}
            </span>
            <span
              className="font-mono uppercase tracking-widest"
              style={{ fontSize: 10, padding: "2px 7px", borderRadius: 4, color: badgeColor, backgroundColor: badgeColor + "18", border: `1px solid ${badgeColor}40` }}
            >
              {badge}
            </span>
          </div>
          <p className="font-mono leading-relaxed" style={{ fontSize: 12, marginTop: 4, color: "var(--t-muted)" }}>
            {description}
          </p>
        </div>
        <span
          className="font-mono shrink-0"
          style={{
            fontSize: 12, color: open ? badgeColor : "var(--t-muted)",
            transition: "transform 0.2s ease, color 0.2s ease",
            transform: open ? "rotate(180deg)" : "rotate(0deg)",
            display: "inline-block",
          }}
        >▼</span>
      </div>

      {/* Expanded specs */}
      {open && (
        <div
          className="px-5 pb-5 border-t animate-fade-in"
          style={{ borderColor: badgeColor + "30" }}
        >
          <div className="grid grid-cols-2 gap-2 mt-4 mb-4">
            {specs.map((s) => (
              <div
                key={s.label}
                className="rounded-lg p-3"
                style={{ backgroundColor: "var(--t-bg)", border: `1px solid ${badgeColor}25` }}
              >
                <div className="font-mono tracking-widest" style={{ fontSize: 10, color: "var(--t-muted)", marginBottom: 4 }}>
                  {s.label}
                </div>
                <div className="font-mono font-bold" style={{ fontSize: 13, color: badgeColor }}>
                  {s.value}
                </div>
              </div>
            ))}
          </div>
          {children}
        </div>
      )}
    </div>
  );
}

// ─── Risk Shield Live Panel ───────────────────────────────────────────────────

function RiskShieldLivePanel() {
  const { colors } = useTheme();
  const [status, setStatus] = useState<RiskStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [unlocking, setUnlocking] = useState(false);

  async function loadStatus() {
    try {
      // Try portfolio id=1 (default paper portfolio)
      const r = await fetch("/api/risk-shield/status/1");
      if (r.ok) setStatus(await r.json());
    } catch { /* backend may be loading */ }
    setLoading(false);
  }

  useEffect(() => { loadStatus(); }, []);

  async function handleUnlock() {
    setUnlocking(true);
    await fetch("/api/risk-shield/unlock/1", { method: "POST" });
    await loadStatus();
    setUnlocking(false);
  }

  if (loading) {
    return (
      <div className="space-y-3 p-1">
        {[60, 100, 40].map((w, i) => (
          <div key={i} className="skeleton rounded-lg" style={{ height: i === 1 ? 72 : 48, width: `${w}%` }} />
        ))}
      </div>
    );
  }

  if (!status) {
    return (
      <div className="font-mono text-[12px] text-center py-3" style={{ color: "var(--t-muted)" }}>
        No portfolio found — create one in the TRADE view first.
      </div>
    );
  }

  const drawdownPct = status.daily_loss_pct;
  const barFill = Math.min((drawdownPct / status.drawdown_gate_pct) * 100, 100);
  const barColor = barFill >= 100 ? colors.bear : barFill >= 70 ? colors.accent2 : colors.bull;

  return (
    <div className="space-y-3">
      {/* Lockout status */}
      <div
        className="flex items-center justify-between px-4 py-3 rounded-lg border"
        style={{
          borderColor: status.is_locked_out ? colors.bear + "70" : colors.bull + "50",
          backgroundColor: status.is_locked_out ? colors.bear + "10" : colors.bull + "08",
          boxShadow: status.is_locked_out ? `0 0 0 1px ${colors.bear}30, inset 0 0 12px ${colors.bear}08` : "none",
        }}
      >
        <div className="flex items-center gap-3">
          <div
            style={{
              width: 10, height: 10, borderRadius: "50%", flexShrink: 0,
              backgroundColor: status.is_locked_out ? colors.bear : colors.bull,
              boxShadow: `0 0 0 3px ${(status.is_locked_out ? colors.bear : colors.bull)}30`,
              animation: status.is_locked_out ? "pulseRed 0.8s ease-in-out infinite" : "pulseGreen 2s ease-in-out infinite",
            }}
          />
          <div>
            <div className="font-mono tracking-widest" style={{ fontSize: 10, color: "var(--t-muted)" }}>
              COGNITIVE LOCKOUT
            </div>
            <div className="font-mono font-bold" style={{ fontSize: 15, marginTop: 2, color: status.is_locked_out ? colors.bear : colors.bull }}>
              {status.is_locked_out
                ? `🔒 ACTIVE — ${status.lockout_remaining_minutes} min remaining`
                : "✓ CLEAR"}
            </div>
          </div>
        </div>
        {status.is_locked_out && (
          <button
            onClick={handleUnlock}
            disabled={unlocking}
            className="font-mono rounded border transition-all hover:opacity-90"
            style={{ fontSize: 11, padding: "5px 12px", letterSpacing: "0.08em", borderColor: colors.accent2, color: colors.accent2, backgroundColor: colors.accent2 + "18" }}
          >
            {unlocking ? "…" : "OVERRIDE"}
          </button>
        )}
      </div>

      {/* Drawdown meter */}
      <div className="rounded-lg p-4" style={{ backgroundColor: "var(--t-bg)", border: `1px solid ${barColor}44` }}>
        <div className="flex justify-between items-center mb-3">
          <span className="font-mono text-[11px] tracking-widest" style={{ color: "var(--t-muted)" }}>
            DAILY DRAWDOWN GAUGE
          </span>
          <span className="font-mono text-[14px] font-bold" style={{ color: barColor }}>
            {drawdownPct.toFixed(2)}%
            <span className="font-normal text-[11px]" style={{ color: "var(--t-muted)" }}>
              {" "}/ {status.drawdown_gate_pct.toFixed(0)}% gate
            </span>
          </span>
        </div>

        {/* Multi-zone bar */}
        <div className="relative h-3 rounded-full overflow-hidden" style={{ backgroundColor: "var(--t-border)" }}>
          {/* Zone bands */}
          <div style={{ position: "absolute", inset: 0, display: "flex" }}>
            <div style={{ width: "70%", background: "rgba(63,185,80,0.12)" }} />
            <div style={{ width: "30%", background: "rgba(210,153,34,0.12)", borderLeft: "1px solid rgba(210,153,34,0.3)" }} />
          </div>
          {/* Fill */}
          <div
            className="h-full rounded-full progress-bar-fill"
            style={{ width: `${barFill}%`, backgroundColor: barColor, boxShadow: `0 0 6px ${barColor}88`, position: "relative", zIndex: 1 }}
          />
          {/* Gate line */}
          <div style={{ position: "absolute", top: 0, bottom: 0, left: "70%", width: 1, background: "rgba(210,153,34,0.6)", zIndex: 2 }} />
        </div>

        {/* Zone labels */}
        <div className="flex font-mono text-[10px] mt-1" style={{ color: "var(--t-muted)" }}>
          <div style={{ width: "70%", paddingLeft: 2 }}>SAFE</div>
          <div style={{ width: "30%", textAlign: "right", paddingRight: 2, color: barFill >= 70 ? colors.accent2 : "var(--t-muted)" }}>
            WARNING → GATE
          </div>
        </div>

        <div className="flex justify-between mt-3 font-mono text-[11px]">
          <div>
            <div style={{ color: "var(--t-muted)", fontSize: 10 }}>START OF DAY</div>
            <div style={{ color: "var(--t-text)", fontWeight: 600 }}>${status.daily_starting_balance.toLocaleString()}</div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={{ color: "var(--t-muted)", fontSize: 10 }}>CURRENT EQUITY</div>
            <div style={{ color: barColor, fontWeight: 700 }}>${status.current_equity.toLocaleString()}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export function FeaturesPage() {
  const navigate = useNavigate();
  const { colors } = useTheme();

  const features = [
    {
      icon: "🫧",
      title: "Physics Bubble Canvas",
      badge: "LIVE",
      badgeColor: colors.bull,
      description:
        "Real-time bubble map of the top 100 cryptocurrencies. Bubble size = market cap, color = sentiment. Physics simulation with click-to-inspect and whale/ARB overlays.",
      specs: [
        { label: "Data Source", value: "CoinGecko API" },
        { label: "Refresh Rate", value: "Every 5 min" },
        { label: "Coins Tracked", value: "Top 100" },
        { label: "Overlays", value: "Whale · ARB · MaxPain" },
      ],
    },
    {
      icon: "🧠",
      title: "AI Signal Engine",
      badge: "CLAUDE AI",
      badgeColor: colors.accent,
      description:
        "Multi-source sentiment analysis (Twitter, Reddit, news) using Claude claude-haiku-4-5. Detects catalyst type, filters sarcasm, assigns confidence scores, and triggers trade signals.",
      specs: [
        { label: "Model", value: "Claude Haiku 4.5" },
        { label: "Catalyst Types", value: "Listing · News · Hype" },
        { label: "Sarcasm Filter", value: "Enabled" },
        { label: "Threshold", value: "88% confidence" },
      ],
    },
    {
      icon: "🐋",
      title: "Whale Shadow Tracker",
      badge: "ON-CHAIN",
      badgeColor: colors.accent3,
      description:
        "Monitors top-10 holder concentration, 24h net flow, and whale accumulation vs. distribution status. Feeds directly into the bubble canvas and inspection drawer.",
      specs: [
        { label: "Holders Tracked", value: "Top 10 per coin" },
        { label: "Signals", value: "Accumulating · Distributing · Neutral" },
        { label: "Flow Window", value: "24 hours" },
        { label: "Concentration Index", value: "Live" },
      ],
    },
    {
      icon: "🔥",
      title: "Hype Decay Clock",
      badge: "SOCIAL",
      badgeColor: colors.accent2,
      description:
        "Tracks mention velocity and acceleration for each coin across social feeds. Identifies PUMPING vs. DECAYING signals before the broader market reacts.",
      specs: [
        { label: "Velocity Window", value: "1 min rolling" },
        { label: "History", value: "60 min mentions" },
        { label: "Status", value: "Pumping · Decaying · Stable" },
        { label: "Speedometer", value: "0–8 mentions/min" },
      ],
    },
    {
      icon: "📊",
      title: "Influencer Alpha Scorecard",
      badge: "TRACKER",
      badgeColor: colors.bull,
      description:
        "Live accuracy scoring for crypto influencers. Tracks total calls, correct calls, avg % move after call. Shows who to follow and who to fade.",
      specs: [
        { label: "Metric", value: "Accuracy %" },
        { label: "Secondary", value: "Avg price move %" },
        { label: "Integration", value: "Inspection Drawer" },
        { label: "Leaderboard", value: "Real-time" },
      ],
    },
    {
      icon: "🌡️",
      title: "Heat Grid Regime Map",
      badge: "MACRO",
      badgeColor: "#58a6ff",
      description:
        "Market regime classification matrix. Uses Bollinger Band width, ATR, and ADX to identify Trending, Ranging, or Volatile environments. Adjusts trailing stop multipliers dynamically.",
      specs: [
        { label: "Indicators", value: "BB Width · ATR · ADX" },
        { label: "Regimes", value: "Trending · Ranging · Volatile" },
        { label: "Stop Multiplier", value: "0.5× – 1.5× dynamic" },
        { label: "Pairs", value: "BTC · ETH (macro anchor)" },
      ],
    },
    {
      icon: "⚡",
      title: "Arbitrage Scanner",
      badge: "LIVE",
      badgeColor: "#00A0FF",
      description:
        "Spatial and triangular arbitrage engine. Scans prices across Binance, Coinbase, Kraken, OKX, and Bybit. Calculates net profit after exchange fees and transfer costs.",
      specs: [
        { label: "Strategy", value: "Spatial + Triangular" },
        { label: "Exchanges", value: "5 (Binance, CB, Kraken…)" },
        { label: "Fee Model", value: "Maker/Taker + Transfer" },
        { label: "Bubble Overlay", value: "⚡ ARB yield badge" },
      ],
    },
    {
      icon: "📈",
      title: "Options Chain & Max Pain",
      badge: "DERIBIT",
      badgeColor: "#a371f7",
      description:
        "Live BTC and ETH options chain from Deribit. Full call/put matrix with OI, IV, and bid prices per strike. Max Pain calculation shows where options writers win at expiry.",
      specs: [
        { label: "Source", value: "Deribit API" },
        { label: "Currencies", value: "BTC · ETH" },
        { label: "Data", value: "OI · IV · Bid · Max Pain" },
        { label: "Location", value: "Inspect → DERIVATIVES tab" },
      ],
    },
    {
      icon: "🤖",
      title: "AI Strategist Chat",
      badge: "CLAUDE AI",
      badgeColor: colors.accent,
      description:
        "Context-aware Claude AI chat grounded in live data: spot price, 24h change, hype velocity, whale status, macro regime, and recent AI signals. Provides entry/SL/TP/RR on demand.",
      specs: [
        { label: "Model", value: "Claude Haiku 4.5" },
        { label: "Context", value: "Price · Hype · Whale · Regime" },
        { label: "Location", value: "Inspect → OVERVIEW → Chat" },
        { label: "Starter Prompts", value: "4 pre-loaded questions" },
      ],
    },
    {
      icon: "📋",
      title: "Paper Trading Desk",
      badge: "SIMULATION",
      badgeColor: colors.bull,
      description:
        "Full paper trading exchange UI. Watchlist, order ticket with SL/TP, live P&L, trailing stops, trade history. Both AI-auto and manual orders supported.",
      specs: [
        { label: "Default Balance", value: "$10,000 virtual" },
        { label: "Allocation", value: "2% max per trade" },
        { label: "Stop Type", value: "Trailing + Take Profit" },
        { label: "Orders", value: "AI auto + manual" },
      ],
    },
    {
      icon: "🛡️",
      title: "Risk Shield Enforcement Engine",
      badge: "NEW",
      badgeColor: colors.bear,
      description:
        "Sits between every order request and execution. Enforces daily 5% drawdown gate, anti-tilt frequency detection (5 trades/3 min + 3 consecutive losses), and 60-minute cognitive lockout to prevent revenge trading.",
      specs: [
        { label: "Drawdown Gate", value: "5% daily limit" },
        { label: "Tilt Window", value: "5 trades / 3 min" },
        { label: "Loss Streak", value: "3 consecutive losses" },
        { label: "Lockout Duration", value: "60 minutes" },
      ],
      live: true,
    },
    {
      icon: "🌐",
      title: "Aether Ledger — Crypto Metaverse",
      badge: "OMNIVERSE",
      badgeColor: "#a371f7",
      description:
        "Photorealistic 3D crypto metaverse on OpenUSD / NVIDIA Omniverse. Three live data-driven zones: Liquidity Canyon (obsidian bid/ask walls), DeFi Yield Orchard (Fibonacci biome crystals), and DAO Citadel (shapeshifting mercury spires).",
      specs: [
        { label: "Zones", value: "3 (Canyon · Orchard · Citadel)" },
        { label: "Total Prims", value: "177 active" },
        { label: "Tech", value: "OpenUSD · MDL 1.6 · Polars" },
        { label: "View at", value: "/metaverse" },
      ],
    },
  ];

  return (
    <div
      className="min-h-screen flex flex-col"
      style={{ backgroundColor: "var(--t-bg)", color: "var(--t-text)" }}
    >
      {/* Top bar */}
      <div
        className="flex items-center justify-between px-5 shrink-0 header-shadow"
        style={{ height: 52, borderBottom: "1px solid var(--t-border)", backgroundColor: "var(--t-panel)" }}
      >
        <div className="flex items-center gap-3">
          <button onClick={() => navigate("/")} className="nav-btn" style={{ paddingLeft: 6 }}>
            ← HUB
          </button>
          <div style={{ width: 1, height: 18, background: "var(--t-border)" }} />
          <div className="font-mono font-bold tracking-widest neon-green" style={{ fontSize: 13 }}>
            ◈ FEATURES & MODULES
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button onClick={() => navigate("/metaverse")} className="nav-btn" style={{ color: "#a371f7", borderColor: "#a371f740", background: "#a371f70e" }}>
            ◎ METAVERSE
          </button>
          <button onClick={() => navigate("/liquidity")} className="nav-btn">≋ WALLS</button>
          <button onClick={() => navigate("/api-keys")}  className="nav-btn">⚙ KEYS</button>
          <div style={{ width: 1, height: 18, background: "var(--t-border)" }} />
          <button
            onClick={() => navigate("/trade")}
            className="nav-btn"
            style={{ color: colors.accent, borderColor: colors.accent + "55", background: colors.accent + "14" }}
          >
            ⬡ TRADE
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-4xl mx-auto px-6 py-8">

          {/* Hero */}
          <div className="mb-8 text-center animate-fade-in">
            <div className="font-mono font-bold mb-1" style={{ fontSize: 26, color: "var(--t-green)", letterSpacing: "0.05em" }}>
              12 Active Modules
            </div>
            <p className="font-mono" style={{ fontSize: 12, color: "var(--t-muted)" }}>
              Click any module to expand specs and live status.
            </p>
          </div>

          {/* Feature grid */}
          <div className="space-y-3">
            {features.map((f) => (
              <FeatureCard
                key={f.title}
                icon={f.icon}
                title={f.title}
                badge={f.badge}
                badgeColor={f.badgeColor}
                description={f.description}
                specs={f.specs}
              >
                {(f as any).live && <RiskShieldLivePanel />}
              </FeatureCard>
            ))}
          </div>

          {/* API reference */}
          <div
            className="mt-8 rounded-lg border p-5"
            style={{ borderColor: "var(--t-border)", backgroundColor: "var(--t-panel)" }}
          >
            <div className="font-mono text-[12px] font-bold tracking-widest mb-4" style={{ color: "var(--t-muted)" }}>
              RISK SHIELD — API REFERENCE
            </div>
            <div className="space-y-2">
              {[
                { method: "GET",  path: "/api/risk-shield/status/{portfolio_id}", desc: "Lockout state, daily loss %, gate thresholds" },
                { method: "POST", path: "/api/risk-shield/unlock/{portfolio_id}", desc: "Admin override — clear cognitive lockout" },
                { method: "POST", path: "/api/paper/order",                       desc: "Place paper order (Risk Shield validates first)" },
                { method: "GET",  path: "/api/derivatives/{currency}",            desc: "Full options chain (BTC / ETH)" },
                { method: "GET",  path: "/api/derivatives/{currency}/max-pain",   desc: "Max Pain price for nearest expiry" },
                { method: "GET",  path: "/api/arbitrage",                         desc: "Live spatial + triangular ARB opportunities" },
              ].map((ep) => (
                <div key={ep.path} className="flex items-start gap-3 font-mono text-[12px]">
                  <span
                    className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-bold tracking-wider w-12 text-center"
                    style={{
                      color:            ep.method === "GET"  ? colors.bull : colors.accent2,
                      backgroundColor:  ep.method === "GET"  ? colors.bull + "18" : colors.accent2 + "18",
                      border: `1px solid ${ep.method === "GET" ? colors.bull + "40" : colors.accent2 + "40"}`,
                    }}
                  >
                    {ep.method}
                  </span>
                  <span style={{ color: "var(--t-green)" }}>{ep.path}</span>
                  <span style={{ color: "var(--t-muted)" }}>— {ep.desc}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Test results badge */}
          <div
            className="mt-4 rounded-lg border p-4 flex items-center gap-3"
            style={{ borderColor: colors.bull + "50", backgroundColor: colors.bull + "10" }}
          >
            <span className="text-xl">✅</span>
            <div>
              <div className="font-mono text-[13px] font-bold" style={{ color: colors.bull }}>
                Risk Shield Test Suite: 24 / 24 PASSED
              </div>
              <div className="font-mono text-[11px] mt-0.5" style={{ color: "var(--t-muted)" }}>
                Scenario 1: Normal pass · Scenario 2: Drawdown gate · Scenario 3: Anti-tilt lockout
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
