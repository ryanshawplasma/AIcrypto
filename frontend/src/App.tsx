import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import clsx from "clsx";
import { useTheme } from "./lib/theme";
import { useWebSocket } from "./hooks/useWebSocket";
import { BubbleCanvas } from "./components/BubbleCanvas";
import { InspectionDrawer } from "./components/InspectionDrawer";
import { ThemeSwitch } from "./components/ThemeSwitch";
import { CatalystTerminal } from "./components/CatalystTerminal";
import { HeatGrid } from "./components/HeatGrid";
import { PortfolioPanel } from "./components/PortfolioPanel";
import { KillSwitch } from "./components/KillSwitch";
import { InfluencerScorecard } from "./components/InfluencerScorecard";
import { HypeDecayClock } from "./components/HypeDecayClock";
import { PortfolioSelector } from "./components/PortfolioSelector";
import { PaperTradingDesk } from "./components/PaperTradingDesk";
import type {
  AISignal,
  PriceEntry,
  HypeStats,
  Portfolio,
  Influencer,
  WhaleStat,
  PortfolioEntity,
  PortfolioHolding,
  ArbitrageState,
  ArbitrageOpportunity,
} from "./lib/types";
import type { BubbleNode } from "./components/BubbleCanvas";

const WS_URL = `ws://${window.location.host}/ws`;
const MAX_SIGNALS = 200;

type ViewTab = "bubbles" | "terminal" | "trade";

// ─── Status Dot ──────────────────────────────────────────────────────────────

function StatusDot({ connected }: { connected: boolean }) {
  const { colors } = useTheme();
  return (
    <div className="flex items-center gap-1.5">
      <div
        style={{
          width: 7, height: 7, borderRadius: "50%",
          backgroundColor: connected ? colors.bull : colors.bear,
          boxShadow: `0 0 0 2px ${(connected ? colors.bull : colors.bear)}30`,
          animation: connected ? "pulseGreen 2s ease-in-out infinite" : "pulseRed 1s ease-in-out infinite",
        }}
      />
      <span className="font-mono text-[11px] uppercase tracking-widest"
        style={{ color: connected ? colors.bull : colors.bear }}>
        {connected ? "LIVE" : "RECONNECTING…"}
      </span>
    </div>
  );
}

// ─── Header ──────────────────────────────────────────────────────────────────

