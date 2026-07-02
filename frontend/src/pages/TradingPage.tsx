import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import {
  AreaChart, Area, XAxis, YAxis, Tooltip,
  ResponsiveContainer, ReferenceLine,
} from "recharts";
import { useTheme } from "../lib/theme";
import { useWebSocket } from "../hooks/useWebSocket";
import type {
  PriceEntry, Portfolio, OpenPosition, ClosedTrade,
  AISignal, PortfolioEntity, MarketRegime, StrategyRecord, CompiledStrategy,
} from "../lib/types";

const WS_URL = `ws://${window.location.host}/ws`;

// ── Formatters ────────────────────────────────────────────────────────────────

function fp(v: number | null | undefined): string {
  if (v == null) return "—";
  if (v >= 10_000) return v.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (v >= 1000)   return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (v >= 1)      return v.toFixed(4);
  return v.toFixed(6);
}

// For <input type="number"> — no locale commas, browser-safe
function fInp(v: number): string {
  if (v >= 1000) return v.toFixed(2);
  if (v >= 1)    return v.toFixed(4);
  return v.toFixed(6);
}

function fu(v: number, sign = true): string {
  const s = sign && v >= 0 ? "+" : v < 0 ? "" : "";
  return `${sign && v >= 0 ? "+" : ""}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fb(v: number): string {
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function pct(v: number): string { return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`; }

// ── Shared cell style ─────────────────────────────────────────────────────────

const TD = (bg?: string): React.CSSProperties => ({
  padding: "6px 10px",
  fontFamily: "monospace",
  fontSize: 11,
  whiteSpace: "nowrap",
  borderBottom: "1px solid rgba(255,255,255,0.04)",
  backgroundColor: bg ?? "transparent",
});

const TH_S: React.CSSProperties = {
  padding: "5px 10px",
  fontFamily: "monospace",
  fontSize: 8,
  letterSpacing: "0.08em",
  textTransform: "uppercase",
  color: "var(--t-muted)",
  textAlign: "left",
  borderBottom: "1px solid var(--t-border)",
  backgroundColor: "rgba(0,0,0,0.3)",
  position: "sticky",
  top: 0,
  zIndex: 1,
  whiteSpace: "nowrap",
};

// ── useExchangeData ───────────────────────────────────────────────────────────

function useExchangeData() {
  const { on, connected } = useWebSocket(WS_URL);
  const [prices, setPrices]       = useState<PriceEntry[]>([]);
  const [portfolio, setPortfolio] = useState<Portfolio | null>(null);
  const [signals, setSignals]     = useState<AISignal[]>([]);
  const [portfolioEntities, setPortfolioEntities] = useState<PortfolioEntity[]>([]);
  const [pnlHistory, setPnlHistory] = useState<{time: string; pnl: number}[]>([]);
  const [regime, setRegime]         = useState<MarketRegime | null>(null);

  useEffect(() => {
    const offs = [
      on("price_update",   (d) => setPrices(d as PriceEntry[])),
      on("regime_update",  (d) => setRegime(d as MarketRegime)),
      on("portfolio_update", (d) => {
        const p = d as Portfolio;
        setPortfolio(p);
        setPnlHistory((prev) => {
          const next = [...prev, { time: new Date().toLocaleTimeString(), pnl: p.net_pnl }];
          return next.length > 200 ? next.slice(-200) : next;
        });
      }),
      on("ai_signal", (d) => {
        const sig = d as AISignal;
        setSignals((prev) => {
          const next = [sig, ...prev];
          return next.length > 100 ? next.slice(0, 100) : next;
        });
      }),
    ];
    return () => offs.forEach((f) => f?.());
  }, [on]);

  useEffect(() => {
    fetch("/api/portfolio").then((r) => r.json()).then(setPortfolio).catch(() => {});
    fetch("/api/top100").then((r) => r.json()).then((coins: any[]) =>
      setPrices(coins.map((c) => ({
        symbol: c.symbol, price: c.price,
        change_24h: c.change_24h, volume_24h: c.volume_24h, rank: c.rank,
      })))
    ).catch(() => {});
    fetch("/api/portfolios").then((r) => r.json()).then(setPortfolioEntities).catch(() => {});
    fetch("/api/regime").then((r) => r.json()).then(setRegime).catch(() => {});
  }, []);

  const refreshPortfolios = useCallback(() => {
    fetch("/api/portfolios").then((r) => r.json()).then(setPortfolioEntities).catch(() => {});
  }, []);

  return { connected, prices, portfolio, signals, portfolioEntities, pnlHistory, regime, setPortfolioEntities, refreshPortfolios };
}

// ── Market List ───────────────────────────────────────────────────────────────

