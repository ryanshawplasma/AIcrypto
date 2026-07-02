import { useState } from "react";
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer } from "recharts";
import { useTheme } from "../lib/theme";
import type { Portfolio, OpenPosition, ClosedTrade } from "../lib/types";

type Tab = "trade" | "history" | "log";

interface Props {
  portfolio: Portfolio | null;
  pnlHistory: { time: string; pnl: number }[];
}

function fmtUsd(v: number, sign = true) {
  const s = sign && v >= 0 ? "+" : "";
  return `${s}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtBal(v: number) {
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtPrice(v: number) {
  if (v >= 10_000) return v.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (v >= 1000)   return v.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (v >= 1)      return v.toFixed(4);
  return v.toFixed(6);
}

function fmtVol(qty: number) {
  if (qty >= 1)      return qty.toFixed(3);
  if (qty >= 0.001)  return qty.toFixed(4);
  return qty.toFixed(6);
}

function fmtTime(iso: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  return `${(d.getMonth() + 1).toString().padStart(2, "0")}/${d.getDate().toString().padStart(2, "0")} ${d.getHours().toString().padStart(2, "0")}:${d.getMinutes().toString().padStart(2, "0")}`;
}

const TH_STYLE: React.CSSProperties = {
  textAlign: "left",
  padding: "4px 8px",
  fontSize: "11px",
  fontFamily: "monospace",
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  whiteSpace: "nowrap",
  userSelect: "none",
  color: "var(--t-muted)",
  borderBottom: "1px solid var(--t-border)",
  backgroundColor: "rgba(0,0,0,0.3)",
  position: "sticky",
  top: 0,
  zIndex: 1,
};

function TradeTab({ positions, colors }: { positions: OpenPosition[]; colors: ReturnType<typeof useTheme>["colors"] }) {
  if (positions.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-2">
        <div className="font-mono text-[12px] tracking-widest" style={{ color: "var(--t-muted)" }}>
          NO OPEN POSITIONS
        </div>
        <div className="font-mono text-[11px]" style={{ color: "var(--t-muted)", opacity: 0.6 }}>
          AI signals will auto-execute here
        </div>
      </div>
    );
  }

  const totalPnl = positions.reduce((s, p) => s + p.unrealized_pnl, 0);
  const totalAlloc = positions.reduce((s, p) => s + p.allocated_usd, 0);

  return (
    <div className="flex-1 overflow-auto">
      <table style={{ width: "100%", minWidth: 540, borderCollapse: "collapse" }}>
        <thead>
          <tr>
            {["#", "Symbol", "Type", "Volume", "Open Price", "S/L", "Curr. Price", "P&L"].map((h) => (
              <th key={h} style={TH_STYLE}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {positions.map((pos, i) => {
            const pnlPos = pos.unrealized_pnl > 0;
            const pnlNeg = pos.unrealized_pnl < 0;
            const pnlColor = pnlPos ? colors.bull : pnlNeg ? colors.bear : "var(--t-muted)";
            const rowBg = i % 2 === 0 ? "transparent" : "rgba(0,0,0,0.15)";
            const td: React.CSSProperties = {
              padding: "5px 8px",
              fontFamily: "monospace",
              fontSize: "12px",
              whiteSpace: "nowrap",
              borderBottom: "1px solid rgba(255,255,255,0.04)",
              backgroundColor: rowBg,
            };
            return (
              <tr key={pos.id}>
                <td style={{ ...td, color: "var(--t-muted)" }}>{i + 1}</td>
                <td style={{ ...td, color: "var(--t-text)", fontWeight: 700 }}>{pos.ticker}</td>
                <td style={{ ...td, color: colors.bull, fontWeight: 600 }}>BUY</td>
                <td style={{ ...td, color: "var(--t-text)" }}>{fmtVol(pos.quantity)}</td>
                <td style={{ ...td, color: "var(--t-text)" }}>{fmtPrice(pos.entry_price)}</td>
                <td style={{ ...td, color: colors.bear }}>{fmtPrice(pos.stop_loss_price)}</td>
                <td style={{ ...td, color: colors.accent }}>{fmtPrice(pos.current_price)}</td>
                <td style={{ ...td, color: pnlColor, fontWeight: 700 }}>
                  {fmtUsd(pos.unrealized_pnl)}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr style={{ borderTop: "1px solid var(--t-border)", backgroundColor: "rgba(0,0,0,0.3)" }}>
            <td colSpan={3} style={{ padding: "4px 8px", fontFamily: "monospace", fontSize: "11px", color: "var(--t-muted)" }}>
              {positions.length} position{positions.length !== 1 ? "s" : ""} · allocated {fmtBal(totalAlloc)}
            </td>
            <td colSpan={4} />
            <td style={{
              padding: "4px 8px", fontFamily: "monospace", fontSize: "12px",
              fontWeight: 700, whiteSpace: "nowrap",
              color: totalPnl >= 0 ? colors.bull : colors.bear,
            }}>
              {fmtUsd(totalPnl)}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function HistoryTab({ trades, colors }: { trades: ClosedTrade[]; colors: ReturnType<typeof useTheme>["colors"] }) {
  if (trades.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <div className="font-mono text-[12px] tracking-widest" style={{ color: "var(--t-muted)" }}>NO TRADE HISTORY</div>
      </div>
    );
  }

  const sorted = [...trades].reverse();
  const totalPnl = trades.reduce((s, t) => s + t.pnl_usd, 0);

  return (
    <div className="flex-1 overflow-auto">
      <table style={{ width: "100%", minWidth: 500, borderCollapse: "collapse" }}>
        <thead>
          <tr>
            {["#", "Symbol", "Type", "Open Price", "Close Price", "Reason", "P&L"].map((h) => (
              <th key={h} style={TH_STYLE}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((t, i) => {
            const pnlColor = t.pnl_usd > 0 ? colors.bull : t.pnl_usd < 0 ? colors.bear : "var(--t-muted)";
            const isStop = t.close_reason === "stop_loss";
            const rowBg = i % 2 === 0 ? "transparent" : "rgba(0,0,0,0.15)";
            const td: React.CSSProperties = {
              padding: "5px 8px",
              fontFamily: "monospace",
              fontSize: "12px",
              whiteSpace: "nowrap",
              borderBottom: "1px solid rgba(255,255,255,0.04)",
              backgroundColor: rowBg,
            };
            return (
              <tr key={t.id}>
                <td style={{ ...td, color: "var(--t-muted)" }}>{i + 1}</td>
                <td style={{ ...td, color: "var(--t-text)", fontWeight: 700 }}>{t.ticker}</td>
                <td style={{ ...td, color: colors.bull, fontWeight: 600 }}>BUY</td>
                <td style={{ ...td, color: "var(--t-text)" }}>{fmtPrice(t.entry_price)}</td>
                <td style={{ ...td, color: "var(--t-text)" }}>{t.close_price ? fmtPrice(t.close_price) : "—"}</td>
                <td style={{ ...td, color: isStop ? colors.bear : "var(--t-muted)", fontSize: "11px", letterSpacing: "0.05em", textTransform: "uppercase" }}>
                  {t.close_reason?.replace(/_/g, " ") ?? "—"}
                </td>
                <td style={{ ...td, color: pnlColor, fontWeight: 700 }}>
                  {fmtUsd(t.pnl_usd)}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr style={{ borderTop: "1px solid var(--t-border)", backgroundColor: "rgba(0,0,0,0.3)" }}>
            <td colSpan={6} style={{ padding: "4px 8px", fontFamily: "monospace", fontSize: "11px", color: "var(--t-muted)" }}>
              {trades.length} closed trade{trades.length !== 1 ? "s" : ""}
            </td>
            <td style={{
              padding: "4px 8px", fontFamily: "monospace", fontSize: "12px",
              fontWeight: 700,
              color: totalPnl >= 0 ? colors.bull : colors.bear,
            }}>
              {fmtUsd(totalPnl)}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function LogTab({
  trades,
  pnlHistory,
  colors,
}: {
  trades: ClosedTrade[];
  pnlHistory: { time: string; pnl: number }[];
  colors: ReturnType<typeof useTheme>["colors"];
}) {
  const events = [...trades].reverse().map((t) => ({
    time: fmtTime(t.closed_at),
    level: t.pnl_usd >= 0 ? "OK" : "WARN",
    msg: `${t.close_reason?.toUpperCase().replace(/_/g, " ") ?? "CLOSED"}: ${t.ticker} @ ${t.close_price ? fmtPrice(t.close_price) : "—"} → ${fmtUsd(t.pnl_usd)}`,
    pnl: t.pnl_usd,
  }));

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      {pnlHistory.length > 1 && (
        <div style={{ height: 88, flexShrink: 0, borderBottom: "1px solid var(--t-border)", padding: "4px 0 0 0" }}>
          <div className="font-mono text-[11px] tracking-widest px-2 pb-1" style={{ color: "var(--t-muted)" }}>EQUITY CURVE</div>
          <ResponsiveContainer width="100%" height={64}>
            <AreaChart data={pnlHistory} margin={{ top: 2, right: 4, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id="eqGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={colors.accent} stopOpacity={0.3} />
                  <stop offset="95%" stopColor={colors.accent} stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis dataKey="time" hide />
              <YAxis hide domain={["auto", "auto"]} />
              <Tooltip
                contentStyle={{
                  backgroundColor: "var(--t-panel)",
                  border: "1px solid var(--t-border)",
                  borderRadius: 4,
                  fontSize: 11,
                  fontFamily: "monospace",
                  padding: "3px 8px",
                }}
                formatter={(v: number) => [fmtUsd(v), "Net P&L"]}
                labelStyle={{ display: "none" }}
              />
              <Area
                type="monotone"
                dataKey="pnl"
                stroke={colors.accent}
                strokeWidth={1.5}
                fill="url(#eqGrad)"
                dot={false}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}

      <div className="flex-1 overflow-auto">
        {events.length === 0 ? (
          <div className="flex items-center justify-center h-full">
            <div className="font-mono text-[12px] tracking-widest" style={{ color: "var(--t-muted)" }}>JOURNAL EMPTY</div>
          </div>
        ) : (
          events.map((ev, i) => (
            <div
              key={i}
              style={{
                display: "flex",
                gap: 8,
                padding: "4px 8px",
                borderBottom: "1px solid rgba(255,255,255,0.04)",
                fontFamily: "monospace",
                fontSize: 11,
              }}
            >
              <span style={{ color: "var(--t-muted)", flexShrink: 0, minWidth: 75 }}>{ev.time}</span>
              <span style={{ color: ev.pnl >= 0 ? colors.bull : colors.bear, flexShrink: 0, minWidth: 32 }}>{ev.level}</span>
              <span style={{ color: "var(--t-text)" }}>{ev.msg}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function PortfolioPanel({ portfolio, pnlHistory }: Props) {
  const { colors } = useTheme();
  const [tab, setTab] = useState<Tab>("trade");

  if (!portfolio) {
    return (
      <div
        className="flex items-center justify-center h-full font-mono text-[13px] tracking-widest"
        style={{ backgroundColor: "var(--t-panel)", border: "1px solid var(--t-border)", color: "var(--t-muted)" }}
      >
        CONNECTING TO BROKER…
      </div>
    );
  }

  const equity = portfolio.virtual_balance + portfolio.unrealized_pnl;
  const pnlColor = portfolio.net_pnl > 0 ? colors.bull : portfolio.net_pnl < 0 ? colors.bear : "var(--t-muted)";

  const TABS: { id: Tab; label: string }[] = [
    { id: "trade",   label: `TRADE (${portfolio.open_positions.length})` },
    { id: "history", label: `HISTORY (${portfolio.closed_trades.length})` },
    { id: "log",     label: "JOURNAL" },
  ];

  return (
    <div
      className="flex flex-col h-full"
      style={{ backgroundColor: "var(--t-panel)", border: "1px solid var(--t-border)", borderRadius: 6 }}
    >
      {/* Title bar */}
      <div
        className="flex items-center justify-between px-3"
        style={{
          height: 30,
          flexShrink: 0,
          borderBottom: "1px solid var(--t-border)",
          backgroundColor: "rgba(0,0,0,0.25)",
        }}
      >
        <div className="flex items-center gap-2">
          <span
            className="font-mono tracking-widest"
            style={{ fontSize: 11, color: colors.accent, letterSpacing: "0.08em" }}
          >
            ◉ PAPER TRADING TERMINAL
          </span>
          <span
            className="font-mono px-1.5 rounded"
            style={{
              fontSize: 10,
              color: "var(--t-bg)",
              backgroundColor: colors.accent + "cc",
              letterSpacing: "0.05em",
            }}
          >
            SIMULATED
          </span>
        </div>
        <div
          className="font-mono"
          style={{ fontSize: 10, color: "var(--t-muted)" }}
        >
          AI SIGNALS AUTO-EXECUTE
        </div>
      </div>

      {/* Account summary strip */}
      <div
        className="flex items-stretch"
        style={{
          height: 38,
          flexShrink: 0,
          borderBottom: "1px solid var(--t-border)",
          backgroundColor: "rgba(0,0,0,0.15)",
        }}
      >
        {[
          { label: "BALANCE", value: fmtBal(portfolio.virtual_balance), color: "var(--t-text)" },
          { label: "EQUITY",  value: fmtBal(equity),                     color: colors.accent },
          { label: "NET P&L", value: fmtUsd(portfolio.net_pnl),          color: pnlColor },
        ].map((item, i) => (
          <div
            key={item.label}
            className="flex flex-col justify-center px-3 flex-1"
            style={{ borderRight: i < 2 ? "1px solid var(--t-border)" : "none" }}
          >
            <div className="font-mono" style={{ fontSize: 10, color: "var(--t-muted)", letterSpacing: "0.07em" }}>
              {item.label}
            </div>
            <div
              className="font-mono font-bold tabular-nums"
              style={{ fontSize: 12, color: item.color, lineHeight: 1.2 }}
            >
              {item.value}
            </div>
          </div>
        ))}
      </div>

      {/* Tab strip */}
      <div
        className="flex items-end"
        style={{
          flexShrink: 0,
          borderBottom: "1px solid var(--t-border)",
          backgroundColor: "rgba(0,0,0,0.12)",
          paddingLeft: 4,
        }}
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className="font-mono tracking-widest transition-colors"
            style={{
              fontSize: 11,
              padding: "5px 12px 4px",
              letterSpacing: "0.06em",
              borderBottom: tab === t.id ? `2px solid ${colors.accent}` : "2px solid transparent",
              color: tab === t.id ? colors.accent : "var(--t-muted)",
              backgroundColor: "transparent",
              cursor: "pointer",
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab content */}
      {tab === "trade"   && <TradeTab   positions={portfolio.open_positions} colors={colors} />}
      {tab === "history" && <HistoryTab trades={portfolio.closed_trades}     colors={colors} />}
      {tab === "log"     && <LogTab     trades={portfolio.closed_trades} pnlHistory={pnlHistory} colors={colors} />}

      {/* Status footer */}
      <div
        className="flex items-center justify-between px-3"
        style={{
          height: 22,
          flexShrink: 0,
          borderTop: "1px solid var(--t-border)",
          backgroundColor: "rgba(0,0,0,0.25)",
        }}
      >
        <div className="flex items-center gap-3">
          <span className="font-mono" style={{ fontSize: 10, color: "var(--t-muted)" }}>
            UNRLZD: <span style={{ color: portfolio.unrealized_pnl >= 0 ? colors.bull : colors.bear }}>
              {fmtUsd(portfolio.unrealized_pnl)}
            </span>
          </span>
          <span className="font-mono" style={{ fontSize: 10, color: "var(--t-muted)" }}>
            RLZD: <span style={{ color: portfolio.realized_pnl >= 0 ? colors.bull : colors.bear }}>
              {fmtUsd(portfolio.realized_pnl)}
            </span>
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <div
            className="rounded-full"
            style={{ width: 6, height: 6, backgroundColor: colors.bull, boxShadow: `0 0 4px ${colors.bull}` }}
          />
          <span className="font-mono" style={{ fontSize: 10, color: "var(--t-muted)" }}>LIVE</span>
        </div>
      </div>
    </div>
  );
}
