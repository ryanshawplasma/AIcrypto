import { useState, useEffect, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { useTheme } from "../lib/theme";

// ─── Types ────────────────────────────────────────────────────────────────────

interface WallCluster {
  price_bin: number;
  total_qty: number;
  total_volume_usd: number;
  is_mega_whale: boolean;
}

interface OIExchange {
  exchange: string;
  open_interest_usd: number;
}

interface LiquidityPayload {
  symbol: string;
  timestamp_utc: string;
  oi: {
    total_usd: number;
    by_exchange: OIExchange[];
    source: "coinglass" | "unavailable";
  };
  walls: {
    bids: WallCluster[];
    asks: WallCluster[];
  };
  summary: {
    strongest_bid_usd: number;
    strongest_ask_usd: number;
    mega_whale_bid_count: number;
    mega_whale_ask_count: number;
    total_bid_depth_usd: number;
    total_ask_depth_usd: number;
  };
  config: {
    bin_size: number;
    mega_whale_threshold_usd: number;
    depth_limit: number;
    top_walls_per_side: number;
    poll_interval_s: number;
  };
}

// ─── Constants ────────────────────────────────────────────────────────────────

const SYMBOLS = ["BTC", "ETH", "SOL", "BNB", "XRP"];

function fmt(n: number): string {
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000)     return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000)         return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}