function Header({
  connected,
  isLive,
  signalCount,
  activeTab,
  onTabChange,
  portfolioEntities,
  activePortfolioId,
  onPortfolioSelect,
  onPortfolioCreated,
}: {
  connected: boolean;
  isLive: boolean;
  signalCount: number;
  activeTab: ViewTab;
  onTabChange: (t: ViewTab) => void;
  portfolioEntities: PortfolioEntity[];
  activePortfolioId: number | null;
  onPortfolioSelect: (id: number | null) => void;
  onPortfolioCreated: (p: PortfolioEntity) => void;
}) {
  const { colors } = useTheme();
  const navigate = useNavigate();
  const [time, setTime] = useState(() => new Date().toLocaleTimeString());
  useEffect(() => {
    const id = setInterval(() => setTime(new Date().toLocaleTimeString()), 1000);
    return () => clearInterval(id);
  }, []);

  return (
    <header
      className="flex items-center justify-between px-5 shrink-0 header-shadow"
      style={{
        height: 52,
        borderBottom: `1px solid var(--t-border)`,
        backgroundColor: "var(--t-panel)",
      }}
    >
      {/* ── Left: brand + status ── */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex flex-col justify-center" style={{ lineHeight: 1 }}>
          <div className="font-mono font-bold tracking-widest neon-green" style={{ fontSize: 13 }}>
            ◈ AI CRYPTO HUB
          </div>
          <div className="font-mono tracking-widest" style={{ fontSize: 10, color: "var(--t-muted)", marginTop: 2 }}>
            SENTIMENT · WHALE · EXECUTION
          </div>
        </div>
        <div className="nav-sep" />
        <StatusDot connected={connected} />
      </div>

      {/* ── Center: main view tabs ── */}
      <div
        className="flex items-center gap-0.5 p-0.5 rounded-md"
        style={{ border: `1px solid var(--t-border)`, backgroundColor: "var(--t-bg)" }}
      >
        {([
          { id: "bubbles",  label: "◉ BUBBLES",  title: "Physics Bubble Canvas" },
          { id: "terminal", label: "≡ TERMINAL", title: "Dashboard Terminal" },
          { id: "trade",    label: "⬡ TRADE",    title: "Paper Trading Desk" },
        ] as const).map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => onTabChange(t.id)}
              title={t.title}
              className="font-mono rounded transition-all duration-150"
              style={{
                padding: "4px 12px",
                fontSize: 11,
                letterSpacing: "0.1em",
                backgroundColor: active ? "var(--t-green)" : "transparent",
                color: active ? "var(--t-bg)" : "var(--t-muted)",
                fontWeight: active ? 700 : 400,
                border: "none",
                cursor: "pointer",
              }}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* ── Right: nav groups + meta ── */}
      <div className="flex items-center gap-1.5">

        {/* 3D Worlds — compact icon group */}
        <div
          className="flex items-center"
          style={{ border: "1px solid #334466", borderRadius: 6, overflow: "hidden" }}
          title="3D Worlds"
        >
          {([
            { path: "/omniverse", icon: "⬡", label: "Omniverse", color: "#8855ff" },
            { path: "/metaverse", icon: "◎", label: "Metaverse", color: "#00ccff" },
            { path: "/usd-viewer",icon: "◈", label: "USD Viewer",color: "#22eeff" },
          ]).map(({ path, icon, label, color }, i) => (
            <button
              key={path}
              onClick={() => navigate(path)}
              title={label}
              style={{
                width: 28, height: 26,
                display: "flex", alignItems: "center", justifyContent: "center",
                background: "transparent",
                border: "none",
                borderLeft: i > 0 ? "1px solid #334466" : "none",
                color,
                fontSize: 13,
                cursor: "pointer",
                transition: "background 0.15s ease",
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = color + "22")}
              onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
            >
              {icon}
            </button>
          ))}
        </div>

        <div className="nav-sep" />

        {/* Tools nav */}
        <button className="nav-btn" onClick={() => navigate("/features")} title="All Features & Modules">
          ◈ FEATURES
        </button>
        <button className="nav-btn" onClick={() => navigate("/liquidity")} title="Liquidity Walls & OI Scanner">
          ≋ WALLS
        </button>
        <button className="nav-btn" onClick={() => navigate("/api-keys")} title="API Key Management">
          ⚙ KEYS
        </button>

        <div className="nav-sep" />

        {/* Trade CTA */}
        <button
          className="nav-btn nav-btn-accent"
          onClick={() => navigate("/trade")}
          title="Open Paper Trading Exchange"
          style={{ color: colors.accent, borderColor: colors.accent + "55", backgroundColor: colors.accent + "14" }}
        >
          ⬡ TRADE
        </button>

        <div className="nav-sep" />

        {/* Portfolio + mode badge */}
        <PortfolioSelector
          portfolios={portfolioEntities}
          activeId={activePortfolioId}
          onSelect={onPortfolioSelect}
          onCreated={onPortfolioCreated}
        />
        <div
          className="font-mono rounded border"
          style={{
            fontSize: 10, padding: "3px 8px", letterSpacing: "0.1em",
            ...(isLive
              ? { borderColor: colors.accent2 + "88", color: colors.accent2, backgroundColor: colors.accent2 + "14" }
              : { borderColor: colors.bull    + "55", color: colors.bull,    backgroundColor: colors.bull    + "10" }),
          }}
        >
          {isLive ? "⚡ LIVE" : "◉ PAPER"}
        </div>

        {/* Signal count pill */}
        <div
          className="font-mono rounded"
          title={`${signalCount} AI signals received`}
          style={{
            fontSize: 10, padding: "3px 7px", letterSpacing: "0.05em",
            color: "var(--t-green)", backgroundColor: "var(--t-green)" + "12",
            border: "1px solid var(--t-green)" + "30",
            cursor: "default",
          }}
        >
          {signalCount} SIG
        </div>

        <ThemeSwitch />

        <div className="font-mono" style={{ fontSize: 11, color: "var(--t-muted)", minWidth: 62, textAlign: "right" }}>
          {time}
        </div>
      </div>
    </header>
  );
}

// ─── Arbitrage Matrix Panel ───────────────────────────────────────────────────

