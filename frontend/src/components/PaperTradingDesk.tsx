import { useState, useMemo, useCallback, useEffect } from "react";
import { useTheme } from "../lib/theme";
import type { Portfolio, PriceEntry, OpenPosition, ClosedTrade } from "../lib/types";

interface Props {
  portfolio: Portfolio | null;
  prices: PriceEntry[];
}

// ── number formatters ─────────────────────────────────────────────────────────

function fmtPrice(v: number | null | undefined): string {
  if (v == null) return "—";
  if (v >= 10_000) return v.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (v >= 1000)   return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (v >= 1)      return v.toFixed(4);
  return v.toFixed(6);
}

function fmtUsd(v: number, showSign = true): string {
  const s = showSign ? (v >= 0 ? "+" : "") : "";
  return `${s}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtBal(v: number): string {
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtPct(v: number): string {
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
}

// ── shared styles ─────────────────────────────────────────────────────────────

const PANEL: React.CSSProperties = {
  backgroundColor: "var(--t-panel)",
  border: "1px solid var(--t-border)",
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
};

const TH: React.CSSProperties = {
  textAlign: "left",
  padding: "3px 8px",
  fontSize: 11,
  fontFamily: "monospace",
  letterSpacing: "0.08em",
  textTransform: "uppercase",
  whiteSpace: "nowrap",
  color: "var(--t-muted)",
  borderBottom: "1px solid var(--t-border)",
  backgroundColor: "rgba(0,0,0,0.35)",
  position: "sticky",
  top: 0,
  zIndex: 1,
  userSelect: "none",
};

// ── Watchlist panel ───────────────────────────────────────────────────────────

type WatchSort = "rank" | "change" | "price" | "name";

function Watchlist({
  prices,
  selectedTicker,
  onSelect,
}: {
  prices: PriceEntry[];
  selectedTicker: string | null;
  onSelect: (t: string) => void;
}) {
  const { colors } = useTheme();
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<WatchSort>("rank");
  const [sortAsc, setSortAsc] = useState(true);

  const filtered = useMemo(() => {
    const q = search.trim().toUpperCase();
    const list = q ? prices.filter((p) => p.symbol.includes(q)) : [...prices];
    list.sort((a, b) => {
      let diff = 0;
      if (sort === "rank")   diff = (a.rank ?? 999) - (b.rank ?? 999);
      if (sort === "change") diff = (a.change_24h ?? 0) - (b.change_24h ?? 0);
      if (sort === "price")  diff = (a.price ?? 0) - (b.price ?? 0);
      if (sort === "name")   diff = a.symbol.localeCompare(b.symbol);
      return sortAsc ? diff : -diff;
    });
    return list;
  }, [prices, search, sort, sortAsc]);

  function toggleSort(s: WatchSort) {
    if (sort === s) setSortAsc((x) => !x);
    else { setSort(s); setSortAsc(s === "rank" || s === "name"); }
  }

  const sortArrow = (s: WatchSort) => sort === s ? (sortAsc ? " ↑" : " ↓") : "";

  return (
    <div style={{ ...PANEL, width: 220, flexShrink: 0 }}>
      {/* Header */}
      <div style={{ padding: "6px 8px 4px", borderBottom: "1px solid var(--t-border)", backgroundColor: "rgba(0,0,0,0.3)", flexShrink: 0 }}>
        <div style={{ fontSize: 11, fontFamily: "monospace", color: colors.accent, letterSpacing: "0.1em", marginBottom: 4 }}>
          WATCHLIST
        </div>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search symbol…"
          style={{
            width: "100%",
            backgroundColor: "rgba(0,0,0,0.4)",
            border: "1px solid var(--t-border)",
            borderRadius: 2,
            padding: "3px 6px",
            fontFamily: "monospace",
            fontSize: 12,
            color: "var(--t-text)",
            outline: "none",
            boxSizing: "border-box",
          }}
        />
      </div>

      {/* Sort header */}
      <div style={{ display: "flex", borderBottom: "1px solid var(--t-border)", backgroundColor: "rgba(0,0,0,0.25)", flexShrink: 0 }}>
        {([["rank","#"], ["name","SYMBOL"], ["price","PRICE"], ["change","24H"]] as [WatchSort,string][]).map(([s,label]) => (
          <button
            key={s}
            onClick={() => toggleSort(s)}
            style={{
              flex: s === "name" ? 2 : 1,
              padding: "3px 4px",
              fontFamily: "monospace",
              fontSize: 13,
              letterSpacing: "0.06em",
              textAlign: s === "price" || s === "change" ? "right" : "left",
              color: sort === s ? colors.accent : "var(--t-muted)",
              backgroundColor: "transparent",
              cursor: "pointer",
              border: "none",
              outline: "none",
              whiteSpace: "nowrap",
            }}
          >
            {label}{sortArrow(s)}
          </button>
        ))}
      </div>

      {/* Asset rows */}
      <div style={{ flex: 1, overflowY: "auto" }}>
        {filtered.map((p, i) => {
          const chg = p.change_24h ?? 0;
          const isUp = chg > 0;
          const isSelected = p.symbol === selectedTicker;
          return (
            <button
              key={p.symbol}
              onClick={() => onSelect(p.symbol)}
              style={{
                display: "flex",
                alignItems: "center",
                width: "100%",
                padding: "4px 8px",
                borderBottom: "1px solid rgba(255,255,255,0.03)",
                backgroundColor: isSelected
                  ? colors.accent + "22"
                  : i % 2 === 0 ? "transparent" : "rgba(0,0,0,0.12)",
                cursor: "pointer",
                border: "none",
                outline: "none",
                textAlign: "left",
              }}
            >
              <span style={{ fontFamily: "monospace", fontSize: 11, color: "var(--t-muted)", width: 18, flexShrink: 0 }}>
                {p.rank ?? "—"}
              </span>
              <span style={{ fontFamily: "monospace", fontSize: 12, fontWeight: 700, color: isSelected ? colors.accent : "var(--t-text)", flex: 1 }}>
                {p.symbol}
              </span>
              <span style={{ fontFamily: "monospace", fontSize: 11, color: "var(--t-text)", marginRight: 6, textAlign: "right" }}>
                {fmtPrice(p.price)}
              </span>
              <span style={{ fontFamily: "monospace", fontSize: 11, color: isUp ? colors.bull : colors.bear, width: 46, textAlign: "right", flexShrink: 0 }}>
                {chg >= 0 ? "+" : ""}{chg.toFixed(1)}%
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ── Order Ticket ──────────────────────────────────────────────────────────────

function OrderTicket({
  prices,
  portfolio,
  selectedTicker,
  onOrderPlaced,
}: {
  prices: PriceEntry[];
  portfolio: Portfolio | null;
  selectedTicker: string | null;
  onOrderPlaced: () => void;
}) {
  const { colors } = useTheme();
  const [usdStr, setUsdStr]     = useState("");
  const [slPriceStr, setSlPriceStr] = useState("");
  const [slPctStr, setSlPctStr]   = useState("3.00");
  const [tpPriceStr, setTpPriceStr] = useState("");
  const [tpPctStr, setTpPctStr]   = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError]         = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const priceEntry = prices.find((p) => p.symbol === selectedTicker);
  const currentPrice = priceEntry?.price ?? null;
  const balance = portfolio?.virtual_balance ?? 0;

  // When ticker or price changes, recalculate SL from pct
  useEffect(() => {
    if (!currentPrice) return;
    const pct = parseFloat(slPctStr);
    if (!isNaN(pct) && pct > 0) {
      setSlPriceStr(fmtPrice(currentPrice * (1 - pct / 100)));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTicker, currentPrice]);

  function handleSlPriceChange(v: string) {
    setSlPriceStr(v);
    const sl = parseFloat(v);
    if (currentPrice && !isNaN(sl) && sl > 0) {
      const pct = ((currentPrice - sl) / currentPrice) * 100;
      setSlPctStr(pct > 0 ? pct.toFixed(2) : "");
    }
  }

  function handleSlPctChange(v: string) {
    setSlPctStr(v);
    const pct = parseFloat(v);
    if (currentPrice && !isNaN(pct) && pct > 0) {
      setSlPriceStr(fmtPrice(currentPrice * (1 - pct / 100)));
    }
  }

  function handleTpPriceChange(v: string) {
    setTpPriceStr(v);
    const tp = parseFloat(v);
    if (currentPrice && !isNaN(tp) && tp > 0) {
      const pct = ((tp - currentPrice) / currentPrice) * 100;
      setTpPctStr(pct > 0 ? pct.toFixed(2) : "");
    }
  }

  function handleTpPctChange(v: string) {
    setTpPctStr(v);
    const pct = parseFloat(v);
    if (currentPrice && !isNaN(pct) && pct > 0) {
      setTpPriceStr(fmtPrice(currentPrice * (1 + pct / 100)));
    }
  }

  function setBalPct(pct: number) {
    setUsdStr((balance * pct).toFixed(2));
  }

  const usd = parseFloat(usdStr) || 0;
  const slPrice = parseFloat(slPriceStr) || 0;
  const slPct = parseFloat(slPctStr) || 0;
  const tpPrice = parseFloat(tpPriceStr) || 0;
  const tpPct = parseFloat(tpPctStr) || 0;
  const riskUsd = usd * (slPct / 100);
  const rewardUsd = tpPct > 0 ? usd * (tpPct / 100) : null;
  const rr = rewardUsd && riskUsd > 0 ? (rewardUsd / riskUsd).toFixed(1) : null;
  const quantity = currentPrice && usd > 0 ? usd / currentPrice : null;

  const canSubmit = !!(selectedTicker && currentPrice && usd > 0 && usd <= balance && slPrice > 0 && slPrice < currentPrice);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit || !selectedTicker) return;
    setSubmitting(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const resp = await fetch("/api/paper/order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ticker: selectedTicker,
          usd_amount: usd,
          stop_loss_price: slPrice,
          take_profit_price: tpPrice > 0 ? tpPrice : null,
        }),
      });
      if (!resp.ok) {
        const err = await resp.json();
        throw new Error(err.detail ?? "Order failed");
      }
      const pos = await resp.json();
      setSuccessMsg(`BUY ${pos.ticker} ${(pos.quantity as number).toFixed(6)} @ ${fmtPrice(pos.entry_price as number)}`);
      setUsdStr("");
      setTpPriceStr("");
      setTpPctStr("");
      onOrderPlaced();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Order failed");
    } finally {
      setSubmitting(false);
    }
  }

  const inputStyle: React.CSSProperties = {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.4)",
    border: "1px solid var(--t-border)",
    borderRadius: 2,
    padding: "5px 8px",
    fontFamily: "monospace",
    fontSize: 11,
    color: "var(--t-text)",
    outline: "none",
    minWidth: 0,
  };

  const smallInput: React.CSSProperties = {
    width: 72,
    backgroundColor: "rgba(0,0,0,0.4)",
    border: "1px solid var(--t-border)",
    borderRadius: 2,
    padding: "4px 6px",
    fontFamily: "monospace",
    fontSize: 13,
    color: "var(--t-text)",
    outline: "none",
    flexShrink: 0,
  };

  const label: React.CSSProperties = {
    fontFamily: "monospace",
    fontSize: 11,
    letterSpacing: "0.08em",
    color: "var(--t-muted)",
    textTransform: "uppercase",
  };

  return (
    <div style={{ ...PANEL, width: 290, flexShrink: 0 }}>
      {/* Title */}
      <div style={{ padding: "6px 10px", borderBottom: "1px solid var(--t-border)", backgroundColor: "rgba(0,0,0,0.3)", flexShrink: 0 }}>
        <div style={{ fontSize: 11, fontFamily: "monospace", color: colors.accent, letterSpacing: "0.1em" }}>NEW ORDER — PAPER</div>
      </div>

      {/* Asset display */}
      <div style={{ padding: "8px 10px", borderBottom: "1px solid var(--t-border)", backgroundColor: "rgba(0,0,0,0.15)", flexShrink: 0 }}>
        {selectedTicker && currentPrice ? (
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ fontFamily: "monospace", fontSize: 15, fontWeight: 700, color: "var(--t-text)" }}>{selectedTicker}</span>
            <span style={{ fontFamily: "monospace", fontSize: 13, color: colors.accent }}>{fmtPrice(currentPrice)}</span>
            <span style={{ fontFamily: "monospace", fontSize: 12, color: (priceEntry?.change_24h ?? 0) >= 0 ? colors.bull : colors.bear }}>
              {fmtPct(priceEntry?.change_24h ?? 0)}
            </span>
            <span style={{ fontFamily: "monospace", fontSize: 11, color: "var(--t-muted)", marginLeft: "auto" }}>MARKET</span>
          </div>
        ) : (
          <div style={{ fontFamily: "monospace", fontSize: 12, color: "var(--t-muted)" }}>
            ← Select an asset from the watchlist
          </div>
        )}
      </div>

      <form onSubmit={handleSubmit} style={{ flex: 1, overflowY: "auto", padding: "10px", display: "flex", flexDirection: "column", gap: 10 }}>
        {/* Side — only BUY for paper */}
        <div style={{ display: "flex", gap: 4 }}>
          <div style={{ flex: 1, padding: "6px 0", textAlign: "center", fontFamily: "monospace", fontSize: 13, fontWeight: 700, color: "var(--t-bg)", backgroundColor: colors.bull, borderRadius: 2, letterSpacing: "0.06em" }}>
            ◉ BUY / LONG
          </div>
        </div>

        {/* Size */}
        <div>
          <div style={{ ...label, marginBottom: 4 }}>SIZE (USD)</div>
          <div style={{ display: "flex", gap: 4 }}>
            <div style={{ position: "relative", flex: 1 }}>
              <span style={{ position: "absolute", left: 8, top: "50%", transform: "translateY(-50%)", fontFamily: "monospace", fontSize: 11, color: "var(--t-muted)" }}>$</span>
              <input
                value={usdStr}
                onChange={(e) => setUsdStr(e.target.value)}
                placeholder="0.00"
                type="number"
                min="1"
                step="any"
                style={{ ...inputStyle, paddingLeft: 18 }}
              />
            </div>
          </div>
          <div style={{ display: "flex", gap: 4, marginTop: 4 }}>
            {[["10%", 0.1], ["25%", 0.25], ["50%", 0.5], ["MAX", 1.0]].map(([lbl, pct]) => (
              <button
                key={lbl as string}
                type="button"
                onClick={() => setBalPct(pct as number)}
                style={{
                  flex: 1,
                  padding: "3px 0",
                  fontFamily: "monospace",
                  fontSize: 11,
                  letterSpacing: "0.06em",
                  color: "var(--t-muted)",
                  backgroundColor: "rgba(0,0,0,0.3)",
                  border: "1px solid var(--t-border)",
                  borderRadius: 2,
                  cursor: "pointer",
                }}
              >
                {lbl as string}
              </button>
            ))}
          </div>
          {quantity && (
            <div style={{ fontFamily: "monospace", fontSize: 11, color: "var(--t-muted)", marginTop: 3 }}>
              ≈ {quantity.toFixed(6)} {selectedTicker}
            </div>
          )}
        </div>

        {/* Stop Loss */}
        <div>
          <div style={{ ...label, marginBottom: 4 }}>STOP LOSS</div>
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <div style={{ position: "relative", flex: 1 }}>
              <span style={{ position: "absolute", left: 6, top: "50%", transform: "translateY(-50%)", fontFamily: "monospace", fontSize: 12, color: "var(--t-muted)" }}>$</span>
              <input
                value={slPriceStr}
                onChange={(e) => handleSlPriceChange(e.target.value)}
                placeholder="price"
                type="number"
                step="any"
                style={{ ...inputStyle, fontSize: 13, paddingLeft: 14 }}
              />
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
              <input
                value={slPctStr}
                onChange={(e) => handleSlPctChange(e.target.value)}
                placeholder="3.00"
                type="number"
                step="0.1"
                min="0.1"
                style={{ ...smallInput, color: colors.bear }}
              />
              <span style={{ fontFamily: "monospace", fontSize: 12, color: colors.bear }}>%</span>
            </div>
          </div>
        </div>

        {/* Take Profit */}
        <div>
          <div style={{ ...label, marginBottom: 4 }}>TAKE PROFIT <span style={{ color: "var(--t-muted)", fontStyle: "normal", letterSpacing: 0, textTransform: "none", fontSize: 7 }}>(optional)</span></div>
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <div style={{ position: "relative", flex: 1 }}>
              <span style={{ position: "absolute", left: 6, top: "50%", transform: "translateY(-50%)", fontFamily: "monospace", fontSize: 12, color: "var(--t-muted)" }}>$</span>
              <input
                value={tpPriceStr}
                onChange={(e) => handleTpPriceChange(e.target.value)}
                placeholder="price"
                type="number"
                step="any"
                style={{ ...inputStyle, fontSize: 13, paddingLeft: 14 }}
              />
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
              <input
                value={tpPctStr}
                onChange={(e) => handleTpPctChange(e.target.value)}
                placeholder="0.00"
                type="number"
                step="0.1"
                min="0"
                style={{ ...smallInput, color: colors.bull }}
              />
              <span style={{ fontFamily: "monospace", fontSize: 12, color: colors.bull }}>%</span>
            </div>
          </div>
        </div>

        {/* Risk/Reward summary */}
        {usd > 0 && slPct > 0 && (
          <div style={{ backgroundColor: "rgba(0,0,0,0.3)", border: "1px solid var(--t-border)", borderRadius: 2, padding: "8px 10px" }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "4px 0" }}>
              <span style={{ fontFamily: "monospace", fontSize: 11, color: "var(--t-muted)" }}>RISK</span>
              <span style={{ fontFamily: "monospace", fontSize: 12, color: colors.bear, textAlign: "right" }}>
                -{fmtBal(riskUsd)} ({slPct.toFixed(2)}%)
              </span>
              {rewardUsd != null && (
                <>
                  <span style={{ fontFamily: "monospace", fontSize: 11, color: "var(--t-muted)" }}>REWARD</span>
                  <span style={{ fontFamily: "monospace", fontSize: 12, color: colors.bull, textAlign: "right" }}>
                    +{fmtBal(rewardUsd)} ({tpPct.toFixed(2)}%)
                  </span>
                  <span style={{ fontFamily: "monospace", fontSize: 11, color: "var(--t-muted)" }}>R:R</span>
                  <span style={{ fontFamily: "monospace", fontSize: 12, color: rr && parseFloat(rr) >= 2 ? colors.bull : "var(--t-muted)", textAlign: "right", fontWeight: 700 }}>
                    1 : {rr}
                  </span>
                </>
              )}
              <span style={{ fontFamily: "monospace", fontSize: 11, color: "var(--t-muted)" }}>SIZE vs BAL</span>
              <span style={{ fontFamily: "monospace", fontSize: 12, color: usd / balance > 0.5 ? colors.bear : "var(--t-muted)", textAlign: "right" }}>
                {((usd / balance) * 100).toFixed(1)}%
              </span>
            </div>
          </div>
        )}

        {error && (
          <div style={{ fontFamily: "monospace", fontSize: 12, color: colors.bear, padding: "4px 8px", backgroundColor: colors.bear + "18", border: `1px solid ${colors.bear}44`, borderRadius: 2 }}>
            ✕ {error}
          </div>
        )}

        {successMsg && (
          <div style={{ fontFamily: "monospace", fontSize: 12, color: colors.bull, padding: "4px 8px", backgroundColor: colors.bull + "18", border: `1px solid ${colors.bull}44`, borderRadius: 2 }}>
            ✓ {successMsg}
          </div>
        )}

        <button
          type="submit"
          disabled={!canSubmit || submitting}
          style={{
            padding: "8px",
            fontFamily: "monospace",
            fontSize: 13,
            fontWeight: 700,
            letterSpacing: "0.1em",
            color: "var(--t-bg)",
            backgroundColor: canSubmit ? colors.bull : "var(--t-border)",
            border: "none",
            borderRadius: 2,
            cursor: canSubmit ? "pointer" : "not-allowed",
            opacity: submitting ? 0.6 : 1,
            textTransform: "uppercase",
            textShadow: canSubmit ? `0 0 8px ${colors.bull}` : "none",
          }}
        >
          {submitting ? "PLACING…" : `◉ PLACE BUY ORDER`}
          {canSubmit && usd > 0 && ` — ${fmtBal(usd)}`}
        </button>
      </form>
    </div>
  );
}

// ── Positions & History panel ─────────────────────────────────────────────────

type PosTab = "open" | "history";

interface EditStops {
  posId: number;
  sl: string;
  tp: string;
  loading: boolean;
}

function PositionsPanel({
  portfolio,
  onClose,
}: {
  portfolio: Portfolio | null;
  onClose: (posId: number) => void;
}) {
  const { colors } = useTheme();
  const [tab, setTab] = useState<PosTab>("open");
  const [editStops, setEditStops] = useState<EditStops | null>(null);
  const [closingId, setClosingId] = useState<number | null>(null);

  const balance = portfolio?.virtual_balance ?? 0;
  const unrealized = portfolio?.unrealized_pnl ?? 0;
  const equity = balance + unrealized;
  const realized = portfolio?.realized_pnl ?? 0;
  const openPositions = portfolio?.open_positions ?? [];
  const closedTrades = portfolio?.closed_trades ?? [];

  async function handleClose(posId: number) {
    setClosingId(posId);
    try {
      await fetch(`/api/portfolio/close/${posId}`, { method: "POST" });
      onClose(posId);
    } finally {
      setClosingId(null);
    }
  }

  async function handleSaveStops() {
    if (!editStops) return;
    const { posId, sl, tp } = editStops;
    setEditStops((e) => e ? { ...e, loading: true } : null);
    try {
      const resp = await fetch(`/api/paper/positions/${posId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stop_loss_price: parseFloat(sl),
          take_profit_price: tp ? parseFloat(tp) : null,
        }),
      });
      if (!resp.ok) {
        const err = await resp.json();
        alert(err.detail ?? "Failed to update stops");
      }
    } finally {
      setEditStops(null);
    }
  }

  const tdBase: React.CSSProperties = {
    padding: "5px 8px",
    fontFamily: "monospace",
    fontSize: 13,
    whiteSpace: "nowrap",
    borderBottom: "1px solid rgba(255,255,255,0.04)",
  };

  return (
    <div style={{ ...PANEL, flex: 1 }}>
      {/* Account bar */}
      <div style={{ display: "flex", flexShrink: 0, borderBottom: "1px solid var(--t-border)", backgroundColor: "rgba(0,0,0,0.3)" }}>
        {[
          { label: "BALANCE",    value: fmtBal(balance),                color: "var(--t-text)" },
          { label: "EQUITY",     value: fmtBal(equity),                 color: colors.accent },
          { label: "UNREALIZED", value: fmtUsd(unrealized),             color: unrealized >= 0 ? colors.bull : colors.bear },
          { label: "REALIZED",   value: fmtUsd(realized),               color: realized >= 0 ? colors.bull : colors.bear },
          { label: "NET P&L",    value: fmtUsd(unrealized + realized),  color: (unrealized + realized) >= 0 ? colors.bull : colors.bear },
        ].map((item, i) => (
          <div
            key={item.label}
            style={{
              flex: 1,
              padding: "5px 8px",
              borderRight: i < 4 ? "1px solid var(--t-border)" : "none",
              display: "flex",
              flexDirection: "column",
            }}
          >
            <div style={{ fontFamily: "monospace", fontSize: 13, color: "var(--t-muted)", letterSpacing: "0.07em" }}>{item.label}</div>
            <div style={{ fontFamily: "monospace", fontSize: 13, fontWeight: 700, color: item.color }}>{item.value}</div>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <div style={{ display: "flex", borderBottom: "1px solid var(--t-border)", backgroundColor: "rgba(0,0,0,0.2)", flexShrink: 0, paddingLeft: 4 }}>
        {([["open", `OPEN POSITIONS (${openPositions.length})`], ["history", `HISTORY (${closedTrades.length})`]] as [PosTab,string][]).map(([t, label]) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            style={{
              padding: "4px 12px 3px",
              fontFamily: "monospace",
              fontSize: 11,
              letterSpacing: "0.07em",
              color: tab === t ? colors.accent : "var(--t-muted)",
              borderBottom: tab === t ? `1.5px solid ${colors.accent}` : "1.5px solid transparent",
              backgroundColor: "transparent",
              border: "none",
              cursor: "pointer",
              outline: "none",
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Content */}
      <div style={{ flex: 1, overflow: "auto" }}>
        {tab === "open" && (
          openPositions.length === 0 ? (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: "100%", gap: 6 }}>
              <div style={{ fontFamily: "monospace", fontSize: 13, color: "var(--t-muted)" }}>No open positions</div>
              <div style={{ fontFamily: "monospace", fontSize: 11, color: "var(--t-muted)", opacity: 0.5 }}>Place an order using the ticket on the left</div>
            </div>
          ) : (
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  {["#", "Symbol", "Source", "Qty", "Entry", "S/L", "T/P", "Current", "P&L", "ROI", "Actions"].map((h) => (
                    <th key={h} style={TH}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {openPositions.map((pos, i) => {
                  const pnlColor = pos.unrealized_pnl > 0 ? colors.bull : pos.unrealized_pnl < 0 ? colors.bear : "var(--t-muted)";
                  const roi = pos.allocated_usd > 0 ? (pos.unrealized_pnl / pos.allocated_usd) * 100 : 0;
                  const rowBg = i % 2 === 0 ? "transparent" : "rgba(0,0,0,0.18)";
                  const isEditing = editStops?.posId === pos.id;
                  const td = { ...tdBase, backgroundColor: rowBg };
                  return [
                    <tr key={pos.id}>
                      <td style={{ ...td, color: "var(--t-muted)" }}>{i + 1}</td>
                      <td style={{ ...td, color: "var(--t-text)", fontWeight: 700 }}>{pos.ticker}</td>
                      <td style={{ ...td, fontSize: 8 }}>
                        <span style={{ color: pos.is_manual ? colors.accent2 : "var(--t-muted)", backgroundColor: (pos.is_manual ? colors.accent2 : "var(--t-muted)") + "22", padding: "1px 4px", borderRadius: 2 }}>
                          {pos.is_manual ? "MANUAL" : "AI"}
                        </span>
                      </td>
                      <td style={{ ...td, color: "var(--t-text)" }}>{pos.quantity.toFixed(pos.quantity < 0.01 ? 6 : 4)}</td>
                      <td style={{ ...td, color: "var(--t-text)" }}>{fmtPrice(pos.entry_price)}</td>
                      <td style={{ ...td, color: colors.bear }}>
                        {isEditing ? (
                          <input
                            value={editStops.sl}
                            onChange={(e) => setEditStops((s) => s ? { ...s, sl: e.target.value } : null)}
                            onKeyDown={(e) => { if (e.key === "Enter") handleSaveStops(); if (e.key === "Escape") setEditStops(null); }}
                            style={{ width: 80, backgroundColor: "rgba(0,0,0,0.5)", border: `1px solid ${colors.bear}`, borderRadius: 2, padding: "2px 4px", fontFamily: "monospace", fontSize: 13, color: colors.bear, outline: "none" }}
                          />
                        ) : fmtPrice(pos.stop_loss_price)}
                      </td>
                      <td style={{ ...td, color: colors.bull }}>
                        {isEditing ? (
                          <input
                            value={editStops.tp}
                            onChange={(e) => setEditStops((s) => s ? { ...s, tp: e.target.value } : null)}
                            onKeyDown={(e) => { if (e.key === "Enter") handleSaveStops(); if (e.key === "Escape") setEditStops(null); }}
                            placeholder="none"
                            style={{ width: 80, backgroundColor: "rgba(0,0,0,0.5)", border: `1px solid ${colors.bull}`, borderRadius: 2, padding: "2px 4px", fontFamily: "monospace", fontSize: 13, color: colors.bull, outline: "none" }}
                          />
                        ) : (pos.take_profit_price ? fmtPrice(pos.take_profit_price) : <span style={{ color: "var(--t-muted)" }}>—</span>)}
                      </td>
                      <td style={{ ...td, color: colors.accent }}>{fmtPrice(pos.current_price)}</td>
                      <td style={{ ...td, color: pnlColor, fontWeight: 700, textShadow: `0 0 6px ${pnlColor}55` }}>
                        {fmtUsd(pos.unrealized_pnl)}
                      </td>
                      <td style={{ ...td, color: pnlColor, fontSize: 9 }}>{fmtPct(roi)}</td>
                      <td style={{ ...td }}>
                        {isEditing ? (
                          <div style={{ display: "flex", gap: 4 }}>
                            <button
                              onClick={handleSaveStops}
                              disabled={editStops.loading}
                              style={{ padding: "2px 6px", fontFamily: "monospace", fontSize: 11, color: colors.bull, backgroundColor: colors.bull + "22", border: `1px solid ${colors.bull}55`, borderRadius: 2, cursor: "pointer" }}
                            >
                              {editStops.loading ? "…" : "✓ SAVE"}
                            </button>
                            <button
                              onClick={() => setEditStops(null)}
                              style={{ padding: "2px 6px", fontFamily: "monospace", fontSize: 11, color: "var(--t-muted)", backgroundColor: "transparent", border: "1px solid var(--t-border)", borderRadius: 2, cursor: "pointer" }}
                            >
                              ✕
                            </button>
                          </div>
                        ) : (
                          <div style={{ display: "flex", gap: 4 }}>
                            <button
                              onClick={() => setEditStops({ posId: pos.id, sl: String(pos.stop_loss_price), tp: pos.take_profit_price ? String(pos.take_profit_price) : "", loading: false })}
                              style={{ padding: "2px 6px", fontFamily: "monospace", fontSize: 11, color: "var(--t-muted)", backgroundColor: "transparent", border: "1px solid var(--t-border)", borderRadius: 2, cursor: "pointer" }}
                              title="Edit stop loss / take profit"
                            >
                              EDIT
                            </button>
                            <button
                              onClick={() => handleClose(pos.id)}
                              disabled={closingId === pos.id}
                              style={{ padding: "2px 8px", fontFamily: "monospace", fontSize: 11, fontWeight: 700, color: colors.bear, backgroundColor: colors.bear + "18", border: `1px solid ${colors.bear}55`, borderRadius: 2, cursor: "pointer" }}
                            >
                              {closingId === pos.id ? "…" : "CLOSE"}
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>,
                  ];
                })}
              </tbody>
              <tfoot>
                <tr style={{ borderTop: "1px solid var(--t-border)", backgroundColor: "rgba(0,0,0,0.35)" }}>
                  <td colSpan={8} style={{ ...tdBase, color: "var(--t-muted)", fontSize: 8 }}>
                    {openPositions.length} position{openPositions.length !== 1 ? "s" : ""}
                  </td>
                  <td colSpan={3} style={{ ...tdBase, fontWeight: 700, color: unrealized >= 0 ? colors.bull : colors.bear }}>
                    {fmtUsd(unrealized)}
                  </td>
                </tr>
              </tfoot>
            </table>
          )
        )}

        {tab === "history" && (
          closedTrades.length === 0 ? (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%" }}>
              <div style={{ fontFamily: "monospace", fontSize: 13, color: "var(--t-muted)" }}>No closed trades yet</div>
            </div>
          ) : (
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  {["#", "Symbol", "Source", "Entry", "Close", "Reason", "P&L", "ROI", "Closed At"].map((h) => (
                    <th key={h} style={TH}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...closedTrades].reverse().map((t, i) => {
                  const pnlColor = t.pnl_usd > 0 ? colors.bull : t.pnl_usd < 0 ? colors.bear : "var(--t-muted)";
                  const rowBg = i % 2 === 0 ? "transparent" : "rgba(0,0,0,0.18)";
                  const td = { ...tdBase, backgroundColor: rowBg };
                  const closedDate = t.closed_at ? new Date(t.closed_at) : null;
                  const closedStr = closedDate
                    ? `${(closedDate.getMonth()+1).toString().padStart(2,"0")}/${closedDate.getDate().toString().padStart(2,"0")} ${closedDate.getHours().toString().padStart(2,"0")}:${closedDate.getMinutes().toString().padStart(2,"0")}`
                    : "—";
                  // We don't have allocated_usd on ClosedTrade, estimate ROI from pnl/close value
                  const approxRoi = t.close_price && t.close_price > 0 ? null : null;
                  return (
                    <tr key={t.id}>
                      <td style={{ ...td, color: "var(--t-muted)" }}>{i + 1}</td>
                      <td style={{ ...td, color: "var(--t-text)", fontWeight: 700 }}>{t.ticker}</td>
                      <td style={{ ...td, fontSize: 8 }}>
                        <span style={{ color: "var(--t-muted)", backgroundColor: "rgba(255,255,255,0.05)", padding: "1px 4px", borderRadius: 2 }}>—</span>
                      </td>
                      <td style={{ ...td, color: "var(--t-text)" }}>{fmtPrice(t.entry_price)}</td>
                      <td style={{ ...td, color: "var(--t-text)" }}>{t.close_price ? fmtPrice(t.close_price) : "—"}</td>
                      <td style={{ ...td, fontSize: 8 }}>
                        <span style={{
                          color: t.close_reason === "stop_loss" ? colors.bear : t.close_reason === "take_profit" ? colors.bull : "var(--t-muted)",
                          backgroundColor: t.close_reason === "stop_loss" ? colors.bear + "18" : t.close_reason === "take_profit" ? colors.bull + "18" : "transparent",
                          padding: "1px 5px",
                          borderRadius: 2,
                          textTransform: "uppercase",
                          letterSpacing: "0.05em",
                        }}>
                          {t.close_reason?.replace(/_/g, " ") ?? "—"}
                        </span>
                      </td>
                      <td style={{ ...td, color: pnlColor, fontWeight: 700 }}>{fmtUsd(t.pnl_usd)}</td>
                      <td style={{ ...td, color: pnlColor, fontSize: 9 }}>{approxRoi ?? "—"}</td>
                      <td style={{ ...td, color: "var(--t-muted)", fontSize: 9 }}>{closedStr}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr style={{ borderTop: "1px solid var(--t-border)", backgroundColor: "rgba(0,0,0,0.35)" }}>
                  <td colSpan={6} style={{ ...tdBase, color: "var(--t-muted)", fontSize: 8 }}>
                    {closedTrades.length} closed trade{closedTrades.length !== 1 ? "s" : ""}
                  </td>
                  <td colSpan={3} style={{ ...tdBase, fontWeight: 700, color: realized >= 0 ? colors.bull : colors.bear }}>
                    {fmtUsd(realized)} realized
                  </td>
                </tr>
              </tfoot>
            </table>
          )
        )}
      </div>
    </div>
  );
}

// ── Main export ───────────────────────────────────────────────────────────────

export function PaperTradingDesk({ portfolio, prices }: Props) {
  const { colors } = useTheme();
  const [selectedTicker, setSelectedTicker] = useState<string | null>(null);

  const handleOrderPlaced = useCallback(() => {
    // portfolio updates via WebSocket automatically
  }, []);

  const handleClose = useCallback(() => {
    // portfolio updates via WebSocket automatically
  }, []);

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", overflow: "hidden" }}>
      {/* Top status bar */}
      <div style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        padding: "4px 12px",
        borderBottom: "1px solid var(--t-border)",
        backgroundColor: "rgba(0,0,0,0.25)",
        flexShrink: 0,
        fontFamily: "monospace",
        fontSize: 11,
        letterSpacing: "0.08em",
        color: "var(--t-muted)",
      }}>
        <span style={{ color: colors.accent }}>◈ PAPER TRADING DESK</span>
        <span>·</span>
        <span>MARGIN: <span style={{ color: "var(--t-muted)" }}>N/A (SPOT)</span></span>
        <span>·</span>
        <span>LEVERAGE: <span style={{ color: colors.bull }}>1×</span></span>
        <span>·</span>
        <span>MAX RISK PER TRADE: <span style={{ color: colors.bear }}>configurable</span></span>
        <span style={{ marginLeft: "auto" }}>
          BALANCE: <span style={{ color: "var(--t-text)", fontWeight: 700 }}>
            {portfolio ? fmtBal(portfolio.virtual_balance) : "—"}
          </span>
        </span>
      </div>

      {/* Main panels */}
      <div style={{ display: "flex", flex: 1, overflow: "hidden", gap: 2, padding: 2 }}>
        <Watchlist
          prices={prices}
          selectedTicker={selectedTicker}
          onSelect={setSelectedTicker}
        />
        <OrderTicket
          prices={prices}
          portfolio={portfolio}
          selectedTicker={selectedTicker}
          onOrderPlaced={handleOrderPlaced}
        />
        <PositionsPanel
          portfolio={portfolio}
          onClose={handleClose}
        />
      </div>
    </div>
  );
}