function fmtPrice(n: number): string {
  if (n >= 10_000) return `$${n.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
  if (n >= 1)      return `$${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  return `$${n.toFixed(6)}`;
}

// ─── Stat box ─────────────────────────────────────────────────────────────────

function StatBox({
  label,
  value,
  color,
  sub,
}: {
  label: string;
  value: string;
  color: string;
  sub?: string;
}) {
  return (
    <div
      className="rounded-lg p-3 flex flex-col gap-0.5"
      style={{ backgroundColor: "var(--t-bg)", border: `1px solid ${color}25` }}
    >
      <div className="font-mono text-[10px] tracking-widest uppercase" style={{ color: "var(--t-muted)" }}>
        {label}
      </div>
      <div className="font-mono text-[15px] font-bold" style={{ color }}>
        {value}
      </div>
      {sub && (
        <div className="font-mono text-[10px]" style={{ color: "var(--t-muted)" }}>
          {sub}
        </div>
      )}
    </div>
  );
}

// ─── OI Panel ─────────────────────────────────────────────────────────────────

function OIPanel({ oi }: { oi: LiquidityPayload["oi"] }) {
  const { colors } = useTheme();
  const OI_COLOR = "#a371f7";

  if (oi.source === "unavailable") {
    return (
      <div
        className="rounded-lg border p-4 flex flex-col justify-center"
        style={{ borderColor: "var(--t-border)", backgroundColor: "var(--t-panel)" }}
      >
        <div className="font-mono text-[11px] font-bold tracking-widest mb-1" style={{ color: OI_COLOR }}>
          OPEN INTEREST
        </div>
        <div className="font-mono text-[12px]" style={{ color: "var(--t-muted)" }}>
          Add <span style={{ color: "var(--t-green)" }}>COINGLASS_API_KEY</span> to enable futures OI data.
        </div>
        <div className="font-mono text-[11px] mt-1" style={{ color: "var(--t-muted)" }}>
          Running in order-book-only mode.
        </div>
      </div>
    );
  }

  const topExchanges = oi.by_exchange.slice(0, 6);
  const maxEx = topExchanges[0]?.open_interest_usd ?? 1;

  return (
    <div
      className="rounded-lg border p-4"
      style={{ borderColor: "var(--t-border)", backgroundColor: "var(--t-panel)" }}
    >
      <div className="flex items-center justify-between mb-3">
        <div className="font-mono text-[11px] font-bold tracking-widest" style={{ color: OI_COLOR }}>
          OPEN INTEREST · FUTURES
        </div>
        <div className="font-mono text-[11px] font-bold" style={{ color: OI_COLOR }}>
          {fmt(oi.total_usd)}
        </div>
      </div>
      <div className="space-y-2">
        {topExchanges.map((ex) => {
          const pct = (ex.open_interest_usd / (oi.total_usd || 1)) * 100;
          const barW = (ex.open_interest_usd / maxEx) * 100;
          return (
            <div key={ex.exchange}>
              <div className="flex justify-between font-mono text-[11px] mb-0.5">
                <span style={{ color: "var(--t-text)" }}>{ex.exchange}</span>
                <span style={{ color: OI_COLOR }}>{fmt(ex.open_interest_usd)} · {pct.toFixed(1)}%</span>
              </div>
              <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: "var(--t-border)" }}>
                <div
                  className="h-full rounded-full transition-all duration-700"
                  style={{ width: `${barW}%`, backgroundColor: OI_COLOR }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── Wall bar row ─────────────────────────────────────────────────────────────

function WallRow({
  cluster,
  maxUsd,
  side,
  megaThreshold,
}: {
  cluster: WallCluster;
  maxUsd: number;
  side: "bid" | "ask";
  megaThreshold: number;
}) {
  const { colors } = useTheme();
  const color   = side === "bid" ? colors.bull : colors.bear;
  const barPct  = maxUsd > 0 ? (cluster.total_volume_usd / maxUsd) * 100 : 0;
  const isMega  = cluster.is_mega_whale;

  return (
    <div
      className="flex items-center gap-3 px-3 py-1.5 rounded transition-all duration-200"
      style={{
        backgroundColor: isMega ? color + "0c" : "transparent",
        border: isMega ? `1px solid ${color}25` : "1px solid transparent",
      }}
    >
      {/* Price */}
      <div className="font-mono text-[12px] w-28 shrink-0" style={{ color: isMega ? color : "var(--t-text)" }}>
        {fmtPrice(cluster.price_bin)}
        {isMega && (
          <span className="ml-1.5 text-[9px] tracking-widest" style={{ color }}>
            🐋
          </span>
        )}
      </div>

      {/* Bar */}
      <div className="flex-1 h-3 rounded-sm overflow-hidden" style={{ backgroundColor: "var(--t-border)" }}>
        <div
          className="h-full rounded-sm transition-all duration-700"
          style={{
            width: `${barPct}%`,
            backgroundColor: color,
            opacity: isMega ? 1 : 0.65,
          }}
        />
      </div>

      {/* Value */}
      <div className="font-mono text-[11px] w-20 text-right shrink-0" style={{ color: isMega ? color : "var(--t-muted)" }}>
        {fmt(cluster.total_volume_usd)}
      </div>

      {/* Qty */}
      <div className="font-mono text-[10px] w-16 text-right shrink-0" style={{ color: "var(--t-muted)" }}>
        {cluster.total_qty.toFixed(3)}
      </div>
    </div>
  );
}

// ─── Walls panel ──────────────────────────────────────────────────────────────

function WallsPanel({ payload }: { payload: LiquidityPayload }) {
  const { colors } = useTheme();
  const { walls, summary, config } = payload;

  // Sort by price for order-book depth view
  const asks = [...walls.asks].sort((a, b) => b.price_bin - a.price_bin); // highest ask first
  const bids = [...walls.bids].sort((a, b) => b.price_bin - a.price_bin); // highest bid first

  const bestAsk = asks.length ? asks[asks.length - 1].price_bin : 0;
  const bestBid = bids.length ? bids[0].price_bin : 0;
  const spread  = bestAsk > bestBid ? bestAsk - bestBid : null;

  const allUsd = [...asks, ...bids].map((c) => c.total_volume_usd);
  const maxUsd = allUsd.length ? Math.max(...allUsd) : 1;

  return (
    <div
      className="rounded-lg border overflow-hidden"
      style={{ borderColor: "var(--t-border)", backgroundColor: "var(--t-panel)" }}
    >
      {/* Panel header */}
      <div
        className="flex items-center justify-between px-4 py-2.5 border-b"
        style={{ borderColor: "var(--t-border)" }}
      >
        <div className="font-mono text-[11px] font-bold tracking-widest" style={{ color: "var(--t-muted)" }}>
          ORDER BOOK DEPTH · {payload.symbol} · ${config.bin_size} BINS
        </div>
        <div className="flex items-center gap-4 font-mono text-[11px]">
          {spread !== null && (
            <span style={{ color: "var(--t-muted)" }}>
              SPREAD: <span style={{ color: "var(--t-green)" }}>{fmtPrice(spread)}</span>
            </span>
          )}
          <span style={{ color: "var(--t-muted)" }}>
            QTY &nbsp;
            <span style={{ color: "var(--t-text)" }}>({payload.symbol})</span>
          </span>
        </div>
      </div>

      {/* Column headers */}
      <div className="flex items-center gap-3 px-3 py-1 border-b text-[10px] font-mono tracking-widest" style={{ borderColor: "var(--t-border)", color: "var(--t-muted)" }}>
        <span className="w-28 shrink-0">PRICE CLUSTER</span>
        <span className="flex-1">DEPTH</span>
        <span className="w-20 text-right shrink-0">NOTIONAL</span>
        <span className="w-16 text-right shrink-0">QTY</span>
      </div>

      {/* ── ASK WALLS (resistance) ── */}
      <div
        className="px-1 pt-1 pb-2"
        style={{ borderBottom: `1px solid ${colors.bear}30` }}
      >
        <div className="font-mono text-[10px] tracking-widest px-2 py-1 flex items-center gap-2"
          style={{ color: colors.bear }}>
          <span>▲ ASKS — RESISTANCE WALLS</span>
          {summary.mega_whale_ask_count > 0 && (
            <span style={{ color: colors.bear }}>
              🐋 ×{summary.mega_whale_ask_count} MEGA WHALE{summary.mega_whale_ask_count !== 1 ? "S" : ""}
            </span>
          )}
        </div>
        {asks.length === 0 ? (
          <div className="font-mono text-[12px] px-3 py-2" style={{ color: "var(--t-muted)" }}>No ask data yet…</div>
        ) : (
          asks.map((c) => (
            <WallRow key={`ask-${c.price_bin}`} cluster={c} maxUsd={maxUsd} side="ask" megaThreshold={config.mega_whale_threshold_usd} />
          ))
        )}
      </div>

      {/* ── SPREAD DIVIDER ── */}
      {spread !== null && (
        <div
          className="px-4 py-1.5 flex items-center gap-3"
          style={{ backgroundColor: "var(--t-bg)" }}
        >
          <div className="flex-1 h-px" style={{ backgroundColor: "var(--t-border)" }} />
          <span className="font-mono text-[10px] tracking-widest" style={{ color: "var(--t-green)" }}>
            ── MID ·  BID {fmtPrice(bestBid)}  ·  ASK {fmtPrice(bestAsk)}  ·  SPREAD {fmtPrice(spread)} ──
          </span>
          <div className="flex-1 h-px" style={{ backgroundColor: "var(--t-border)" }} />
        </div>
      )}

      {/* ── BID WALLS (support) ── */}
      <div className="px-1 pt-2 pb-1">
        <div className="font-mono text-[10px] tracking-widest px-2 py-1 flex items-center gap-2"
          style={{ color: colors.bull }}>
          <span>▼ BIDS — SUPPORT WALLS</span>
          {summary.mega_whale_bid_count > 0 && (
            <span style={{ color: colors.bull }}>
              🐋 ×{summary.mega_whale_bid_count} MEGA WHALE{summary.mega_whale_bid_count !== 1 ? "S" : ""}
            </span>
          )}
        </div>
        {bids.length === 0 ? (
          <div className="font-mono text-[12px] px-3 py-2" style={{ color: "var(--t-muted)" }}>No bid data yet…</div>
        ) : (
          bids.map((c) => (
            <WallRow key={`bid-${c.price_bin}`} cluster={c} maxUsd={maxUsd} side="bid" megaThreshold={config.mega_whale_threshold_usd} />
          ))
        )}
      </div>
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

export function LiquidityPage() {
  const navigate    = useNavigate();
  const { colors }  = useTheme();

  const [activeSym, setActiveSym]   = useState(SYMBOLS[0]);
  const [data, setData]             = useState<LiquidityPayload | null>(null);
  const [loading, setLoading]       = useState(true);
  const [error, setError]           = useState<string | null>(null);
  const [countdown, setCountdown]   = useState(0);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollRef  = useRef<ReturnType<typeof setInterval> | null>(null);
  const POLL_S   = 15;

  const fetchData = useCallback(async (sym: string) => {
    try {
      const r = await fetch(`/api/v1/market-intelligence/${sym}`);
      if (r.status === 503) {
        setError("Service warming up — data available in ~15s. Refresh automatically.");
        return;
      }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const json = await r.json();
      setData(json);
      setLastRefresh(new Date());
      setError(null);
      setCountdown(POLL_S);
    } catch (e: any) {
      setError(e.message ?? "Network error");
    } finally {
      setLoading(false);
    }
  }, []);

  // Load on symbol change
  useEffect(() => {
    setLoading(true);
    setData(null);
    setError(null);
    setCountdown(POLL_S);
    fetchData(activeSym);

    // Clear old timers
    if (pollRef.current)  clearInterval(pollRef.current);
    if (timerRef.current) clearInterval(timerRef.current);

    // Auto-refresh poll
    pollRef.current = setInterval(() => {
      fetchData(activeSym);
      setCountdown(POLL_S);
    }, POLL_S * 1000);

    // Countdown tick
    timerRef.current = setInterval(() => {
      setCountdown((c) => Math.max(c - 1, 0));
    }, 1000);

    return () => {
      if (pollRef.current)  clearInterval(pollRef.current);
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [activeSym, fetchData]);

  const isLive = !loading && !error && data !== null;

  return (
    <div
      className="min-h-screen flex flex-col"
      style={{ backgroundColor: "var(--t-bg)", color: "var(--t-text)" }}
    >
      {/* ── Header ── */}
      <div
        className="flex items-center justify-between px-5 shrink-0 header-shadow"
        style={{ height: 52, borderBottom: "1px solid var(--t-border)", backgroundColor: "var(--t-panel)" }}
      >
        {/* Brand */}
        <div className="flex items-center gap-3">
          <button onClick={() => navigate("/")} className="nav-btn">← HUB</button>
          <div style={{ width: 1, height: 18, background: "var(--t-border)" }} />
          <div>
            <div className="font-mono font-bold tracking-widest neon-green" style={{ fontSize: 13 }}>≋ LIQUIDITY SCANNER</div>
            <div className="font-mono tracking-widest" style={{ fontSize: 10, color: "var(--t-muted)", marginTop: 1 }}>
              WALLS · ORDER BOOK · OPEN INTEREST
            </div>
          </div>
        </div>

        {/* Symbol tabs */}
        <div className="flex items-center gap-1 p-0.5 rounded border" style={{ borderColor: "var(--t-border)", backgroundColor: "var(--t-bg)" }}>
          {SYMBOLS.map((sym) => {
            const active = sym === activeSym;
            return (
              <button
                key={sym}
                onClick={() => setActiveSym(sym)}
                className="px-3 py-1.5 font-mono text-[12px] tracking-widest rounded transition-all duration-200"
                style={
                  active
                    ? { backgroundColor: "var(--t-green)", color: "var(--t-bg)" }
                    : { color: "var(--t-muted)" }
                }
              >
                {sym}
              </button>
            );
          })}
        </div>

        {/* Right: refresh status + nav */}
        <div className="flex items-center gap-3">
          {/* Live indicator */}
          <div className="flex items-center gap-2 font-mono text-[11px]">
            <div
              className="w-2 h-2 rounded-full"
              style={{
                backgroundColor: isLive ? colors.bull : "var(--t-border)",
                boxShadow: isLive ? `0 0 6px ${colors.bull}` : "none",
                animation: isLive ? "pulseGreen 1.5s ease-in-out infinite" : "none",
              }}
            />
            <span style={{ color: isLive ? colors.bull : "var(--t-muted)" }}>
              {isLive ? `LIVE · ${countdown}s` : loading ? "LOADING…" : "ERROR"}
            </span>
          </div>
          {lastRefresh && (
            <span className="font-mono text-[10px]" style={{ color: "var(--t-muted)" }}>
              {lastRefresh.toLocaleTimeString()}
            </span>
          )}
          <button onClick={() => navigate("/features")} className="nav-btn">◈ FEATURES</button>
        </div>
      </div>

      {/* ── Body ── */}
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-6xl mx-auto px-6 py-6">

          {/* Error state */}
          {error && (
            <div
              className="mb-4 rounded-lg border p-4 font-mono text-[12px] flex items-start gap-3"
              style={{ borderColor: colors.bear + "60", backgroundColor: colors.bear + "0c", color: colors.bear }}
            >
              <span className="shrink-0 text-lg">⚠</span>
              <div>
                <div className="font-bold mb-1">Service unavailable</div>
                <div style={{ color: "var(--t-muted)" }}>{error}</div>
                <div className="mt-2" style={{ color: "var(--t-muted)" }}>
                  Make sure the backend is running:{" "}
                  <code style={{ color: "var(--t-green)" }}>python main.py</code> in the{" "}
                  <code style={{ color: "var(--t-green)" }}>backend/</code> folder,
                  or double-click <code style={{ color: "var(--t-green)" }}>start.bat</code>.
                </div>
              </div>
            </div>
          )}

          {/* Skeleton */}
          {loading && !error && (
            <div className="space-y-3 animate-pulse">
              <div className="h-24 rounded-lg" style={{ backgroundColor: "var(--t-panel)" }} />
              <div className="h-64 rounded-lg" style={{ backgroundColor: "var(--t-panel)" }} />
              <div className="font-mono text-[12px] text-center" style={{ color: "var(--t-muted)" }}>
                Fetching order book for {activeSym}…
              </div>
            </div>
          )}

          {/* Data */}
          {data && !loading && (
            <>
              {/* ── Summary row ── */}
              <div className="grid grid-cols-3 gap-3 mb-4 lg:grid-cols-6">
                <StatBox
                  label="Strongest Bid"
                  value={fmt(data.summary.strongest_bid_usd)}
                  color={colors.bull}
                  sub="support"
                />
                <StatBox
                  label="Strongest Ask"
                  value={fmt(data.summary.strongest_ask_usd)}
                  color={colors.bear}
                  sub="resistance"
                />
                <StatBox
                  label="Total Bid Depth"
                  value={fmt(data.summary.total_bid_depth_usd)}
                  color={colors.bull}
                />
                <StatBox
                  label="Total Ask Depth"
                  value={fmt(data.summary.total_ask_depth_usd)}
                  color={colors.bear}
                />
                <StatBox
                  label="🐋 Mega Bids"
                  value={String(data.summary.mega_whale_bid_count)}
                  color={colors.bull}
                  sub={`>${fmt(data.config.mega_whale_threshold_usd)}`}
                />
                <StatBox
                  label="🐋 Mega Asks"
                  value={String(data.summary.mega_whale_ask_count)}
                  color={colors.bear}
                  sub={`>${fmt(data.config.mega_whale_threshold_usd)}`}
                />
              </div>

              {/* ── OI + Walls layout ── */}
              <div className="grid grid-cols-1 xl:grid-cols-[340px_1fr] gap-4">
                {/* Left: OI */}
                <div className="flex flex-col gap-4">
                  <OIPanel oi={data.oi} />

                  {/* Config card */}
                  <div
                    className="rounded-lg border p-4"
                    style={{ borderColor: "var(--t-border)", backgroundColor: "var(--t-panel)" }}
                  >
                    <div className="font-mono text-[11px] font-bold tracking-widest mb-3" style={{ color: "var(--t-muted)" }}>
                      SCAN CONFIG
                    </div>
                    {[
                      { label: "Bin Size",       value: `$${data.config.bin_size}` },
                      { label: "Depth Levels",   value: data.config.depth_limit.toString() },
                      { label: "Walls per Side", value: data.config.top_walls_per_side.toString() },
                      { label: "Poll Interval",  value: `${data.config.poll_interval_s}s` },
                      { label: "Mega Threshold", value: fmt(data.config.mega_whale_threshold_usd) },
                      { label: "OI Source",      value: data.oi.source === "coinglass" ? "CoinGlass v4" : "Not configured" },
                    ].map((r) => (
                      <div key={r.label} className="flex justify-between font-mono text-[11px] py-1" style={{ borderBottom: "1px solid var(--t-border)" }}>
                        <span style={{ color: "var(--t-muted)" }}>{r.label}</span>
                        <span style={{ color: "var(--t-text)" }}>{r.value}</span>
                      </div>
                    ))}
                    <div className="font-mono text-[10px] mt-3" style={{ color: "var(--t-muted)" }}>
                      Configure in{" "}
                      <span
                        className="cursor-pointer underline"
                        style={{ color: "var(--t-green)" }}
                        onClick={() => navigate("/api-keys")}
                      >
                        API Keys ↗
                      </span>
                    </div>
                  </div>
                </div>

                {/* Right: Walls */}
                <WallsPanel payload={data} />
              </div>
            </>
          )}
        </div>
      </div>

      {/* ── Footer ── */}
      <div
        className="px-6 py-2 border-t font-mono text-[10px] flex items-center justify-between shrink-0"
        style={{ borderColor: "var(--t-border)", backgroundColor: "var(--t-panel)", color: "var(--t-muted)" }}
      >
        <span>
          ENDPOINT · <span style={{ color: "var(--t-green)" }}>/api/v1/market-intelligence/{"{symbol}"}</span>
          {" · "}WALLS <span style={{ color: "var(--t-green)" }}>/walls</span>
        </span>
        <span>
          Binance REST v3 depth · {data?.config.poll_interval_s ?? 15}s auto-refresh · in-memory cache
        </span>
      </div>
    </div>
  );
}