function ArbMatrixPanel({ opportunities }: { opportunities: ArbitrageOpportunity[] }) {
  const { colors } = useTheme();
  const [expanded, setExpanded] = useState(false);

  const shown = expanded ? opportunities : opportunities.slice(0, 3);
  const ARB_BLUE = "#00A0FF";

  return (
    <div
      className="cyber-panel"
      style={{ backgroundColor: "var(--t-panel)", border: `1px solid ${ARB_BLUE}55` }}
    >
      <div
        className="flex items-center justify-between px-3 py-2 border-b cursor-pointer"
        style={{ borderColor: ARB_BLUE + "40" }}
        onClick={() => setExpanded((x) => !x)}
      >
        <div style={{ fontFamily: "monospace", fontSize: 12, fontWeight: 700, color: ARB_BLUE, letterSpacing: "0.08em" }}>
          ⚡ ARB MATRIX · {opportunities.length} OPP{opportunities.length !== 1 ? "S" : ""}
        </div>
        <div style={{ fontFamily: "monospace", fontSize: 12, color: ARB_BLUE, opacity: 0.7 }}>
          {expanded ? "▲" : "▼"}
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 3, padding: "6px 5px" }}>
        {shown.map((o) => (
          <div
            key={o.id}
            style={{
              padding: "6px 10px", borderRadius: 4,
              backgroundColor: ARB_BLUE + "0e",
              border: `1px solid ${ARB_BLUE}30`,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 3 }}>
              <div style={{ fontFamily: "monospace", fontSize: 12, fontWeight: 700, color: ARB_BLUE }}>
                {o.ticker} · {o.type === "spatial" ? "SPATIAL" : "TRI"}
              </div>
              <div style={{
                fontFamily: "monospace", fontSize: 13, fontWeight: 800,
                color: o.net_profit_pct >= 1 ? colors.bull : ARB_BLUE,
              }}>
                +{o.net_profit_pct.toFixed(3)}%
              </div>
            </div>
            <div style={{ fontFamily: "monospace", fontSize: 11, color: "var(--t-muted)", lineHeight: 1.5 }}>
              {o.buy_exchange} → {o.sell_exchange}
            </div>
            {expanded && (
              <div style={{ marginTop: 5, display: "flex", flexDirection: "column", gap: 2 }}>
                {o.path.map((step, i) => (
                  <div key={i} style={{ fontFamily: "monospace", fontSize: 11, color: "var(--t-muted)" }}>
                    {i + 1}. {step}
                  </div>
                ))}
                <div style={{ fontFamily: "monospace", fontSize: 11, color: "var(--t-muted)", marginTop: 3 }}>
                  Fees: {o.fees_pct.toFixed(3)}% · Transfer: {o.transfer_cost_pct.toFixed(3)}%
                </div>
              </div>
            )}
          </div>
        ))}
        {!expanded && opportunities.length > 3 && (
          <div
            onClick={() => setExpanded(true)}
            style={{ fontFamily: "monospace", fontSize: 11, color: ARB_BLUE, textAlign: "center", cursor: "pointer", padding: "4px 0", opacity: 0.7 }}
          >
            +{opportunities.length - 3} more — expand ▼
          </div>
        )}
      </div>
    </div>
  );
}

// ─── App inner (inside ThemeProvider) ────────────────────────────────────────