function MarketsList({
  prices, selected, onSelect,
}: { prices: PriceEntry[]; selected: string; onSelect: (t: string) => void }) {
  const { colors } = useTheme();
  const [q, setQ] = useState("");

  const list = useMemo(() => {
    const filtered = q
      ? prices.filter((p) => p.symbol.includes(q.toUpperCase()))
      : [...prices];
    return filtered.sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999));
  }, [prices, q]);

  return (
    <div style={{
      width: 200, flexShrink: 0, display: "flex", flexDirection: "column",
      borderRight: "1px solid var(--t-border)", backgroundColor: "var(--t-panel)",
    }}>
      <div style={{ padding: "10px 10px 6px", borderBottom: "1px solid var(--t-border)", flexShrink: 0 }}>
        <div style={{ fontFamily: "monospace", fontSize: 8, letterSpacing: "0.1em", color: colors.accent, marginBottom: 6 }}>
          MARKETS
        </div>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search…"
          style={{
            width: "100%", boxSizing: "border-box",
            backgroundColor: "rgba(0,0,0,0.4)",
            border: "1px solid var(--t-border)", borderRadius: 2,
            padding: "4px 8px", fontFamily: "monospace", fontSize: 10,
            color: "var(--t-text)", outline: "none",
          }}
        />
      </div>
      <div style={{ flex: 1, overflowY: "auto" }}>
        {list.map((p, i) => {
          const chg = p.change_24h ?? 0;
          const sel = p.symbol === selected;
          return (
            <button
              key={p.symbol}
              onClick={() => onSelect(p.symbol)}
              style={{
                display: "flex", alignItems: "center",
                width: "100%", padding: "6px 10px",
                borderBottom: "1px solid rgba(255,255,255,0.03)",
                backgroundColor: sel ? colors.accent + "22" : i % 2 === 0 ? "transparent" : "rgba(0,0,0,0.1)",
                cursor: "pointer", border: "none", outline: "none", textAlign: "left",
              }}
            >
              <div style={{ flex: 1 }}>
                <div style={{ fontFamily: "monospace", fontSize: 11, fontWeight: 700, color: sel ? colors.accent : "var(--t-text)" }}>
                  {p.symbol}
                </div>
                <div style={{ fontFamily: "monospace", fontSize: 9, color: "var(--t-muted)" }}>
                  {fp(p.price)}
                </div>
              </div>
              <div style={{
                fontFamily: "monospace", fontSize: 9, fontWeight: 600,
                color: chg >= 0 ? colors.bull : colors.bear,
              }}>
                {chg >= 0 ? "+" : ""}{chg.toFixed(2)}%
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ── Asset Panel (center) ──────────────────────────────────────────────────────

type CenterTab = "chart" | "positions" | "history" | "analytics" | "portfolios" | "strategies";

function AssetPanel({
  ticker, prices, portfolio, signals, pnlHistory, portfolioEntities,
  onPortfolioEntitiesChange, onClosePosition,
}: {
  ticker: string;
  prices: PriceEntry[];
  portfolio: Portfolio | null;
  signals: AISignal[];
  pnlHistory: {time: string; pnl: number}[];
  portfolioEntities: PortfolioEntity[];
  onPortfolioEntitiesChange: (e: PortfolioEntity[]) => void;
  onClosePosition: (id: number) => void;
}) {
  const { colors } = useTheme();
  const [tab, setTab] = useState<CenterTab>("chart");

  const entry = prices.find((p) => p.symbol === ticker);
  const livePrice = entry?.price ?? null;
  const chg = entry?.change_24h ?? 0;
  const vol = entry?.volume_24h ?? null;

  // Track real-time price for mini chart
  const [priceHistory, setPriceHistory] = useState<{t: string; v: number}[]>([]);
  const { on } = useWebSocket(WS_URL);
  useEffect(() => {
    return on("price_update", (d) => {
      const ps = d as PriceEntry[];
      const found = ps.find((p) => p.symbol === ticker);
      if (found?.price) {
        setPriceHistory((prev) => {
          const next = [...prev, { t: new Date().toLocaleTimeString(), v: found.price! }];
          return next.length > 120 ? next.slice(-120) : next;
        });
      }
    });
  }, [on, ticker]);

  // Reset chart when ticker changes
  useEffect(() => { setPriceHistory([]); }, [ticker]);

  const openPos = portfolio?.open_positions.find((p) => p.ticker === ticker) ?? null;
  const tickerSignals = signals.filter((s) => s.ticker === ticker).slice(0, 5);

  const TABS: { id: CenterTab; label: string }[] = [
    { id: "chart",      label: "CHART" },
    { id: "positions",  label: `POSITIONS (${portfolio?.open_positions.length ?? 0})` },
    { id: "history",    label: `HISTORY (${portfolio?.closed_trades.length ?? 0})` },
    { id: "analytics",  label: "ANALYTICS" },
    { id: "portfolios", label: "PORTFOLIOS" },
    { id: "strategies", label: "STRATEGIES" },
  ];

  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
      {/* Tab bar */}
      <div style={{
        display: "flex", alignItems: "flex-end", flexShrink: 0,
        borderBottom: "1px solid var(--t-border)",
        backgroundColor: "rgba(0,0,0,0.2)", paddingLeft: 8,
      }}>
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            style={{
              padding: "8px 14px 6px",
              fontFamily: "monospace", fontSize: 9, letterSpacing: "0.07em",
              color: tab === t.id ? colors.accent : "var(--t-muted)",
              borderBottom: tab === t.id ? `2px solid ${colors.accent}` : "2px solid transparent",
              backgroundColor: "transparent", border: "none", cursor: "pointer", outline: "none",
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Content */}
      <div style={{ flex: 1, overflow: "auto" }}>
        {tab === "chart" && (
          <ChartTab
            ticker={ticker} livePrice={livePrice} chg={chg} vol={vol}
            priceHistory={priceHistory} openPos={openPos}
            tickerSignals={tickerSignals} colors={colors}
            onClosePosition={() => openPos && onClosePosition(openPos.id)}
          />
        )}
        {tab === "positions"  && <PositionsTab positions={portfolio?.open_positions ?? []} colors={colors} onClose={onClosePosition} />}
        {tab === "history"    && <HistoryTab   trades={portfolio?.closed_trades ?? []}      colors={colors} />}
        {tab === "analytics"  && <AnalyticsTab  trades={portfolio?.closed_trades ?? []} portfolio={portfolio} pnlHistory={pnlHistory} colors={colors} />}
        {tab === "portfolios"  && <PortfoliosTab  entities={portfolioEntities} onChange={onPortfolioEntitiesChange} colors={colors} />}
        {tab === "strategies"  && <StrategiesTab  colors={colors} />}
      </div>
    </div>
  );
}

// ── Chart Tab ─────────────────────────────────────────────────────────────────

function ChartTab({
  ticker, livePrice, chg, vol, priceHistory, openPos, tickerSignals, colors, onClosePosition,
}: {
  ticker: string; livePrice: number | null; chg: number; vol: number | null;
  priceHistory: {t: string; v: number}[];
  openPos: OpenPosition | null;
  tickerSignals: AISignal[];
  colors: ReturnType<typeof useTheme>["colors"];
  onClosePosition: () => void;
}) {
  const pnlColor = openPos
    ? openPos.unrealized_pnl > 0 ? colors.bull : openPos.unrealized_pnl < 0 ? colors.bear : "var(--t-muted)"
    : "var(--t-muted)";

  return (
    <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 20 }}>
      {/* Price display */}
      <div>
        <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
          <span style={{ fontFamily: "monospace", fontSize: 36, fontWeight: 800, color: "var(--t-text)", letterSpacing: "-0.02em" }}>
            {fp(livePrice)}
          </span>
          <span style={{
            fontFamily: "monospace", fontSize: 18, fontWeight: 600,
            color: chg >= 0 ? colors.bull : colors.bear,
          }}>
            {pct(chg)}
          </span>
          <span style={{ fontFamily: "monospace", fontSize: 11, color: "var(--t-muted)" }}>24H</span>
        </div>
        <div style={{ display: "flex", gap: 20, marginTop: 6 }}>
          {vol && (
            <span style={{ fontFamily: "monospace", fontSize: 10, color: "var(--t-muted)" }}>
              VOL <span style={{ color: "var(--t-text)" }}>
                {vol >= 1e9 ? `$${(vol / 1e9).toFixed(2)}B` : `$${(vol / 1e6).toFixed(2)}M`}
              </span>
            </span>
          )}
          <span style={{ fontFamily: "monospace", fontSize: 10, color: "var(--t-muted)" }}>
            PAIR <span style={{ color: "var(--t-text)" }}>{ticker}/USD</span>
          </span>
          <span style={{ fontFamily: "monospace", fontSize: 10, color: "var(--t-muted)" }}>
            TYPE <span style={{ color: "var(--t-text)" }}>SPOT · PAPER</span>
          </span>
        </div>
      </div>

      {/* Live price chart */}
      {priceHistory.length > 2 && (
        <div style={{ border: "1px solid var(--t-border)", borderRadius: 4, padding: "12px 0 0", backgroundColor: "rgba(0,0,0,0.2)" }}>
          <div style={{ fontFamily: "monospace", fontSize: 8, color: "var(--t-muted)", letterSpacing: "0.08em", paddingLeft: 12, marginBottom: 4 }}>
            {ticker} LIVE PRICE
          </div>
          <ResponsiveContainer width="100%" height={140}>
            <AreaChart data={priceHistory} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id="priceGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={colors.accent} stopOpacity={0.25} />
                  <stop offset="95%" stopColor={colors.accent} stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis dataKey="t" hide />
              <YAxis hide domain={["auto", "auto"]} />
              <Tooltip
                contentStyle={{ backgroundColor: "var(--t-panel)", border: "1px solid var(--t-border)", fontFamily: "monospace", fontSize: 9, padding: "2px 8px" }}
                formatter={(v: number) => [`$${v.toLocaleString()}`, ticker]}
                labelStyle={{ display: "none" }}
              />
              {openPos && <ReferenceLine y={openPos.entry_price} stroke={colors.accent2} strokeDasharray="4 2" strokeWidth={1} />}
              {openPos && <ReferenceLine y={openPos.stop_loss_price} stroke={colors.bear} strokeDasharray="4 2" strokeWidth={1} />}
              {openPos?.take_profit_price && <ReferenceLine y={openPos.take_profit_price} stroke={colors.bull} strokeDasharray="4 2" strokeWidth={1} />}
              <Area type="monotone" dataKey="v" stroke={colors.accent} strokeWidth={1.5} fill="url(#priceGrad)" dot={false} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
          {openPos && (
            <div style={{ display: "flex", gap: 16, padding: "4px 12px 8px", fontFamily: "monospace", fontSize: 8, color: "var(--t-muted)" }}>
              <span style={{ color: colors.accent2 }}>── ENTRY {fp(openPos.entry_price)}</span>
              <span style={{ color: colors.bear }}>── S/L {fp(openPos.stop_loss_price)}</span>
              {openPos.take_profit_price && <span style={{ color: colors.bull }}>── T/P {fp(openPos.take_profit_price)}</span>}
            </div>
          )}
        </div>
      )}

      {priceHistory.length <= 2 && (
        <div style={{ border: "1px solid var(--t-border)", borderRadius: 4, height: 160, display: "flex", alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.2)" }}>
          <div style={{ fontFamily: "monospace", fontSize: 9, color: "var(--t-muted)" }}>
            Chart building… receiving live price ticks
          </div>
        </div>
      )}

      {/* Your position card */}
      {openPos ? (
        <div style={{ border: `1px solid ${colors.accent}44`, borderRadius: 4, padding: 16, backgroundColor: colors.accent + "0a" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 12 }}>
            <div>
              <div style={{ fontFamily: "monospace", fontSize: 8, color: colors.accent, letterSpacing: "0.1em", marginBottom: 4 }}>
                YOUR OPEN POSITION
              </div>
              <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                <span style={{ fontFamily: "monospace", fontSize: 14, fontWeight: 700, color: "var(--t-text)" }}>
                  BUY {openPos.quantity.toFixed(openPos.quantity < 0.01 ? 6 : 4)} {ticker}
                </span>
                <span style={{
                  fontFamily: "monospace", fontSize: 13, fontWeight: 700, color: pnlColor,
                  textShadow: `0 0 8px ${pnlColor}66`,
                }}>
                  {fu(openPos.unrealized_pnl)}
                </span>
              </div>
            </div>
            <button
              onClick={onClosePosition}
              style={{
                padding: "6px 16px", fontFamily: "monospace", fontSize: 10, fontWeight: 700,
                color: colors.bear, backgroundColor: colors.bear + "22",
                border: `1px solid ${colors.bear}66`, borderRadius: 3, cursor: "pointer",
                letterSpacing: "0.08em",
              }}
            >
              CLOSE POSITION
            </button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: "8px 0" }}>
            {[
              ["ENTRY", fp(openPos.entry_price), "var(--t-text)"],
              ["CURRENT", fp(openPos.current_price), colors.accent],
              ["STOP LOSS", fp(openPos.stop_loss_price), colors.bear],
              ["TAKE PROFIT", openPos.take_profit_price ? fp(openPos.take_profit_price) : "—", colors.bull],
              ["ALLOCATED", fb(openPos.allocated_usd), "var(--t-text)"],
              ["P&L", fu(openPos.unrealized_pnl), pnlColor],
              ["ROI", pct((openPos.unrealized_pnl / openPos.allocated_usd) * 100), pnlColor],
              ["SOURCE", openPos.is_manual ? "MANUAL" : "AI SIGNAL", openPos.is_manual ? colors.accent2 : "var(--t-muted)"],
            ].map(([label, value, color]) => (
              <div key={label as string}>
                <div style={{ fontFamily: "monospace", fontSize: 7, color: "var(--t-muted)", letterSpacing: "0.07em" }}>{label}</div>
                <div style={{ fontFamily: "monospace", fontSize: 11, fontWeight: 600, color: color as string }}>{value}</div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div style={{ border: "1px solid var(--t-border)", borderRadius: 4, padding: 14, backgroundColor: "rgba(0,0,0,0.15)" }}>
          <div style={{ fontFamily: "monospace", fontSize: 8, color: "var(--t-muted)", letterSpacing: "0.1em", marginBottom: 4 }}>
            NO OPEN POSITION
          </div>
          <div style={{ fontFamily: "monospace", fontSize: 10, color: "var(--t-muted)" }}>
            Use the order panel → to open a BUY position for {ticker}
          </div>
        </div>
      )}

      {/* AI Signals for this ticker */}
      {tickerSignals.length > 0 && (
        <div>
          <div style={{ fontFamily: "monospace", fontSize: 8, letterSpacing: "0.1em", color: "var(--t-muted)", marginBottom: 8 }}>
            AI SIGNALS FOR {ticker}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {tickerSignals.map((sig) => (
              <div key={sig.id} style={{
                display: "flex", alignItems: "center", gap: 10,
                padding: "6px 10px", borderRadius: 3,
                border: "1px solid var(--t-border)",
                backgroundColor: sig.sentiment === "bullish" ? colors.bull + "0f" : sig.sentiment === "bearish" ? colors.bear + "0f" : "transparent",
              }}>
                <span style={{
                  fontFamily: "monospace", fontSize: 9, fontWeight: 700,
                  color: sig.sentiment === "bullish" ? colors.bull : sig.sentiment === "bearish" ? colors.bear : "var(--t-muted)",
                  minWidth: 56,
                }}>
                  {sig.sentiment.toUpperCase()}
                </span>
                <span style={{ fontFamily: "monospace", fontSize: 9, color: "var(--t-muted)" }}>
                  conf {(sig.confidence * 100).toFixed(0)}%
                </span>
                <span style={{ fontFamily: "monospace", fontSize: 9, color: "var(--t-muted)", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {sig.extractedTextSummary}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Positions Tab ─────────────────────────────────────────────────────────────

function PositionsTab({
  positions, colors, onClose,
}: { positions: OpenPosition[]; colors: ReturnType<typeof useTheme>["colors"]; onClose: (id: number) => void }) {
  const [closing, setClosing] = useState<number | null>(null);

  async function handleClose(id: number) {
    setClosing(id);
    await fetch(`/api/portfolio/close/${id}`, { method: "POST" });
    onClose(id);
    setClosing(null);
  }

  if (positions.length === 0) {
    return (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%", minHeight: 200 }}>
        <div style={{ fontFamily: "monospace", fontSize: 11, color: "var(--t-muted)" }}>No open positions</div>
      </div>
    );
  }

  const totalPnl = positions.reduce((s, p) => s + p.unrealized_pnl, 0);

  return (
    <table style={{ width: "100%", borderCollapse: "collapse" }}>
      <thead>
        <tr>
          {["Symbol", "Side", "Qty", "Entry", "S/L", "T/P", "Current", "P&L", "ROI", "Source", "Action"].map((h) => (
            <th key={h} style={TH_S}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {positions.map((pos, i) => {
          const pnlColor = pos.unrealized_pnl > 0 ? colors.bull : pos.unrealized_pnl < 0 ? colors.bear : "var(--t-muted)";
          const roi = pos.allocated_usd > 0 ? (pos.unrealized_pnl / pos.allocated_usd) * 100 : 0;
          const bg = i % 2 === 0 ? "transparent" : "rgba(0,0,0,0.12)";
          return (
            <tr key={pos.id}>
              <td style={{ ...TD(bg), fontWeight: 700, color: "var(--t-text)" }}>{pos.ticker}</td>
              <td style={{ ...TD(bg), color: colors.bull }}>BUY</td>
              <td style={{ ...TD(bg), color: "var(--t-text)" }}>{pos.quantity.toFixed(pos.quantity < 0.01 ? 6 : 4)}</td>
              <td style={{ ...TD(bg), color: "var(--t-text)" }}>{fp(pos.entry_price)}</td>
              <td style={{ ...TD(bg), color: colors.bear }}>{fp(pos.stop_loss_price)}</td>
              <td style={{ ...TD(bg), color: colors.bull }}>{pos.take_profit_price ? fp(pos.take_profit_price) : <span style={{ color: "var(--t-muted)" }}>—</span>}</td>
              <td style={{ ...TD(bg), color: colors.accent }}>{fp(pos.current_price)}</td>
              <td style={{ ...TD(bg), color: pnlColor, fontWeight: 700 }}>{fu(pos.unrealized_pnl)}</td>
              <td style={{ ...TD(bg), color: pnlColor, fontSize: 10 }}>{pct(roi)}</td>
              <td style={{ ...TD(bg), fontSize: 9 }}>
                <span style={{ color: pos.is_manual ? colors.accent2 : "var(--t-muted)", backgroundColor: (pos.is_manual ? colors.accent2 : "var(--t-muted)") + "22", padding: "1px 5px", borderRadius: 2 }}>
                  {pos.is_manual ? "MANUAL" : "AI"}
                </span>
              </td>
              <td style={TD(bg)}>
                <button
                  onClick={() => handleClose(pos.id)}
                  disabled={closing === pos.id}
                  style={{
                    padding: "3px 10px", fontFamily: "monospace", fontSize: 9, fontWeight: 700,
                    color: colors.bear, backgroundColor: colors.bear + "22",
                    border: `1px solid ${colors.bear}55`, borderRadius: 2, cursor: "pointer",
                  }}
                >
                  {closing === pos.id ? "…" : "SELL"}
                </button>
              </td>
            </tr>
          );
        })}
      </tbody>
      <tfoot>
        <tr style={{ borderTop: "1px solid var(--t-border)", backgroundColor: "rgba(0,0,0,0.3)" }}>
          <td colSpan={7} style={{ ...TD(), color: "var(--t-muted)", fontSize: 9 }}>
            {positions.length} open position{positions.length !== 1 ? "s" : ""}
          </td>
          <td colSpan={4} style={{ ...TD(), color: totalPnl >= 0 ? colors.bull : colors.bear, fontWeight: 700 }}>
            {fu(totalPnl)} unrealized
          </td>
        </tr>
      </tfoot>
    </table>
  );
}

// ── History Tab ───────────────────────────────────────────────────────────────

function HistoryTab({ trades, colors }: { trades: ClosedTrade[]; colors: ReturnType<typeof useTheme>["colors"] }) {
  if (trades.length === 0) {
    return (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%", minHeight: 200 }}>
        <div style={{ fontFamily: "monospace", fontSize: 11, color: "var(--t-muted)" }}>No trade history yet</div>
      </div>
    );
  }

  const sorted = [...trades].reverse();
  const totalPnl = trades.reduce((s, t) => s + t.pnl_usd, 0);

  return (
    <table style={{ width: "100%", borderCollapse: "collapse" }}>
      <thead>
        <tr>
          {["Symbol", "Side", "Entry Price", "Close Price", "Reason", "P&L", "Closed"].map((h) => (
            <th key={h} style={TH_S}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {sorted.map((t, i) => {
          const pnlColor = t.pnl_usd > 0 ? colors.bull : t.pnl_usd < 0 ? colors.bear : "var(--t-muted)";
          const bg = i % 2 === 0 ? "transparent" : "rgba(0,0,0,0.12)";
          const closedAt = t.closed_at ? new Date(t.closed_at).toLocaleString() : "—";
          const isStop = t.close_reason === "stop_loss";
          const isTP   = t.close_reason === "take_profit";
          return (
            <tr key={t.id}>
              <td style={{ ...TD(bg), fontWeight: 700, color: "var(--t-text)" }}>{t.ticker}</td>
              <td style={{ ...TD(bg), color: colors.bull }}>BUY</td>
              <td style={{ ...TD(bg), color: "var(--t-text)" }}>{fp(t.entry_price)}</td>
              <td style={{ ...TD(bg), color: "var(--t-text)" }}>{t.close_price ? fp(t.close_price) : "—"}</td>
              <td style={{ ...TD(bg) }}>
                <span style={{
                  fontFamily: "monospace", fontSize: 9, padding: "2px 6px", borderRadius: 2,
                  backgroundColor: isStop ? colors.bear + "22" : isTP ? colors.bull + "22" : "rgba(255,255,255,0.05)",
                  color: isStop ? colors.bear : isTP ? colors.bull : "var(--t-muted)",
                  textTransform: "uppercase", letterSpacing: "0.05em",
                }}>
                  {t.close_reason?.replace(/_/g, " ") ?? "—"}
                </span>
              </td>
              <td style={{ ...TD(bg), color: pnlColor, fontWeight: 700 }}>{fu(t.pnl_usd)}</td>
              <td style={{ ...TD(bg), color: "var(--t-muted)", fontSize: 10 }}>{closedAt}</td>
            </tr>
          );
        })}
      </tbody>
      <tfoot>
        <tr style={{ borderTop: "1px solid var(--t-border)", backgroundColor: "rgba(0,0,0,0.3)" }}>
          <td colSpan={5} style={{ ...TD(), color: "var(--t-muted)", fontSize: 9 }}>
            {trades.length} closed trade{trades.length !== 1 ? "s" : ""}
          </td>
          <td colSpan={2} style={{ ...TD(), color: totalPnl >= 0 ? colors.bull : colors.bear, fontWeight: 700 }}>
            {fu(totalPnl)} realized
          </td>
        </tr>
      </tfoot>
    </table>
  );
}

// ── Analytics Tab ─────────────────────────────────────────────────────────────

function AnalyticsTab({
  trades, portfolio, pnlHistory, colors,
}: {
  trades: ClosedTrade[];
  portfolio: Portfolio | null;
  pnlHistory: {time: string; pnl: number}[];
  colors: ReturnType<typeof useTheme>["colors"];
}) {
  const stats = useMemo(() => {
    if (trades.length === 0) return null;
    const wins   = trades.filter((t) => t.pnl_usd > 0);
    const losses = trades.filter((t) => t.pnl_usd <= 0);
    const sumWins    = wins.reduce((s, t) => s + t.pnl_usd, 0);
    const sumLosses  = Math.abs(losses.reduce((s, t) => s + t.pnl_usd, 0));
    const winRate    = (wins.length / trades.length) * 100;
    const profitFactor = sumLosses > 0 ? sumWins / sumLosses : (sumWins > 0 ? 99 : 0);
    const avgWin     = wins.length   > 0 ? sumWins   / wins.length   : 0;
    const avgLoss    = losses.length > 0 ? sumLosses / losses.length : 0;
    const bestPnl    = wins.length   > 0 ? Math.max(...wins.map((t) => t.pnl_usd))   : 0;
    const worstPnl   = losses.length > 0 ? Math.min(...losses.map((t) => t.pnl_usd)) : 0;
    const totalPnl   = trades.reduce((s, t) => s + t.pnl_usd, 0);

    // Per-ticker breakdown
    const byTicker: Record<string, {pnl: number; count: number}> = {};
    trades.forEach((t) => {
      if (!byTicker[t.ticker]) byTicker[t.ticker] = {pnl: 0, count: 0};
      byTicker[t.ticker].pnl += t.pnl_usd;
      byTicker[t.ticker].count += 1;
    });
    const byTickerArr = Object.entries(byTicker)
      .map(([ticker, d]) => ({ ticker, ...d }))
      .sort((a, b) => b.pnl - a.pnl);

    return { wins: wins.length, losses: losses.length, total: trades.length, winRate, profitFactor, avgWin, avgLoss, bestPnl, worstPnl, totalPnl, byTickerArr };
  }, [trades]);

  if (!stats) {
    return (
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: "100%", minHeight: 200, gap: 6 }}>
        <div style={{ fontFamily: "monospace", fontSize: 11, color: "var(--t-muted)" }}>No trade data yet</div>
        <div style={{ fontFamily: "monospace", fontSize: 9, color: "var(--t-muted)", opacity: 0.5 }}>Place your first trade to start tracking performance</div>
      </div>
    );
  }

  const balance = portfolio?.virtual_balance ?? 0;
  const equity  = balance + (portfolio?.unrealized_pnl ?? 0);

  return (
    <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 20 }}>
      {/* Key metrics grid */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10 }}>
        {[
          ["TOTAL TRADES",    String(stats.total),                                    "var(--t-text)"],
          ["WIN RATE",        `${stats.winRate.toFixed(1)}%`,                         stats.winRate >= 50 ? colors.bull : colors.bear],
          ["PROFIT FACTOR",   stats.profitFactor >= 99 ? "∞" : stats.profitFactor.toFixed(2), stats.profitFactor >= 1.5 ? colors.bull : stats.profitFactor < 1 ? colors.bear : "var(--t-text)"],
          ["NET P&L",         fu(stats.totalPnl),                                    stats.totalPnl >= 0 ? colors.bull : colors.bear],
          ["WINS / LOSSES",   `${stats.wins} / ${stats.losses}`,                     "var(--t-text)"],
          ["AVG WIN",         `+${fb(stats.avgWin)}`,                                colors.bull],
          ["AVG LOSS",        `-${fb(stats.avgLoss)}`,                               colors.bear],
          ["BEST TRADE",      fu(stats.bestPnl),                                     colors.bull],
          ["WORST TRADE",     fu(stats.worstPnl),                                    colors.bear],
          ["BALANCE",         fb(balance),                                            "var(--t-text)"],
          ["EQUITY",          fb(equity),                                             colors.accent],
          ["OPEN P&L",        fu(portfolio?.unrealized_pnl ?? 0),                    (portfolio?.unrealized_pnl ?? 0) >= 0 ? colors.bull : colors.bear],
        ].map(([label, value, color]) => (
          <div key={label as string} style={{ backgroundColor: "rgba(0,0,0,0.2)", border: "1px solid var(--t-border)", borderRadius: 4, padding: "10px 14px" }}>
            <div style={{ fontFamily: "monospace", fontSize: 7, color: "var(--t-muted)", letterSpacing: "0.08em", marginBottom: 4 }}>{label}</div>
            <div style={{ fontFamily: "monospace", fontSize: 14, fontWeight: 700, color: color as string }}>{value}</div>
          </div>
        ))}
      </div>

      {/* Equity curve */}
      {pnlHistory.length > 2 && (
        <div style={{ border: "1px solid var(--t-border)", borderRadius: 4, padding: "12px 0 0", backgroundColor: "rgba(0,0,0,0.2)" }}>
          <div style={{ fontFamily: "monospace", fontSize: 8, color: "var(--t-muted)", letterSpacing: "0.08em", paddingLeft: 12, marginBottom: 4 }}>EQUITY CURVE</div>
          <ResponsiveContainer width="100%" height={160}>
            <AreaChart data={pnlHistory} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id="eqGrad2" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={colors.accent} stopOpacity={0.3} />
                  <stop offset="95%" stopColor={colors.accent} stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis dataKey="time" hide />
              <YAxis hide domain={["auto", "auto"]} />
              <ReferenceLine y={0} stroke="var(--t-border)" strokeDasharray="3 3" />
              <Tooltip
                contentStyle={{ backgroundColor: "var(--t-panel)", border: "1px solid var(--t-border)", fontFamily: "monospace", fontSize: 9, padding: "3px 8px" }}
                formatter={(v: number) => [fu(v), "Net P&L"]}
                labelStyle={{ display: "none" }}
              />
              <Area type="monotone" dataKey="pnl" stroke={colors.accent} strokeWidth={1.5} fill="url(#eqGrad2)" dot={false} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* Win/loss bar */}
      <div style={{ border: "1px solid var(--t-border)", borderRadius: 4, padding: 14, backgroundColor: "rgba(0,0,0,0.2)" }}>
        <div style={{ fontFamily: "monospace", fontSize: 8, color: "var(--t-muted)", letterSpacing: "0.08em", marginBottom: 8 }}>WIN / LOSS RATIO</div>
        <div style={{ height: 12, borderRadius: 6, overflow: "hidden", display: "flex", backgroundColor: "rgba(0,0,0,0.3)" }}>
          <div style={{ flex: stats.wins, backgroundColor: colors.bull, opacity: 0.8 }} />
          <div style={{ flex: stats.losses, backgroundColor: colors.bear, opacity: 0.8 }} />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: 4 }}>
          <span style={{ fontFamily: "monospace", fontSize: 9, color: colors.bull }}>{stats.wins} wins ({stats.winRate.toFixed(0)}%)</span>
          <span style={{ fontFamily: "monospace", fontSize: 9, color: colors.bear }}>{stats.losses} losses ({(100 - stats.winRate).toFixed(0)}%)</span>
        </div>
      </div>

      {/* Per-ticker breakdown */}
      {stats.byTickerArr.length > 0 && (
        <div>
          <div style={{ fontFamily: "monospace", fontSize: 8, color: "var(--t-muted)", letterSpacing: "0.08em", marginBottom: 8 }}>P&L BY ASSET</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {stats.byTickerArr.slice(0, 10).map((row) => (
              <div key={row.ticker} style={{ display: "flex", alignItems: "center", gap: 10, padding: "5px 10px", backgroundColor: "rgba(0,0,0,0.15)", border: "1px solid var(--t-border)", borderRadius: 3 }}>
                <span style={{ fontFamily: "monospace", fontSize: 11, fontWeight: 700, color: "var(--t-text)", minWidth: 50 }}>{row.ticker}</span>
                <span style={{ fontFamily: "monospace", fontSize: 9, color: "var(--t-muted)" }}>{row.count} trade{row.count !== 1 ? "s" : ""}</span>
                <div style={{ flex: 1, height: 3, borderRadius: 2, backgroundColor: "rgba(0,0,0,0.3)", overflow: "hidden" }}>
                  <div style={{ height: "100%", width: `${Math.min(Math.abs(row.pnl) / (stats.bestPnl || 1) * 100, 100)}%`, backgroundColor: row.pnl >= 0 ? colors.bull : colors.bear, opacity: 0.7 }} />
                </div>
                <span style={{ fontFamily: "monospace", fontSize: 10, fontWeight: 700, color: row.pnl >= 0 ? colors.bull : colors.bear, minWidth: 80, textAlign: "right" }}>
                  {fu(row.pnl)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Portfolios Tab ────────────────────────────────────────────────────────────

const TYPE_ICON: Record<string, string> = { paper: "◉", cex_api: "⬡", on_chain_address: "◎" };
const TYPE_LABEL: Record<string, string> = { paper: "Paper", cex_api: "CEX API", on_chain_address: "On-Chain" };

function PortfoliosTab({
  entities, onChange, colors,
}: { entities: PortfolioEntity[]; onChange: (e: PortfolioEntity[]) => void; colors: ReturnType<typeof useTheme>["colors"] }) {
  const [renamingId, setRenamingId]     = useState<number | null>(null);
  const [renameVal, setRenameVal]       = useState("");
  const [renameLoading, setRenameLoading] = useState(false);
  const [deletingId, setDeletingId]     = useState<number | null>(null);
  const [showCreate, setShowCreate]     = useState(false);
  const [newName, setNewName]           = useState("");
  const [creating, setCreating]         = useState(false);
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (renamingId !== null) renameInputRef.current?.focus();
  }, [renamingId]);

  async function doRename(id: number) {
    if (!renameVal.trim()) return;
    setRenameLoading(true);
    try {
      const resp = await fetch(`/api/portfolios/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: renameVal.trim() }),
      });
      if (resp.ok) {
        const updated = await resp.json() as PortfolioEntity;
        onChange(entities.map((e) => (e.id === id ? { ...e, name: updated.name } : e)));
      }
    } finally {
      setRenameLoading(false);
      setRenamingId(null);
    }
  }

  async function doDelete(id: number) {
    setDeletingId(id);
    try {
      await fetch(`/api/portfolios/${id}`, { method: "DELETE" });
      onChange(entities.filter((e) => e.id !== id));
    } finally {
      setDeletingId(null);
    }
  }

  async function doToggleAI(id: number, enabled: boolean) {
    const resp = await fetch(`/api/portfolios/${id}/ai-trading`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    });
    if (resp.ok) {
      const updated = await resp.json() as PortfolioEntity;
      onChange(entities.map((e) => (e.id === id ? { ...e, ai_trading_enabled: updated.ai_trading_enabled } : e)));
    }
  }

  async function doCreate() {
    if (!newName.trim()) return;
    setCreating(true);
    try {
      const resp = await fetch("/api/portfolios", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newName.trim(), type: "paper", credentials: {} }),
      });
      if (resp.ok) {
        const p = await resp.json() as PortfolioEntity;
        onChange([...entities, p]);
        setNewName("");
        setShowCreate(false);
      }
    } finally {
      setCreating(false);
    }
  }

  const inputStyle: React.CSSProperties = {
    backgroundColor: "rgba(0,0,0,0.4)", border: "1px solid var(--t-border)", borderRadius: 2,
    padding: "5px 8px", fontFamily: "monospace", fontSize: 11, color: "var(--t-text)", outline: "none",
  };

  return (
    <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ fontFamily: "monospace", fontSize: 8, letterSpacing: "0.1em", color: "var(--t-muted)" }}>
          YOUR PORTFOLIOS
        </div>
        <button
          onClick={() => setShowCreate((x) => !x)}
          style={{
            padding: "4px 12px", fontFamily: "monospace", fontSize: 9, letterSpacing: "0.07em",
            color: colors.accent, backgroundColor: colors.accent + "22",
            border: `1px solid ${colors.accent}55`, borderRadius: 2, cursor: "pointer",
          }}
        >
          + NEW PAPER PORTFOLIO
        </button>
      </div>

      {showCreate && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", padding: 12, border: `1px solid ${colors.accent}44`, borderRadius: 4, backgroundColor: colors.accent + "0a" }}>
          <span style={{ fontFamily: "monospace", fontSize: 10, color: "var(--t-muted)" }}>Name:</span>
          <input
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") doCreate(); if (e.key === "Escape") setShowCreate(false); }}
            placeholder="My New Paper Portfolio"
            style={{ ...inputStyle, flex: 1 }}
          />
          <button
            onClick={doCreate}
            disabled={creating || !newName.trim()}
            style={{ padding: "5px 14px", fontFamily: "monospace", fontSize: 9, fontWeight: 700, color: "var(--t-bg)", backgroundColor: colors.accent, border: "none", borderRadius: 2, cursor: "pointer" }}
          >
            {creating ? "…" : "CREATE"}
          </button>
          <button
            onClick={() => setShowCreate(false)}
            style={{ padding: "5px 10px", fontFamily: "monospace", fontSize: 9, color: "var(--t-muted)", backgroundColor: "transparent", border: "1px solid var(--t-border)", borderRadius: 2, cursor: "pointer" }}
          >
            ✕
          </button>
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {entities.map((e) => (
          <div
            key={e.id}
            style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", border: "1px solid var(--t-border)", borderRadius: 4, backgroundColor: "rgba(0,0,0,0.15)" }}
          >
            <span style={{ fontSize: 16, color: e.type === "paper" ? colors.accent : "var(--t-muted)", flexShrink: 0 }}>
              {TYPE_ICON[e.type] ?? "◈"}
            </span>

            <div style={{ flex: 1, minWidth: 0 }}>
              {renamingId === e.id ? (
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <input
                    ref={renameInputRef}
                    value={renameVal}
                    onChange={(ev) => setRenameVal(ev.target.value)}
                    onKeyDown={(ev) => { if (ev.key === "Enter") doRename(e.id); if (ev.key === "Escape") setRenamingId(null); }}
                    style={{ ...inputStyle, flex: 1 }}
                  />
                  <button
                    onClick={() => doRename(e.id)}
                    disabled={renameLoading}
                    style={{ padding: "4px 10px", fontFamily: "monospace", fontSize: 9, color: colors.bull, backgroundColor: colors.bull + "22", border: `1px solid ${colors.bull}55`, borderRadius: 2, cursor: "pointer" }}
                  >
                    {renameLoading ? "…" : "SAVE"}
                  </button>
                  <button
                    onClick={() => setRenamingId(null)}
                    style={{ padding: "4px 8px", fontFamily: "monospace", fontSize: 9, color: "var(--t-muted)", backgroundColor: "transparent", border: "1px solid var(--t-border)", borderRadius: 2, cursor: "pointer" }}
                  >
                    ✕
                  </button>
                </div>
              ) : (
                <>
                  <div style={{ fontFamily: "monospace", fontSize: 13, fontWeight: 700, color: "var(--t-text)" }}>{e.name}</div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, fontFamily: "monospace", fontSize: 9, color: "var(--t-muted)", marginTop: 2 }}>
                    <span>{TYPE_LABEL[e.type] ?? e.type}</span>
                    <span>·</span>
                    <span style={{ color: colors.accent }}>
                      ${e.current_value_usd.toLocaleString("en-US", { maximumFractionDigits: 0 })}
                    </span>
                    {e.ai_trading_enabled && (
                      <span style={{ color: colors.bull, backgroundColor: colors.bull + "18", padding: "0px 5px", borderRadius: 2, fontSize: 8, letterSpacing: "0.06em" }}>
                        ◉ AI TRADING
                      </span>
                    )}
                  </div>
                </>
              )}
            </div>

            {renamingId !== e.id && (
              <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                <button
                  onClick={() => { setRenamingId(e.id); setRenameVal(e.name); }}
                  style={{ padding: "4px 10px", fontFamily: "monospace", fontSize: 9, color: "var(--t-muted)", backgroundColor: "transparent", border: "1px solid var(--t-border)", borderRadius: 2, cursor: "pointer" }}
                  title="Rename portfolio"
                >
                  ✎ RENAME
                </button>
                {e.type === "paper" && (
                  <button
                    onClick={() => doToggleAI(e.id, !e.ai_trading_enabled)}
                    title={e.ai_trading_enabled ? "AI auto-trading is ON — click to disable" : "Enable AI auto-trading for this portfolio"}
                    style={{
                      padding: "4px 10px", fontFamily: "monospace", fontSize: 9,
                      color: e.ai_trading_enabled ? colors.bull : "var(--t-muted)",
                      backgroundColor: e.ai_trading_enabled ? colors.bull + "22" : "rgba(0,0,0,0.2)",
                      border: `1px solid ${e.ai_trading_enabled ? colors.bull + "66" : "var(--t-border)"}`,
                      borderRadius: 2, cursor: "pointer", transition: "all 0.15s",
                    }}
                  >
                    {e.ai_trading_enabled ? "◉ AI ON" : "○ AI OFF"}
                  </button>
                )}
                {entities.filter((x) => x.type === "paper").length > 1 || e.type !== "paper" ? (
                  <button
                    onClick={() => doDelete(e.id)}
                    disabled={deletingId === e.id}
                    style={{ padding: "4px 10px", fontFamily: "monospace", fontSize: 9, color: colors.bear, backgroundColor: colors.bear + "18", border: `1px solid ${colors.bear}44`, borderRadius: 2, cursor: "pointer" }}
                  >
                    {deletingId === e.id ? "…" : "DELETE"}
                  </button>
                ) : (
                  <span style={{ fontFamily: "monospace", fontSize: 8, color: "var(--t-muted)", padding: "4px 6px" }}>default</span>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Transfer Button ───────────────────────────────────────────────────────────

function TransferButton({ colors }: { colors: ReturnType<typeof useTheme>["colors"] }) {
  const [open, setOpen]           = useState(false);
  const [amtStr, setAmtStr]       = useState("");
  const [loading, setLoading]     = useState(false);
  const [msg, setMsg]             = useState<string | null>(null);
  const [err, setErr]             = useState<string | null>(null);

  async function doTransfer(raw: number) {
    setLoading(true); setMsg(null); setErr(null);
    try {
      const resp = await fetch("/api/paper/transfer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: raw }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail ?? "Transfer failed");
      const sign = raw > 0 ? "+" : "";
      setMsg(`${sign}$${Math.abs(raw).toLocaleString()} transferred · new balance $${data.new_balance.toLocaleString("en-US", { maximumFractionDigits: 0 })}`);
      setAmtStr("");
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Transfer failed");
    } finally {
      setLoading(false);
    }
  }

  async function doReset() {
    setLoading(true); setMsg(null); setErr(null);
    try {
      const snap = await fetch("/api/portfolio").then((r) => r.json());
      const currentBalance: number = snap.virtual_balance ?? 0;
      const diff = 10_000 - currentBalance;
      if (Math.abs(diff) < 0.01) { setMsg("Balance already at $10,000"); setLoading(false); return; }
      await doTransfer(diff);
    } catch {
      setErr("Reset failed");
      setLoading(false);
    }
  }

  const inp: React.CSSProperties = {
    flex: 1, backgroundColor: "rgba(0,0,0,0.4)",
    border: "1px solid var(--t-border)", borderRadius: 2,
    padding: "5px 6px 5px 16px", fontFamily: "monospace", fontSize: 10,
    color: "var(--t-text)", outline: "none", minWidth: 0,
  };

  return (
    <div style={{ position: "relative" }}>
      <button
        onClick={() => { setOpen((x) => !x); setMsg(null); setErr(null); }}
        style={{
          padding: "2px 8px", fontFamily: "monospace", fontSize: 8, letterSpacing: "0.07em",
          color: colors.accent2, backgroundColor: colors.accent2 + "18",
          border: `1px solid ${colors.accent2}55`, borderRadius: 2, cursor: "pointer",
        }}
        title="Deposit or withdraw virtual funds"
      >
        ⇄ TRANSFER
      </button>

      {open && (
        <div style={{
          position: "absolute", bottom: "calc(100% + 6px)", right: 0,
          width: 260, zIndex: 20,
          backgroundColor: "var(--t-panel)", border: `1px solid ${colors.accent2}66`,
          borderRadius: 5, padding: 12, boxShadow: `0 4px 24px rgba(0,0,0,0.6)`,
        }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
            <div style={{ fontFamily: "monospace", fontSize: 9, fontWeight: 700, color: colors.accent2, letterSpacing: "0.08em" }}>
              TRANSFER VIRTUAL FUNDS
            </div>
            <button
              onClick={() => setOpen(false)}
              style={{ background: "none", border: "none", cursor: "pointer", color: "var(--t-muted)", fontSize: 13, lineHeight: 1 }}
            >×</button>
          </div>

          {/* Quick deposit amounts */}
          <div style={{ marginBottom: 8 }}>
            <div style={{ fontFamily: "monospace", fontSize: 7, color: "var(--t-muted)", letterSpacing: "0.08em", marginBottom: 5 }}>
              QUICK DEPOSIT
            </div>
            <div style={{ display: "flex", gap: 4 }}>
              {([1_000, 5_000, 10_000, 50_000] as number[]).map((amt) => (
                <button
                  key={amt}
                  onClick={() => doTransfer(amt)}
                  disabled={loading}
                  style={{
                    flex: 1, padding: "5px 0", fontFamily: "monospace", fontSize: 8,
                    color: colors.bull, backgroundColor: colors.bull + "18",
                    border: `1px solid ${colors.bull}44`, borderRadius: 2, cursor: "pointer",
                  }}
                >
                  +{amt >= 1000 ? `$${amt / 1000}K` : `$${amt}`}
                </button>
              ))}
            </div>
          </div>

          {/* Custom amount row */}
          <div style={{ marginBottom: 8 }}>
            <div style={{ fontFamily: "monospace", fontSize: 7, color: "var(--t-muted)", letterSpacing: "0.08em", marginBottom: 5 }}>
              CUSTOM AMOUNT
            </div>
            <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
              <div style={{ position: "relative", flex: 1 }}>
                <span style={{ position: "absolute", left: 6, top: "50%", transform: "translateY(-50%)", fontFamily: "monospace", fontSize: 9, color: "var(--t-muted)" }}>$</span>
                <input
                  type="number"
                  value={amtStr}
                  onChange={(e) => setAmtStr(e.target.value)}
                  placeholder="amount"
                  min="1"
                  step="any"
                  style={inp}
                />
              </div>
              <button
                onClick={() => { const n = parseFloat(amtStr); if (!isNaN(n) && n !== 0) doTransfer(n); }}
                disabled={loading || !amtStr || isNaN(parseFloat(amtStr))}
                style={{
                  padding: "5px 10px", fontFamily: "monospace", fontSize: 8, fontWeight: 700,
                  color: colors.bull, backgroundColor: colors.bull + "22",
                  border: `1px solid ${colors.bull}55`, borderRadius: 2, cursor: "pointer",
                }}
              >
                {loading ? "…" : "DEP"}
              </button>
              <button
                onClick={() => { const n = parseFloat(amtStr); if (!isNaN(n) && n > 0) doTransfer(-n); }}
                disabled={loading || !amtStr || isNaN(parseFloat(amtStr)) || parseFloat(amtStr) <= 0}
                style={{
                  padding: "5px 10px", fontFamily: "monospace", fontSize: 8, fontWeight: 700,
                  color: colors.bear, backgroundColor: colors.bear + "22",
                  border: `1px solid ${colors.bear}55`, borderRadius: 2, cursor: "pointer",
                }}
              >
                WD
              </button>
            </div>
          </div>

          {/* Reset */}
          <button
            onClick={doReset}
            disabled={loading}
            style={{
              width: "100%", padding: "6px", fontFamily: "monospace", fontSize: 8,
              letterSpacing: "0.07em", color: colors.accent2,
              backgroundColor: colors.accent2 + "18", border: `1px solid ${colors.accent2}44`,
              borderRadius: 2, cursor: "pointer",
            }}
          >
            ↺ RESET BALANCE TO $10,000
          </button>

          {/* Feedback */}
          {msg && (
            <div style={{ marginTop: 8, fontFamily: "monospace", fontSize: 9, color: colors.bull, padding: "4px 8px", backgroundColor: colors.bull + "18", border: `1px solid ${colors.bull}44`, borderRadius: 2 }}>
              ✓ {msg}
            </div>
          )}
          {err && (
            <div style={{ marginTop: 8, fontFamily: "monospace", fontSize: 9, color: colors.bear, padding: "4px 8px", backgroundColor: colors.bear + "18", border: `1px solid ${colors.bear}44`, borderRadius: 2 }}>
              ✕ {err}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Order Panel ───────────────────────────────────────────────────────────────

type OrderSide = "buy" | "sell";

function OrderPanel({
  ticker, prices, portfolio,
}: { ticker: string; prices: PriceEntry[]; portfolio: Portfolio | null }) {
  const { colors } = useTheme();
  const [side, setSide]       = useState<OrderSide>("buy");
  const [usdStr, setUsdStr]   = useState("");
  const [slPriceStr, setSlPriceStr] = useState("");
  const [slPctStr, setSlPctStr]     = useState("3.00");
  const [tpPriceStr, setTpPriceStr] = useState("");
  const [tpPctStr, setTpPctStr]     = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError]     = useState<string | null>(null);
  const [msg, setMsg]         = useState<string | null>(null);

  const priceEntry = prices.find((p) => p.symbol === ticker);
  const currentPrice = priceEntry?.price ?? null;
  const balance = portfolio?.virtual_balance ?? 0;
  const openPos = portfolio?.open_positions.find((p) => p.ticker === ticker) ?? null;

  // Auto-set SL when price changes
  useEffect(() => {
    if (!currentPrice) return;
    const p = parseFloat(slPctStr);
    if (!isNaN(p) && p > 0) {
      const sl = currentPrice * (1 - p / 100);
      setSlPriceStr(fInp(sl));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticker, currentPrice]);

  function syncSlFromPrice(v: string) {
    setSlPriceStr(v);
    const sl = parseFloat(v);
    if (currentPrice && sl > 0) {
      const p = ((currentPrice - sl) / currentPrice) * 100;
      if (p > 0) setSlPctStr(p.toFixed(2));
    }
  }
  function syncSlFromPct(v: string) {
    setSlPctStr(v);
    const p = parseFloat(v);
    if (currentPrice && p > 0) setSlPriceStr(fInp(currentPrice * (1 - p / 100)));
  }
  function syncTpFromPrice(v: string) {
    setTpPriceStr(v);
    const tp = parseFloat(v);
    if (currentPrice && tp > 0) {
      const p = ((tp - currentPrice) / currentPrice) * 100;
      if (p > 0) setTpPctStr(p.toFixed(2));
    }
  }
  function syncTpFromPct(v: string) {
    setTpPctStr(v);
    const p = parseFloat(v);
    if (currentPrice && p > 0) setTpPriceStr(fInp(currentPrice * (1 + p / 100)));
  }

  const usd      = parseFloat(usdStr) || 0;
  const slPrice  = parseFloat(slPriceStr) || 0;
  const slPct    = parseFloat(slPctStr) || 0;
  const tpPrice  = parseFloat(tpPriceStr) || 0;
  const tpPct    = parseFloat(tpPctStr) || 0;
  const riskUsd  = usd * (slPct / 100);
  const rewardUsd= tpPct > 0 ? usd * (tpPct / 100) : null;
  const rr       = rewardUsd && riskUsd > 0 ? (rewardUsd / riskUsd).toFixed(1) : null;
  const qty      = currentPrice && usd > 0 ? usd / currentPrice : 0;
  const canBuy   = !!(currentPrice && usd > 0 && usd <= balance && slPrice > 0 && slPrice < currentPrice);
  const canSell  = !!openPos;

  function setPct(p: number) { setUsdStr((balance * p).toFixed(2)); }

  async function handleBuy(e: React.FormEvent) {
    e.preventDefault();
    if (!canBuy) return;
    setLoading(true); setError(null); setMsg(null);
    try {
      const resp = await fetch("/api/paper/order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ticker,
          usd_amount: usd,
          stop_loss_price: slPrice,
          take_profit_price: tpPrice > 0 ? tpPrice : null,
        }),
      });
      if (!resp.ok) { const err = await resp.json(); throw new Error(err.detail ?? "Order failed"); }
      const pos = await resp.json();
      setMsg(`✓ BUY ${pos.ticker} ${(pos.quantity as number).toFixed(6)} @ ${fp(pos.entry_price as number)}`);
      setUsdStr(""); setTpPriceStr(""); setTpPctStr("");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Order failed");
    } finally { setLoading(false); }
  }

  async function handleSell() {
    setLoading(true); setError(null); setMsg(null);
    try {
      const resp = await fetch(`/api/paper/sell/${ticker}`, { method: "POST" });
      if (!resp.ok) { const err = await resp.json(); throw new Error(err.detail ?? "Sell failed"); }
      const result = await resp.json();
      setMsg(`✓ SOLD ${ticker} @ ${fp(result.close_price as number)} — P&L ${fu(result.pnl_usd as number)}`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Sell failed");
    } finally { setLoading(false); }
  }

  const inp: React.CSSProperties = {
    flex: 1, backgroundColor: "rgba(0,0,0,0.4)", border: "1px solid var(--t-border)",
    borderRadius: 2, padding: "6px 8px", fontFamily: "monospace", fontSize: 11,
    color: "var(--t-text)", outline: "none", minWidth: 0,
  };
  const smallInp: React.CSSProperties = {
    width: 70, backgroundColor: "rgba(0,0,0,0.4)", border: "1px solid var(--t-border)",
    borderRadius: 2, padding: "5px 6px", fontFamily: "monospace", fontSize: 10,
    color: "var(--t-text)", outline: "none",
  };
  const lbl: React.CSSProperties = {
    fontFamily: "monospace", fontSize: 8, letterSpacing: "0.08em",
    color: "var(--t-muted)", textTransform: "uppercase",
  };

  return (
    <div style={{
      width: 290, flexShrink: 0, display: "flex", flexDirection: "column",
      borderLeft: "1px solid var(--t-border)", backgroundColor: "var(--t-panel)", overflow: "hidden",
    }}>
      {/* BUY / SELL tabs */}
      <div style={{ display: "flex", borderBottom: "1px solid var(--t-border)", flexShrink: 0 }}>
        {([["buy", "BUY"], ["sell", "SELL"]] as [OrderSide, string][]).map(([s, label]) => (
          <button
            key={s}
            onClick={() => { setSide(s); setError(null); setMsg(null); }}
            style={{
              flex: 1, padding: "10px 0", fontFamily: "monospace", fontSize: 11, fontWeight: 700,
              letterSpacing: "0.08em",
              color: side === s ? "var(--t-bg)" : "var(--t-muted)",
              backgroundColor: side === s ? (s === "buy" ? colors.bull : colors.bear) : "transparent",
              border: "none", cursor: "pointer", outline: "none",
              transition: "all 0.15s",
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Form area */}
      <div style={{ flex: 1, overflowY: "auto", padding: 14, display: "flex", flexDirection: "column", gap: 12 }}>
        {/* Asset + price */}
        <div style={{ padding: "8px 10px", backgroundColor: "rgba(0,0,0,0.25)", border: "1px solid var(--t-border)", borderRadius: 3 }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ fontFamily: "monospace", fontSize: 14, fontWeight: 700, color: "var(--t-text)" }}>{ticker}</span>
            <span style={{ fontFamily: "monospace", fontSize: 13, color: colors.accent }}>{fp(currentPrice)}</span>
            {priceEntry?.change_24h != null && (
              <span style={{ fontFamily: "monospace", fontSize: 9, color: priceEntry.change_24h >= 0 ? colors.bull : colors.bear }}>
                {pct(priceEntry.change_24h)}
              </span>
            )}
          </div>
          <div style={{ fontFamily: "monospace", fontSize: 8, color: "var(--t-muted)", marginTop: 2 }}>MARKET ORDER · PAPER</div>
        </div>

        {/* BUY FORM */}
        {side === "buy" && (
          <form onSubmit={handleBuy} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {/* Amount */}
            <div>
              <div style={{ ...lbl, marginBottom: 4 }}>AMOUNT (USD)</div>
              <div style={{ position: "relative" }}>
                <span style={{ position: "absolute", left: 8, top: "50%", transform: "translateY(-50%)", fontFamily: "monospace", fontSize: 10, color: "var(--t-muted)" }}>$</span>
                <input
                  value={usdStr} onChange={(e) => setUsdStr(e.target.value)}
                  type="number" min="1" step="any" placeholder="0.00"
                  style={{ ...inp, paddingLeft: 18, width: "100%", boxSizing: "border-box" }}
                />
              </div>
              <div style={{ display: "flex", gap: 4, marginTop: 4 }}>
                {([["10%", 0.1], ["25%", 0.25], ["50%", 0.5], ["MAX", 1]] as [string, number][]).map(([label, p]) => (
                  <button
                    key={label} type="button" onClick={() => setPct(p)}
                    style={{ flex: 1, padding: "3px 0", fontFamily: "monospace", fontSize: 8, color: "var(--t-muted)", backgroundColor: "rgba(0,0,0,0.3)", border: "1px solid var(--t-border)", borderRadius: 2, cursor: "pointer" }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {qty > 0 && (
                <div style={{ fontFamily: "monospace", fontSize: 8, color: "var(--t-muted)", marginTop: 3 }}>
                  ≈ {qty.toFixed(6)} {ticker}
                </div>
              )}
            </div>

            {/* Stop Loss */}
            <div>
              <div style={{ ...lbl, marginBottom: 4 }}>STOP LOSS</div>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <div style={{ position: "relative", flex: 1 }}>
                  <span style={{ position: "absolute", left: 6, top: "50%", transform: "translateY(-50%)", fontFamily: "monospace", fontSize: 9, color: "var(--t-muted)" }}>$</span>
                  <input value={slPriceStr} onChange={(e) => syncSlFromPrice(e.target.value)} type="number" step="any" placeholder="price" style={{ ...inp, paddingLeft: 14, fontSize: 10 }} />
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
                  <input value={slPctStr} onChange={(e) => syncSlFromPct(e.target.value)} type="number" step="0.1" min="0.1" style={{ ...smallInp, color: colors.bear }} />
                  <span style={{ fontFamily: "monospace", fontSize: 9, color: colors.bear }}>%</span>
                </div>
              </div>
            </div>

            {/* Take Profit */}
            <div>
              <div style={{ ...lbl, marginBottom: 4 }}>TAKE PROFIT <span style={{ fontSize: 7, textTransform: "none", color: "var(--t-muted)", letterSpacing: 0 }}>(optional)</span></div>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <div style={{ position: "relative", flex: 1 }}>
                  <span style={{ position: "absolute", left: 6, top: "50%", transform: "translateY(-50%)", fontFamily: "monospace", fontSize: 9, color: "var(--t-muted)" }}>$</span>
                  <input value={tpPriceStr} onChange={(e) => syncTpFromPrice(e.target.value)} type="number" step="any" placeholder="price" style={{ ...inp, paddingLeft: 14, fontSize: 10 }} />
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
                  <input value={tpPctStr} onChange={(e) => syncTpFromPct(e.target.value)} type="number" step="0.1" min="0" style={{ ...smallInp, color: colors.bull }} />
                  <span style={{ fontFamily: "monospace", fontSize: 9, color: colors.bull }}>%</span>
                </div>
              </div>
            </div>

            {/* Risk/Reward */}
            {usd > 0 && slPct > 0 && (
              <div style={{ backgroundColor: "rgba(0,0,0,0.3)", border: "1px solid var(--t-border)", borderRadius: 3, padding: "8px 10px" }}>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
                  {[
                    ["RISK",       `-$${riskUsd.toFixed(2)} (${slPct.toFixed(1)}%)`,    colors.bear],
                    ...(rewardUsd != null ? [
                      ["REWARD",   `+$${rewardUsd.toFixed(2)} (${tpPct.toFixed(1)}%)`, colors.bull] as [string, string, string],
                      ["R:R",      `1 : ${rr}`,                                          rr && parseFloat(rr) >= 2 ? colors.bull : "var(--t-text)"] as [string, string, string],
                    ] : []),
                    ["SIZE vs BAL", `${((usd / balance) * 100).toFixed(1)}%`,             usd / balance > 0.5 ? colors.bear : "var(--t-muted)"] as [string, string, string],
                  ].map(([l, v, c]) => [
                    <span key={`l-${l}`} style={{ fontFamily: "monospace", fontSize: 8, color: "var(--t-muted)" }}>{l}</span>,
                    <span key={`v-${l}`} style={{ fontFamily: "monospace", fontSize: 9, color: c, textAlign: "right" as const, fontWeight: 600 }}>{v}</span>,
                  ])}
                </div>
              </div>
            )}

            {error && <div style={{ fontFamily: "monospace", fontSize: 9, color: colors.bear, padding: "5px 8px", backgroundColor: colors.bear + "18", border: `1px solid ${colors.bear}44`, borderRadius: 2 }}>✕ {error}</div>}
            {msg   && <div style={{ fontFamily: "monospace", fontSize: 9, color: colors.bull, padding: "5px 8px", backgroundColor: colors.bull + "18", border: `1px solid ${colors.bull}44`, borderRadius: 2 }}>{msg}</div>}

            <button
              type="submit" disabled={!canBuy || loading}
              style={{
                padding: "10px", fontFamily: "monospace", fontSize: 11, fontWeight: 700, letterSpacing: "0.1em",
                color: "var(--t-bg)", backgroundColor: canBuy ? colors.bull : "var(--t-border)",
                border: "none", borderRadius: 3, cursor: canBuy ? "pointer" : "not-allowed",
                opacity: loading ? 0.6 : 1,
                textShadow: canBuy ? `0 0 10px ${colors.bull}` : "none",
              }}
            >
              {loading ? "PLACING…" : `BUY ${ticker}${usd > 0 ? ` · $${usd.toFixed(0)}` : ""}`}
            </button>
          </form>
        )}

        {/* SELL FORM */}
        {side === "sell" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {openPos ? (
              <>
                <div style={{ backgroundColor: "rgba(0,0,0,0.25)", border: "1px solid var(--t-border)", borderRadius: 3, padding: "10px 12px" }}>
                  <div style={{ fontFamily: "monospace", fontSize: 8, color: "var(--t-muted)", letterSpacing: "0.08em", marginBottom: 6 }}>OPEN POSITION</div>
                  {[
                    ["QTY",    `${openPos.quantity.toFixed(openPos.quantity < 0.01 ? 6 : 4)} ${ticker}`, "var(--t-text)"],
                    ["ENTRY",  fp(openPos.entry_price),  "var(--t-text)"],
                    ["CURRENT",fp(openPos.current_price), colors.accent],
                    ["S/L",    fp(openPos.stop_loss_price), colors.bear],
                    ["P&L",    fu(openPos.unrealized_pnl), openPos.unrealized_pnl >= 0 ? colors.bull : colors.bear],
                  ].map(([l, v, c]) => (
                    <div key={l as string} style={{ display: "flex", justifyContent: "space-between", padding: "2px 0" }}>
                      <span style={{ fontFamily: "monospace", fontSize: 9, color: "var(--t-muted)" }}>{l}</span>
                      <span style={{ fontFamily: "monospace", fontSize: 9, color: c as string, fontWeight: 600 }}>{v}</span>
                    </div>
                  ))}
                </div>

                {error && <div style={{ fontFamily: "monospace", fontSize: 9, color: colors.bear, padding: "5px 8px", backgroundColor: colors.bear + "18", border: `1px solid ${colors.bear}44`, borderRadius: 2 }}>✕ {error}</div>}
                {msg   && <div style={{ fontFamily: "monospace", fontSize: 9, color: colors.bull, padding: "5px 8px", backgroundColor: colors.bull + "18", border: `1px solid ${colors.bull}44`, borderRadius: 2 }}>{msg}</div>}

                <button
                  onClick={handleSell} disabled={loading}
                  style={{
                    padding: "10px", fontFamily: "monospace", fontSize: 11, fontWeight: 700, letterSpacing: "0.1em",
                    color: "var(--t-bg)", backgroundColor: colors.bear,
                    border: "none", borderRadius: 3, cursor: "pointer", opacity: loading ? 0.6 : 1,
                    textShadow: `0 0 10px ${colors.bear}`,
                  }}
                >
                  {loading ? "SELLING…" : `SELL ${ticker} AT MARKET`}
                </button>
              </>
            ) : (
              <div style={{ fontFamily: "monospace", fontSize: 10, color: "var(--t-muted)", padding: 12, backgroundColor: "rgba(0,0,0,0.2)", border: "1px solid var(--t-border)", borderRadius: 3 }}>
                No open position for {ticker}.<br />
                <span style={{ fontSize: 9, opacity: 0.7 }}>Buy first to create a position you can sell.</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Account summary (bottom) */}
      <div style={{ borderTop: "1px solid var(--t-border)", padding: "10px 14px", flexShrink: 0, backgroundColor: "rgba(0,0,0,0.2)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
          <div style={{ fontFamily: "monospace", fontSize: 7, letterSpacing: "0.1em", color: "var(--t-muted)" }}>ACCOUNT SUMMARY</div>
          <TransferButton colors={colors} />
        </div>
        {portfolio ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
            {[
              ["BALANCE",    fb(portfolio.virtual_balance),                                        "var(--t-text)"],
              ["EQUITY",     fb(portfolio.virtual_balance + portfolio.unrealized_pnl),             colors.accent],
              ["OPEN P&L",   fu(portfolio.unrealized_pnl),                                        portfolio.unrealized_pnl >= 0 ? colors.bull : colors.bear],
              ["REALIZED",   fu(portfolio.realized_pnl),                                          portfolio.realized_pnl >= 0 ? colors.bull : colors.bear],
              ["NET P&L",    fu(portfolio.net_pnl),                                               portfolio.net_pnl >= 0 ? colors.bull : colors.bear],
            ].map(([l, v, c]) => (
              <div key={l as string} style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ fontFamily: "monospace", fontSize: 9, color: "var(--t-muted)" }}>{l}</span>
                <span style={{ fontFamily: "monospace", fontSize: 10, color: c as string, fontWeight: 600 }}>{v}</span>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ fontFamily: "monospace", fontSize: 9, color: "var(--t-muted)" }}>Loading…</div>
        )}

        {/* Open positions quick list */}
        {(portfolio?.open_positions.length ?? 0) > 0 && (
          <div style={{ marginTop: 10 }}>
            <div style={{ fontFamily: "monospace", fontSize: 7, letterSpacing: "0.1em", color: "var(--t-muted)", marginBottom: 4 }}>
              POSITIONS ({portfolio!.open_positions.length})
            </div>
            {portfolio!.open_positions.map((pos) => {
              const pnlC = pos.unrealized_pnl > 0 ? colors.bull : pos.unrealized_pnl < 0 ? colors.bear : "var(--t-muted)";
              return (
                <div key={pos.id} style={{ display: "flex", justifyContent: "space-between", padding: "2px 0", borderBottom: "1px solid rgba(255,255,255,0.03)" }}>
                  <span style={{ fontFamily: "monospace", fontSize: 10, color: pos.ticker === ticker ? colors.accent : "var(--t-text)" }}>{pos.ticker}</span>
                  <span style={{ fontFamily: "monospace", fontSize: 10, color: pnlC, fontWeight: 600 }}>{fu(pos.unrealized_pnl)}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Strategies Tab ────────────────────────────────────────────────────────────

function CompiledPreview({ cfg, colors }: { cfg: CompiledStrategy; colors: any }) {
  const t = cfg.triggers;
  const e = cfg.execution;
  const rows: [string, string, string][] = [
    ["TICKERS",    t.tickers.join(", "),                                  "var(--t-text)"],
    ["CATALYSTS",  t.catalysts.join(", "),                                colors.accent],
    ["SENTIMENT",  t.sentiment.toUpperCase(),                              t.sentiment === "bullish" ? colors.bull : t.sentiment === "bearish" ? colors.bear : colors.neutral],
    ["MIN CONF",   `${(t.min_confidence * 100).toFixed(0)}%`,             colors.accent2],
    ["ACTION",     e.action,                                               colors.bull],
    ["SIZE",       `$${e.usd_amount.toLocaleString()}`,                    "var(--t-text)"],
    ["STOP LOSS",  `${e.stop_loss_pct}%`,                                 colors.bear],
    ["TAKE PROFIT",e.take_profit_pct ? `${e.take_profit_pct}%` : "none", e.take_profit_pct ? colors.bull : "var(--t-muted)"],
  ];
  return (
    <div style={{
      border: "1px solid var(--t-border)", borderRadius: 4,
      backgroundColor: "rgba(0,0,0,0.25)", padding: "10px 12px",
    }}>
      <div style={{ fontFamily: "monospace", fontSize: 9, fontWeight: 700, color: colors.accent, marginBottom: 8, letterSpacing: "0.06em" }}>
        {cfg.name.toUpperCase()}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "4px 12px" }}>
        {rows.map(([l, v, c]) => (
          <div key={l} style={{ display: "flex", justifyContent: "space-between", padding: "2px 0", borderBottom: "1px solid rgba(255,255,255,0.04)" }}>
            <span style={{ fontFamily: "monospace", fontSize: 8, color: "var(--t-muted)" }}>{l}</span>
            <span style={{ fontFamily: "monospace", fontSize: 9, fontWeight: 600, color: c }}>{v}</span>
          </div>
        ))}
      </div>
      {t.math_conditions.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <div style={{ fontFamily: "monospace", fontSize: 7, color: "var(--t-muted)", letterSpacing: "0.08em", marginBottom: 4 }}>CONDITIONS</div>
          {t.math_conditions.map((c, i) => (
            <div key={i} style={{ fontFamily: "monospace", fontSize: 9, color: colors.accent2, padding: "2px 0" }}>
              ◈ {c.description || `${c.indicator} ${c.operator} ${c.value}`}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function StrategyCard({
  strategy, colors, onToggle, onDelete,
}: {
  strategy: StrategyRecord;
  colors: any;
  onToggle: (id: number, active: boolean) => void;
  onDelete: (id: number) => void;
}) {
  const cfg: CompiledStrategy | null = (() => {
    try { return JSON.parse(strategy.compiled_json); }
    catch { return null; }
  })();
  const [expanded, setExpanded] = useState(false);

  return (
    <div style={{
      border: `1px solid ${strategy.is_active ? colors.accent + "50" : "var(--t-border)"}`,
      borderRadius: 4, backgroundColor: "var(--t-panel)",
      overflow: "hidden",
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px" }}>
        {/* Status dot */}
        <div style={{
          width: 7, height: 7, borderRadius: "50%", flexShrink: 0,
          backgroundColor: strategy.is_active ? colors.bull : "var(--t-muted)",
          boxShadow: strategy.is_active ? `0 0 6px ${colors.bull}` : "none",
        }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontFamily: "monospace", fontSize: 10, fontWeight: 700, color: "var(--t-text)", marginBottom: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {strategy.name}
          </div>
          <div style={{ fontFamily: "monospace", fontSize: 8, color: "var(--t-muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {strategy.raw_text.slice(0, 60)}{strategy.raw_text.length > 60 ? "…" : ""}
          </div>
        </div>
        {/* Controls */}
        <div style={{ display: "flex", gap: 4, flexShrink: 0 }}>
          <button
            onClick={() => setExpanded((v) => !v)}
            style={{ padding: "3px 7px", fontFamily: "monospace", fontSize: 8, color: "var(--t-muted)", backgroundColor: "transparent", border: "1px solid var(--t-border)", borderRadius: 2, cursor: "pointer" }}
          >
            {expanded ? "▲" : "▼"}
          </button>
          <button
            onClick={() => onToggle(strategy.id, !strategy.is_active)}
            style={{
              padding: "3px 7px", fontFamily: "monospace", fontSize: 8, letterSpacing: "0.04em",
              color: strategy.is_active ? colors.bear : colors.bull,
              backgroundColor: "transparent",
              border: `1px solid ${strategy.is_active ? colors.bear + "60" : colors.bull + "60"}`,
              borderRadius: 2, cursor: "pointer",
            }}
          >
            {strategy.is_active ? "PAUSE" : "START"}
          </button>
          <button
            onClick={() => onDelete(strategy.id)}
            style={{ padding: "3px 7px", fontFamily: "monospace", fontSize: 8, color: colors.bear, backgroundColor: "transparent", border: `1px solid ${colors.bear}40`, borderRadius: 2, cursor: "pointer" }}
          >
            ✕
          </button>
        </div>
      </div>
      {expanded && cfg && (
        <div style={{ padding: "0 12px 10px" }}>
          <CompiledPreview cfg={cfg} colors={colors} />
        </div>
      )}
    </div>
  );
}

function StrategiesTab({ colors }: { colors: any }) {
  const [prompt, setPrompt]       = useState("");
  const [compiled, setCompiled]   = useState<CompiledStrategy | null>(null);
  const [strategies, setStrategies] = useState<StrategyRecord[]>([]);
  const [loading, setLoading]     = useState(false);
  const [saving, setSaving]       = useState(false);
  const [error, setError]         = useState<string | null>(null);

  const panelStyle: React.CSSProperties = {
    border: "1px solid var(--t-border)", borderRadius: 4,
    backgroundColor: "var(--t-panel)", padding: "14px 16px",
  };

  const inp: React.CSSProperties = {
    width: "100%", boxSizing: "border-box",
    backgroundColor: "rgba(0,0,0,0.4)", border: "1px solid var(--t-border)",
    borderRadius: 3, padding: "8px 10px",
    fontFamily: "monospace", fontSize: 11,
    color: "var(--t-text)", outline: "none", resize: "vertical",
  };

  useEffect(() => {
    fetch("/api/strategies").then((r) => r.json()).then(setStrategies).catch(() => {});
  }, []);

  async function handleCompile() {
    if (!prompt.trim()) return;
    setLoading(true); setError(null); setCompiled(null);
    try {
      const r = await fetch("/api/strategies/compile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ raw_text: prompt }),
      });
      if (!r.ok) throw new Error((await r.json()).detail ?? "Compile failed");
      setCompiled(await r.json());
    } catch (e: any) { setError(e.message); }
    finally { setLoading(false); }
  }

  async function handleSave() {
    if (!compiled || !prompt.trim()) return;
    setSaving(true); setError(null);
    try {
      const r = await fetch("/api/strategies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ raw_text: prompt }),
      });
      if (!r.ok) throw new Error((await r.json()).detail ?? "Save failed");
      const saved = await r.json() as StrategyRecord;
      setStrategies((prev) => [saved, ...prev]);
      setCompiled(null); setPrompt("");
    } catch (e: any) { setError(e.message); }
    finally { setSaving(false); }
  }

  async function handleToggle(id: number, active: boolean) {
    const r = await fetch(`/api/strategies/${id}/toggle`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active }),
    });
    if (r.ok) {
      const u = await r.json() as StrategyRecord;
      setStrategies((prev) => prev.map((s) => (s.id === id ? { ...s, is_active: u.is_active } : s)));
    }
  }

  async function handleDelete(id: number) {
    const r = await fetch(`/api/strategies/${id}`, { method: "DELETE" });
    if (r.ok) setStrategies((prev) => prev.filter((s) => s.id !== id));
  }

  const EXAMPLES = [
    "If BTC gets a bullish signal with confidence above 0.85, buy $300 with 4% stop loss",
    "When any coin has social_hype catalyst and sentiment is bullish, buy $200 with 6% stop and 18% target",
    "If ETH listing signal appears with confidence > 0.9, buy $500 with 5% stop loss and 20% take profit",
  ];

  return (
    <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 16, overflowY: "auto" }}>
      {/* Compiler */}
      <div style={panelStyle}>
        <div style={{ fontFamily: "monospace", fontSize: 9, letterSpacing: "0.1em", color: colors.accent, marginBottom: 10 }}>
          STRATEGY COMPILER — NATURAL LANGUAGE → EXECUTION ENGINE
        </div>
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={"Describe your strategy in plain English…\ne.g. \"If BTC gets a bullish signal above 85% confidence and hype is pumping, buy $500 with 5% stop loss and 15% take profit\""}
          rows={4}
          style={inp}
        />
        {/* Quick examples */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 6 }}>
          {EXAMPLES.map((ex) => (
            <button
              key={ex}
              onClick={() => setPrompt(ex)}
              style={{
                fontFamily: "monospace", fontSize: 8, padding: "3px 8px",
                backgroundColor: colors.accent + "18", border: `1px solid ${colors.accent}40`,
                borderRadius: 2, color: colors.accent, cursor: "pointer",
              }}
            >
              {ex.slice(0, 35)}…
            </button>
          ))}
        </div>
        <button
          onClick={handleCompile}
          disabled={loading || !prompt.trim()}
          style={{
            marginTop: 10, width: "100%", padding: "9px", fontFamily: "monospace",
            fontSize: 10, letterSpacing: "0.08em", fontWeight: 700,
            color: "var(--t-bg)", backgroundColor: (!loading && prompt.trim()) ? colors.accent : "var(--t-border)",
            border: "none", borderRadius: 3, cursor: (!loading && prompt.trim()) ? "pointer" : "not-allowed",
          }}
        >
          {loading ? "COMPILING WITH AI…" : "COMPILE STRATEGY →"}
        </button>

        {/* Compiled output */}
        {compiled && (
          <div style={{ marginTop: 12 }}>
            <div style={{ fontFamily: "monospace", fontSize: 8, letterSpacing: "0.08em", color: "var(--t-muted)", marginBottom: 8 }}>
              COMPILED OUTPUT — REVIEW BEFORE SAVING
            </div>
            <CompiledPreview cfg={compiled} colors={colors} />
            <button
              onClick={handleSave}
              disabled={saving}
              style={{
                marginTop: 8, width: "100%", padding: "9px", fontFamily: "monospace",
                fontSize: 10, letterSpacing: "0.08em", fontWeight: 700,
                color: "var(--t-bg)", backgroundColor: saving ? "var(--t-border)" : colors.bull,
                border: "none", borderRadius: 3, cursor: saving ? "not-allowed" : "pointer",
                textShadow: saving ? "none" : `0 0 10px ${colors.bull}`,
              }}
            >
              {saving ? "SAVING…" : "SAVE & ACTIVATE STRATEGY"}
            </button>
          </div>
        )}
        {error && (
          <div style={{
            marginTop: 8, fontFamily: "monospace", fontSize: 9, color: colors.bear,
            padding: "6px 8px", backgroundColor: colors.bear + "14",
            border: `1px solid ${colors.bear}40`, borderRadius: 3,
          }}>
            ✕ {error}
          </div>
        )}
      </div>

      {/* Active Strategies */}
      <div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
          <div style={{ fontFamily: "monospace", fontSize: 9, letterSpacing: "0.1em", color: "var(--t-muted)" }}>
            SAVED STRATEGIES
          </div>
          <div style={{
            fontFamily: "monospace", fontSize: 8, padding: "1px 6px", borderRadius: 10,
            backgroundColor: colors.bull + "25", color: colors.bull,
          }}>
            {strategies.filter((s) => s.is_active).length} ACTIVE
          </div>
          <div style={{
            fontFamily: "monospace", fontSize: 8, padding: "1px 6px", borderRadius: 10,
            backgroundColor: "var(--t-border)", color: "var(--t-muted)",
          }}>
            {strategies.length} TOTAL
          </div>
        </div>
        {strategies.length === 0 ? (
          <div style={{
            fontFamily: "monospace", fontSize: 10, color: "var(--t-muted)",
            textAlign: "center", padding: "24px 0",
            border: "1px dashed var(--t-border)", borderRadius: 4,
          }}>
            No strategies yet — compile one above.
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {strategies.map((s) => (
              <StrategyCard
                key={s.id} strategy={s} colors={colors}
                onToggle={handleToggle} onDelete={handleDelete}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Top Bar ───────────────────────────────────────────────────────────────────

function TopBar({
  connected, ticker, price, change, portfolio, regime,
}: {
  connected: boolean;
  ticker: string;
  price: number | null;
  change: number;
  portfolio: Portfolio | null;
  regime: MarketRegime | null;
}) {
  const { colors } = useTheme();
  const navigate = useNavigate();

  return (
    <div style={{
      height: 48, flexShrink: 0, display: "flex", alignItems: "center",
      padding: "0 16px", gap: 16,
      borderBottom: "1px solid var(--t-border)",
      backgroundColor: "var(--t-panel)",
    }}>
      {/* Brand */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
        <span style={{ fontFamily: "monospace", fontSize: 11, fontWeight: 800, color: colors.accent, letterSpacing: "0.06em" }}>
          ◈ PAPER EXCHANGE
        </span>
        <div style={{
          fontSize: 8, fontFamily: "monospace", color: "var(--t-bg)",
          backgroundColor: colors.accent, padding: "1px 5px", borderRadius: 2, letterSpacing: "0.06em",
        }}>SIMULATED</div>
      </div>

      <div style={{ width: 1, height: 20, backgroundColor: "var(--t-border)" }} />

      {/* Selected asset ticker */}
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexShrink: 0 }}>
        <span style={{ fontFamily: "monospace", fontSize: 13, fontWeight: 700, color: "var(--t-text)" }}>{ticker}/USD</span>
        <span style={{ fontFamily: "monospace", fontSize: 15, fontWeight: 700, color: colors.accent }}>{fp(price)}</span>
        <span style={{ fontFamily: "monospace", fontSize: 11, fontWeight: 600, color: change >= 0 ? colors.bull : colors.bear }}>
          {pct(change)}
        </span>
        <span style={{ fontFamily: "monospace", fontSize: 9, color: "var(--t-muted)" }}>24H</span>
      </div>

      {/* Market Regime Badge */}
      {regime && (() => {
        const r = regime.regime;
        const rc = r === "BULL_TREND" ? colors.bull : r === "BEAR_TREND" ? colors.bear : colors.neutral;
        const rl = r === "BULL_TREND" ? "▲ BULL TREND" : r === "BEAR_TREND" ? "▼ BEAR TREND" : "◎ SIDEWAYS";
        return (
          <div style={{
            display: "flex", flexDirection: "column", alignItems: "center", gap: 1,
            padding: "3px 10px", borderRadius: 3,
            border: `1px solid ${rc}44`, backgroundColor: rc + "14",
            flexShrink: 0,
          }}>
            <div style={{ fontFamily: "monospace", fontSize: 7, color: "var(--t-muted)", letterSpacing: "0.08em" }}>
              REGIME · ADX {regime.btc_adx.toFixed(0)}
            </div>
            <div style={{ fontFamily: "monospace", fontSize: 9, fontWeight: 700, color: rc, letterSpacing: "0.06em" }}>
              {rl}
            </div>
          </div>
        );
      })()}

      <div style={{ flex: 1 }} />

      {/* Account balance */}
      {portfolio && (
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <div>
            <div style={{ fontFamily: "monospace", fontSize: 7, color: "var(--t-muted)", letterSpacing: "0.07em" }}>BALANCE</div>
            <div style={{ fontFamily: "monospace", fontSize: 11, fontWeight: 700, color: "var(--t-text)" }}>{fb(portfolio.virtual_balance)}</div>
          </div>
          <div>
            <div style={{ fontFamily: "monospace", fontSize: 7, color: "var(--t-muted)", letterSpacing: "0.07em" }}>NET P&L</div>
            <div style={{ fontFamily: "monospace", fontSize: 11, fontWeight: 700, color: portfolio.net_pnl >= 0 ? colors.bull : colors.bear }}>
              {fu(portfolio.net_pnl)}
            </div>
          </div>
        </div>
      )}

      <div style={{ width: 1, height: 20, backgroundColor: "var(--t-border)" }} />

      {/* Connection */}
      <div style={{ display: "flex", alignItems: "center", gap: 5, flexShrink: 0 }}>
        <div style={{ width: 6, height: 6, borderRadius: "50%", backgroundColor: connected ? colors.bull : colors.bear, boxShadow: `0 0 6px ${connected ? colors.bull : colors.bear}` }} />
        <span style={{ fontFamily: "monospace", fontSize: 8, color: connected ? colors.bull : colors.bear, letterSpacing: "0.06em" }}>
          {connected ? "LIVE" : "RECONNECTING"}
        </span>
      </div>

      {/* Back to dashboard */}
      <button
        onClick={() => navigate("/")}
        style={{
          padding: "5px 12px", fontFamily: "monospace", fontSize: 9, letterSpacing: "0.07em",
          color: "var(--t-muted)", backgroundColor: "transparent",
          border: "1px solid var(--t-border)", borderRadius: 2, cursor: "pointer",
          flexShrink: 0,
        }}
      >
        ← DASHBOARD
      </button>
    </div>
  );
}

// ── Main TradingPage ──────────────────────────────────────────────────────────

export function TradingPage() {
  const { prices, portfolio, signals, pnlHistory, portfolioEntities, setPortfolioEntities, connected, regime } = useExchangeData();
  const [selectedTicker, setSelectedTicker] = useState("BTC");

  const entry     = prices.find((p) => p.symbol === selectedTicker);
  const livePrice = entry?.price ?? null;
  const change24h = entry?.change_24h ?? 0;

  const handleClosePosition = useCallback((id: number) => {
    fetch(`/api/portfolio/close/${id}`, { method: "POST" });
  }, []);

  return (
    <div style={{
      display: "flex", flexDirection: "column", height: "100vh", overflow: "hidden",
      backgroundColor: "var(--t-bg)", color: "var(--t-text)",
    }}>
      <TopBar
        connected={connected}
        ticker={selectedTicker}
        price={livePrice}
        change={change24h}
        portfolio={portfolio}
        regime={regime}
      />

      <div style={{ flex: 1, display: "flex", overflow: "hidden" }}>
        <MarketsList
          prices={prices}
          selected={selectedTicker}
          onSelect={setSelectedTicker}
        />

        <AssetPanel
          ticker={selectedTicker}
          prices={prices}
          portfolio={portfolio}
          signals={signals}
          pnlHistory={pnlHistory}
          portfolioEntities={portfolioEntities}
          onPortfolioEntitiesChange={setPortfolioEntities}
          onClosePosition={handleClosePosition}
        />

        <OrderPanel
          ticker={selectedTicker}
          prices={prices}
          portfolio={portfolio}
        />
      </div>
    </div>
  );
}