function AppInner() {
  const { on, connected } = useWebSocket(WS_URL);

  const [activeTab, setActiveTab]     = useState<ViewTab>("bubbles");
  const [signals, setSignals]         = useState<AISignal[]>([]);
  const [prices, setPrices]           = useState<PriceEntry[]>([]);
  const [hypeStats, setHypeStats]     = useState<HypeStats[]>([]);
  const [portfolio, setPortfolio]     = useState<Portfolio | null>(null);
  const [influencers, setInfluencers] = useState<Influencer[]>([]);
  const [whaleStats, setWhaleStats]   = useState<WhaleStat[]>([]);
  const [isLive, setIsLive]           = useState(false);
  const [pnlHistory, setPnlHistory]   = useState<{ time: string; pnl: number }[]>([]);
  const [selectedNode, setSelectedNode] = useState<BubbleNode | null>(null);

  // Portfolio workspace
  const [portfolioEntities, setPortfolioEntities] = useState<PortfolioEntity[]>([]);
  const [activePortfolioId, setActivePortfolioId] = useState<number | null>(null);
  const [activePortfolioHoldings, setActivePortfolioHoldings] = useState<PortfolioHolding[] | null>(null);

  // Arbitrage + derivatives
  const [arbData, setArbData]       = useState<ArbitrageState>({ opportunities: [], arb_map: {} });
  const [maxPainMap, setMaxPainMap] = useState<Record<string, number>>({});

  // ─── WebSocket subscriptions ───────────────────────────────────────────────
  useEffect(() => {
    const offs = [
      on("ai_signal", (data) => {
        const sig = data as AISignal;
        setSignals((prev) => {
          const next = [sig, ...prev];
          return next.length > MAX_SIGNALS ? next.slice(0, MAX_SIGNALS) : next;
        });
      }),
      on("price_update", (data) => setPrices(data as PriceEntry[])),
      on("hype_update",  (data) => setHypeStats(data as HypeStats[])),
      on("whale_update", (data) => setWhaleStats(data as WhaleStat[])),
      on("portfolio_update", (data) => {
        const p = data as Portfolio;
        setPortfolio(p);
        setPnlHistory((prev) => {
          const next = [...prev, { time: new Date().toLocaleTimeString(), pnl: p.net_pnl }];
          return next.length > 120 ? next.slice(-120) : next;
        });
      }),
      on("influencer_update", (data) => setInfluencers(data as Influencer[])),
      on("config_update", (data) => {
        const cfg = data as { live_trading_enabled: boolean };
        setIsLive(cfg.live_trading_enabled);
      }),
      on("arbitrage_update", (data) => setArbData(data as ArbitrageState)),
      on("derivatives_update", (data) => {
        const d = data as Record<string, { max_pain_price?: number }>;
        const mp: Record<string, number> = {};
        for (const [cur, info] of Object.entries(d)) {
          if (info.max_pain_price) mp[cur] = info.max_pain_price;
        }
        setMaxPainMap(mp);
      }),
    ];
    return () => offs.forEach((off) => off?.());
  }, [on]);

  // ─── Bootstrap REST ────────────────────────────────────────────────────────
  useEffect(() => {
    fetch("/api/portfolio").then((r) => r.json()).then(setPortfolio).catch(() => {});
    fetch("/api/influencers").then((r) => r.json()).then(setInfluencers).catch(() => {});
    fetch("/api/top100")
      .then((r) => r.json())
      .then((coins: any[]) =>
        setPrices(coins.map((c) => ({
          symbol: c.symbol,
          price: c.price,
          change_24h: c.change_24h,
          volume_24h: c.volume_24h,
          rank: c.rank,
        })))
      ).catch(() => {});
    fetch("/api/whale")
      .then((r) => r.json())
      .then(setWhaleStats)
      .catch(() => {});
    fetch("/api/config")
      .then((r) => r.json())
      .then((cfg) => setIsLive(cfg.live_trading_enabled))
      .catch(() => {});
    fetch("/api/portfolios")
      .then((r) => r.json())
      .then(setPortfolioEntities)
      .catch(() => {});
    fetch("/api/arbitrage")
      .then((r) => r.json())
      .then((d) => setArbData(d as ArbitrageState))
      .catch(() => {});
    Promise.all(
      ["BTC", "ETH"].map((cur) =>
        fetch(`/api/derivatives/${cur}/max-pain`)
          .then((r) => r.ok ? r.json() : null)
          .catch(() => null)
      )
    ).then(([btcMp, ethMp]) => {
      const mp: Record<string, number> = {};
      if (btcMp?.max_pain_price) mp["BTC"] = btcMp.max_pain_price;
      if (ethMp?.max_pain_price) mp["ETH"] = ethMp.max_pain_price;
      if (Object.keys(mp).length) setMaxPainMap(mp);
    });
    fetch("/api/signals")
      .then((r) => r.json())
      .then((rows: any[]) => {
        setSignals(
          rows.map((r) => ({
            id: r.id,
            ticker: r.ticker,
            isTop100: r.is_top100,
            catalyst: r.catalyst,
            sentiment: r.sentiment,
            confidence: r.confidence,
            sarcasmDetected: r.sarcasm_detected,
            extractedTextSummary: r.extracted_text_summary ?? "",
            handle: r.source_handle,
            sourceText: r.extracted_text_summary ?? "",
            timestamp: r.created_at ?? new Date().toISOString(),
          }))
        );
      }).catch(() => {});
  }, []);

  const handlePortfolioSelect = useCallback(async (id: number | null) => {
    setActivePortfolioId(id);
    if (id === null) {
      setActivePortfolioHoldings(null);
      return;
    }
    try {
      const resp = await fetch(`/api/portfolios/${id}/holdings`);
      const holdings = await resp.json() as PortfolioHolding[];
      setActivePortfolioHoldings(holdings);
      // Refresh portfolio entity NAV
      const pe = await fetch("/api/portfolios").then((r) => r.json());
      setPortfolioEntities(pe);
    } catch {
      setActivePortfolioHoldings([]);
    }
  }, []);

  const handleTradingModeToggle = useCallback(async (newLive: boolean) => {
    const resp = await fetch("/api/config/trading-mode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ live_enabled: newLive }),
    });
    if (resp.ok) setIsLive(newLive);
  }, []);

  return (
    <div className="flex flex-col h-screen overflow-hidden" style={{ backgroundColor: "var(--t-bg)" }}>
      <Header
        connected={connected}
        isLive={isLive}
        signalCount={signals.length}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        portfolioEntities={portfolioEntities}
        activePortfolioId={activePortfolioId}
        onPortfolioSelect={handlePortfolioSelect}
        onPortfolioCreated={(p) => setPortfolioEntities((prev) => [...prev, p])}
      />

      {/* ── BUBBLES VIEW ── */}
      {activeTab === "bubbles" && (
        <div className="flex-1 flex overflow-hidden gap-2 p-2">
          {/* Main bubble canvas */}
          <div className="flex-1 overflow-hidden">
            <BubbleCanvas
              prices={prices}
              signals={signals}
              hypeStats={hypeStats}
              whaleStats={whaleStats}
              onSelectNode={setSelectedNode}
              portfolioHoldings={activePortfolioHoldings}
              portfolioName={portfolioEntities.find((p) => p.id === activePortfolioId)?.name ?? null}
              arbMap={arbData.arb_map}
              maxPainMap={maxPainMap}
            />
          </div>

          {/* Right sidebar — narrower companion panels */}
          <div className="w-[260px] flex flex-col gap-2 overflow-hidden">
            {arbData.opportunities.length > 0 && (
              <div className="shrink-0 overflow-hidden">
                <ArbMatrixPanel opportunities={arbData.opportunities} />
              </div>
            )}
            <div className="flex-1 min-h-0 overflow-hidden">
              <CatalystTerminal signals={signals} />
            </div>
            <div className="h-[220px] shrink-0 overflow-hidden">
              <PortfolioPanel portfolio={portfolio} pnlHistory={pnlHistory} />
            </div>
          </div>
        </div>
      )}

      {/* ── TERMINAL VIEW ── */}
      {activeTab === "terminal" && (
        <div className="flex-1 grid grid-cols-[1fr_340px_260px] grid-rows-[1fr_260px] gap-2 p-2 overflow-hidden">
          <div className="row-span-1 overflow-hidden">
            <CatalystTerminal signals={signals} />
          </div>
          <div className="overflow-hidden">
            <HeatGrid prices={prices} hypeStats={hypeStats} />
          </div>
          <div className="overflow-hidden">
            <PortfolioPanel portfolio={portfolio} pnlHistory={pnlHistory} />
          </div>
          <div className="overflow-hidden">
            <HypeDecayClock stats={hypeStats} />
          </div>
          <div className="overflow-hidden">
            <InfluencerScorecard influencers={influencers} />
          </div>
          <div className="overflow-hidden">
            <KillSwitch isLive={isLive} onToggle={handleTradingModeToggle} />
          </div>
        </div>
      )}

      {/* ── TRADE VIEW ── */}
      {activeTab === "trade" && (
        <div className="flex-1 overflow-hidden">
          <PaperTradingDesk portfolio={portfolio} prices={prices} />
        </div>
      )}

      {/* ── Inspection Drawer (overlays everything) ── */}
      <InspectionDrawer
        node={selectedNode}
        influencers={influencers}
        hypeStats={hypeStats}
        onClose={() => setSelectedNode(null)}
      />

      {/* Footer */}
      <footer
        className="flex items-center justify-between px-5 shrink-0"
        style={{
          height: 28,
          borderTop: "1px solid var(--t-border)",
          backgroundColor: "var(--t-panel)",
        }}
      >
        <span className="font-mono" style={{ fontSize: 10, color: "var(--t-muted)", letterSpacing: "0.05em" }}>
          AI CRYPTO HUB v2.0 · Claude sentiment · Whale Shadow · CCXT execution
        </span>
        <div className="flex items-center gap-3">
          <span className="font-mono" style={{ fontSize: 10, color: "var(--t-muted)" }}>
            Risk: 2% / trade · 3% trail · conf &gt;0.88
          </span>
          <div style={{ width: 1, height: 12, backgroundColor: "var(--t-border)" }} />
          <span className="font-mono" style={{ fontSize: 10, color: "var(--t-muted)" }}>
            {new Date().toUTCString().split(" ").slice(0, 4).join(" ")} UTC
          </span>
        </div>
      </footer>
    </div>
  );
}

// ─── Root export ──────────────────────────────────────────────────────────────

export default function App() {
  return <AppInner />;
}
