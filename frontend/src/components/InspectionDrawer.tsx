import { useState, useRef, useEffect } from "react";
import {
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { useTheme } from "../lib/theme";
import type { BubbleNode } from "./BubbleCanvas";
import type { Influencer, HypeStats, OptionsContract, MaxPain } from "../lib/types";

interface Props {
  node: BubbleNode | null;
  influencers: Influencer[];
  hypeStats: HypeStats[];
  onClose: () => void;
}

// ─── Speedometer ─────────────────────────────────────────────────────────────

function Speedometer({ value, max = 6 }: { value: number; max?: number }) {
  const { colors } = useTheme();
  const CX = 80, CY = 75, R = 60;
  const START = 210;
  const SWEEP = 300;

  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const px = (deg: number) => CX + R * Math.cos(toRad(deg));
  const py = (deg: number) => CY + R * Math.sin(toRad(deg));

  const bgEnd = START + SWEEP;
  const bgPath = `M ${px(START)} ${py(START)} A ${R} ${R} 0 1 1 ${px(bgEnd)} ${py(bgEnd)}`;

  const clampedPct = Math.min(Math.max(value / max, 0), 1);
  const valueEndDeg = START + clampedPct * SWEEP;
  const largeArc = clampedPct * SWEEP > 180 ? 1 : 0;
  const valuePath =
    clampedPct > 0
      ? `M ${px(START)} ${py(START)} A ${R} ${R} 0 ${largeArc} 1 ${px(valueEndDeg)} ${py(valueEndDeg)}`
      : null;

  const needleDeg = START + clampedPct * SWEEP;
  const needleLen = R - 10;
  const nx = CX + needleLen * Math.cos(toRad(needleDeg));
  const ny = CY + needleLen * Math.sin(toRad(needleDeg));

  const arcColor =
    clampedPct < 0.33 ? colors.bull :
    clampedPct < 0.66 ? colors.accent2 : colors.accent3;

  return (
    <svg viewBox="0 0 160 110" className="w-full max-w-[180px] mx-auto">
      {[0, 0.25, 0.5, 0.75, 1].map((t) => {
        const deg = START + t * SWEEP;
        const ir = R - 8, or = R + 2;
        return (
          <line
            key={t}
            x1={CX + ir * Math.cos(toRad(deg))}
            y1={CY + ir * Math.sin(toRad(deg))}
            x2={CX + or * Math.cos(toRad(deg))}
            y2={CY + or * Math.sin(toRad(deg))}
            stroke="var(--t-border)"
            strokeWidth="1.5"
          />
        );
      })}
      <path d={bgPath} fill="none" stroke="var(--t-border)" strokeWidth="6" strokeLinecap="round" />
      {valuePath && (
        <path d={valuePath} fill="none" stroke={arcColor} strokeWidth="6" strokeLinecap="round"
          style={{ filter: `drop-shadow(0 0 3px ${arcColor})` }} />
      )}
      <line x1={CX} y1={CY} x2={nx} y2={ny} stroke={arcColor} strokeWidth="2" strokeLinecap="round" />
      <circle cx={CX} cy={CY} r="4" fill={arcColor} style={{ filter: `drop-shadow(0 0 3px ${arcColor})` }} />
      <text x={CX} y={CY - 14} textAnchor="middle" fill="white" fontSize="15" fontFamily="monospace" fontWeight="bold">
        {value.toFixed(2)}
      </text>
      <text x={CX} y={CY + 2} textAnchor="middle" fontSize="9" fill="var(--t-muted)" fontFamily="monospace">
        MENTIONS/MIN
      </text>
      <text x={px(START) - 4} y={py(START) + 12} textAnchor="middle" fontSize="9" fill="var(--t-muted)">0</text>
      <text x={px(START + SWEEP) + 4} y={py(START + SWEEP) + 12} textAnchor="middle" fontSize="9" fill="var(--t-muted)">{max}</text>
    </svg>
  );
}

// ─── Whale Holder Chart ───────────────────────────────────────────────────────

function WhaleLedger({ node }: { node: BubbleNode }) {
  const { colors } = useTheme();
  const holders = node.whale_data?.holders ?? [];

  const statusColor =
    node.whale_status === "accumulating" ? colors.bull :
    node.whale_status === "distributing" ? colors.bear : colors.neutral;

  const statusLabel =
    node.whale_status === "accumulating" ? "◉ WHALE ACCUMULATION (BULLISH)" :
    node.whale_status === "distributing" ? "◉ WHALE DISTRIBUTION (BEARISH RISK)" :
    "◎ NEUTRAL WHALE ACTIVITY";

  return (
    <div className="space-y-2">
      <div
        className="font-mono text-[12px] tracking-widest px-2 py-1.5 rounded border"
        style={{ color: statusColor, borderColor: statusColor + "60", backgroundColor: statusColor + "15" }}
      >
        {statusLabel}
      </div>

      <div className="grid grid-cols-3 gap-2">
        {[
          { label: "TOP-10 HOLD", value: `${node.concentration_index.toFixed(1)}%` },
          { label: "CONC. INDEX", value: node.concentration_index.toFixed(0) },
          { label: "NET FLOW 24H", value: `${node.whale_data?.net_flow_24h_pct?.toFixed(1) ?? "0"}%` },
        ].map((s) => (
          <div key={s.label} className="rounded p-2 text-center" style={{ backgroundColor: "var(--t-bg)" }}>
            <div className="font-mono text-[10px] tracking-widest" style={{ color: "var(--t-muted)" }}>{s.label}</div>
            <div className="font-mono text-[13px] font-bold mt-0.5" style={{ color: "var(--t-green)" }}>{s.value}</div>
          </div>
        ))}
      </div>

      <div className="font-mono text-[11px] tracking-widest mb-1" style={{ color: "var(--t-muted)" }}>
        TOP 10 HOLDER ALLOCATION
      </div>
      <div style={{ height: 180 }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            layout="vertical"
            data={holders}
            margin={{ top: 0, right: 6, left: 0, bottom: 0 }}
          >
            <XAxis
              type="number"
              domain={[0, Math.ceil((holders[0]?.pct ?? 30) * 1.2)]}
              tick={{ fill: "var(--t-muted)", fontSize: 10, fontFamily: "monospace" }}
              tickLine={false}
              axisLine={{ stroke: "var(--t-border)" }}
            />
            <YAxis
              type="category"
              dataKey="rank"
              width={16}
              tick={{ fill: "var(--t-muted)", fontSize: 10 }}
              tickLine={false}
              axisLine={false}
            />
            <Tooltip
              contentStyle={{
                background: "var(--t-panel)",
                border: "1px solid var(--t-border)",
                borderRadius: 4,
                fontSize: 11,
                fontFamily: "monospace",
                color: "var(--t-text)",
              }}
              formatter={(val: number, _name: string, entry: any) => [
                `${val.toFixed(2)}% — ${entry.payload.label}`,
                "Holder",
              ]}
            />
            <Bar dataKey="pct" radius={[0, 3, 3, 0]} maxBarSize={12}>
              {holders.map((h, i) => (
                <Cell
                  key={i}
                  fill={h.change_24h_pct >= 0 ? colors.bull : colors.bear}
                  fillOpacity={0.8}
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      <div className="space-y-1">
        {holders.slice(0, 5).map((h) => (
          <div key={h.rank} className="flex items-center justify-between text-[12px] font-mono px-1">
            <div className="flex items-center gap-1.5">
              <span className="w-4 text-right" style={{ color: "var(--t-muted)" }}>#{h.rank}</span>
              <span style={{ color: "var(--t-text)" }} className="max-w-[80px] truncate">{h.label}</span>
            </div>
            <div className="flex items-center gap-2">
              <span style={{ color: "var(--t-green)" }}>{h.pct.toFixed(1)}%</span>
              <span style={{ color: h.change_24h_pct >= 0 ? colors.bull : colors.bear }}>
                {h.change_24h_pct >= 0 ? "▲" : "▼"}{Math.abs(h.change_24h_pct).toFixed(1)}%
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Influencer Section ───────────────────────────────────────────────────────

function InfluencerSection({ ticker, influencers }: { ticker: string; influencers: Influencer[] }) {
  const { colors } = useTheme();
  const relevant = influencers
    .filter((inf) => inf.last_ticker?.toUpperCase() === ticker.toUpperCase())
    .slice(0, 5);
  const display = relevant.length > 0 ? relevant : influencers.slice(0, 5);

  if (display.length === 0) {
    return (
      <div className="font-mono text-[12px] text-center py-4" style={{ color: "var(--t-muted)" }}>
        No influencer data yet
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      {display.map((inf) => {
        const accPct = Math.round(inf.accuracy_score * 100);
        const barW = accPct;
        return (
          <div key={inf.handle} className="rounded p-2.5" style={{ backgroundColor: "var(--t-bg)" }}>
            <div className="flex items-center justify-between mb-1.5">
              <span className="font-mono text-[13px] font-bold" style={{ color: "var(--t-green)" }}>
                @{inf.handle}
              </span>
              <span className="font-mono text-[12px]" style={{ color: "var(--t-muted)" }}>
                {inf.correct_calls}/{inf.total_calls}
              </span>
            </div>
            <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: "var(--t-border)" }}>
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${barW}%`,
                  backgroundColor: accPct >= 70 ? colors.bull : accPct >= 40 ? colors.accent2 : colors.bear,
                }}
              />
            </div>
            <div className="flex justify-between mt-1">
              <span className="font-mono text-[11px]" style={{ color: "var(--t-muted)" }}>ACCURACY</span>
              <span className="font-mono text-[12px]" style={{ color: accPct >= 70 ? colors.bull : colors.accent2 }}>
                {accPct}%
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ─── Strategist Chat Panel ────────────────────────────────────────────────────

interface ChatMessage {
  role: "user" | "ai";
  text: string;
}

const STARTER_QUESTIONS = [
  "Is it safe to buy this breakout right now?",
  "Summarize the whale activity over the last 4 hours",
  "What does the regime + confidence tell me here?",
  "Give me an entry, stop-loss and target for this asset",
];

function ChatPanel({ ticker }: { ticker: string }) {
  const { colors } = useTheme();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput]       = useState("");
  const [loading, setLoading]   = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    setMessages([]);
    setInput("");
  }, [ticker]);

  async function sendMessage(text: string) {
    const question = text.trim();
    if (!question || loading) return;
    setMessages((prev) => [...prev, { role: "user", text: question }]);
    setInput("");
    setLoading(true);
    try {
      const r = await fetch("/api/chat/asset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticker, message: question }),
      });
      if (!r.ok) throw new Error((await r.json()).detail ?? "Request failed");
      const data = await r.json();
      setMessages((prev) => [...prev, { role: "ai", text: data.response }]);
    } catch (e: any) {
      setMessages((prev) => [...prev, { role: "ai", text: `Error: ${e.message}` }]);
    } finally {
      setLoading(false);
    }
  }

  const inp: React.CSSProperties = {
    flex: 1, backgroundColor: "rgba(0,0,0,0.4)",
    border: "1px solid var(--t-border)", borderRadius: 4,
    padding: "7px 10px", fontFamily: "monospace", fontSize: 12,
    color: "var(--t-text)", outline: "none",
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {messages.length === 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {STARTER_QUESTIONS.map((q) => (
            <button
              key={q}
              onClick={() => sendMessage(q)}
              disabled={loading}
              style={{
                textAlign: "left", fontFamily: "monospace", fontSize: 12,
                padding: "7px 12px", borderRadius: 4,
                backgroundColor: colors.accent + "14",
                border: `1px solid ${colors.accent}35`,
                color: colors.accent, cursor: "pointer",
              }}
            >
              ◈ {q}
            </button>
          ))}
        </div>
      )}

      {messages.length > 0 && (
        <div style={{
          maxHeight: 280, overflowY: "auto",
          display: "flex", flexDirection: "column", gap: 8,
        }}>
          {messages.map((m, i) => (
            <div
              key={i}
              style={{
                padding: "9px 12px", borderRadius: 5,
                backgroundColor: m.role === "user"
                  ? colors.accent + "1A"
                  : "rgba(0,0,0,0.3)",
                border: `1px solid ${m.role === "user" ? colors.accent + "40" : "var(--t-border)"}`,
                alignSelf: m.role === "user" ? "flex-end" : "flex-start",
                maxWidth: "95%",
              }}
            >
              <div style={{
                fontFamily: "monospace", fontSize: 10, letterSpacing: "0.06em",
                color: m.role === "user" ? colors.accent : colors.bull,
                marginBottom: 5,
              }}>
                {m.role === "user" ? "YOU" : `◈ AI STRATEGIST · ${ticker}`}
              </div>
              <div style={{
                fontFamily: "monospace", fontSize: 12, color: "var(--t-text)",
                lineHeight: 1.6, whiteSpace: "pre-wrap",
              }}>
                {m.text}
              </div>
            </div>
          ))}
          {loading && (
            <div style={{
              padding: "9px 12px", borderRadius: 5,
              backgroundColor: "rgba(0,0,0,0.3)", border: "1px solid var(--t-border)",
              fontFamily: "monospace", fontSize: 12, color: "var(--t-muted)",
            }}>
              <span style={{ animation: "pulse 1s infinite" }}>◈ Analysing market data…</span>
            </div>
          )}
          <div ref={bottomRef} />
        </div>
      )}

      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && sendMessage(input)}
          placeholder={`Ask about ${ticker}…`}
          disabled={loading}
          style={inp}
        />
        <button
          onClick={() => sendMessage(input)}
          disabled={loading || !input.trim()}
          style={{
            padding: "7px 12px", fontFamily: "monospace", fontSize: 12, fontWeight: 700,
            color: "var(--t-bg)", backgroundColor: (!loading && input.trim()) ? colors.accent : "var(--t-border)",
            border: "none", borderRadius: 4, cursor: (!loading && input.trim()) ? "pointer" : "not-allowed",
            flexShrink: 0,
          }}
        >
          {loading ? "…" : "SEND"}
        </button>
      </div>
      {messages.length > 0 && (
        <button
          onClick={() => setMessages([])}
          style={{
            alignSelf: "flex-start", fontFamily: "monospace", fontSize: 11,
            color: "var(--t-muted)", backgroundColor: "transparent",
            border: "none", cursor: "pointer", padding: 0,
          }}
        >
          ↺ Clear chat
        </button>
      )}
    </div>
  );
}

// ─── Derivatives / Options Chain Panel ───────────────────────────────────────

const OPTIONS_CURRENCY: Record<string, string> = {
  BTC: "BTC", WBTC: "BTC", CBBTC: "BTC",
  ETH: "ETH", WETH: "ETH", STETH: "ETH",
};

const _thS: React.CSSProperties = {
  padding: "4px 6px", fontFamily: "monospace", fontSize: 10,
  letterSpacing: "0.05em", fontWeight: 600,
  borderBottom: "1px solid var(--t-border)",
  whiteSpace: "nowrap",
};
const _tdS: React.CSSProperties = {
  padding: "4px 6px", fontFamily: "monospace", fontSize: 11,
  whiteSpace: "nowrap",
};

function fmtOI(v: number): string {
  return v >= 1000 ? `${(v / 1000).toFixed(1)}K` : v.toFixed(1);
}
function fmtPx(v: number): string {
  return v < 10 ? `$${v.toFixed(2)}` : `$${v.toFixed(0)}`;
}

function DerivativesPanel({ ticker }: { ticker: string }) {
  const { colors } = useTheme();
  const currency   = OPTIONS_CURRENCY[ticker.toUpperCase()] ?? null;

  const [contracts, setContracts] = useState<OptionsContract[]>([]);
  const [maxPain,   setMaxPain]   = useState<MaxPain | null>(null);
  const [expiry,    setExpiry]    = useState("");
  const [loading,   setLoading]   = useState(false);

  useEffect(() => {
    if (!currency) return;
    setLoading(true);
    Promise.all([
      fetch(`/api/derivatives/${currency}`).then((r) => r.ok ? r.json() : []),
      fetch(`/api/derivatives/${currency}/max-pain`).then((r) => r.ok ? r.json() : null),
    ])
      .then(([chain, mp]) => {
        const arr = Array.isArray(chain) ? (chain as OptionsContract[]) : [];
        setContracts(arr);
        setMaxPain(mp as MaxPain | null);
        const expiries = [...new Set(arr.map((c) => c.expiry))].sort();
        setExpiry(expiries[0] ?? "");
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [currency]);

  const ARB_BLUE = "#58a6ff";
  const PURPLE   = "#a371f7";

  if (!currency) {
    return (
      <div style={{ textAlign: "center", padding: "28px 0", fontFamily: "monospace", fontSize: 13, color: "var(--t-muted)" }}>
        No options data for {ticker}.<br />
        <span style={{ fontSize: 12 }}>Derivatives supported: BTC · ETH</span>
      </div>
    );
  }

  if (loading) {
    return (
      <div style={{ textAlign: "center", padding: "28px 0", fontFamily: "monospace", fontSize: 12, color: "var(--t-muted)" }}>
        Fetching {currency} options chain from Deribit…
      </div>
    );
  }

  if (!contracts.length) {
    return (
      <div style={{ textAlign: "center", padding: "28px 0", fontFamily: "monospace", fontSize: 12, color: "var(--t-muted)" }}>
        No options data yet — derivatives worker loads ~30 s after startup.
      </div>
    );
  }

  const filtered  = contracts.filter((c) => c.expiry === expiry);
  const strikes   = [...new Set(filtered.map((c) => c.strike))].sort((a, b) => a - b);
  const callMap   = new Map(filtered.filter((c) => c.type === "call").map((c) => [c.strike, c]));
  const putMap    = new Map(filtered.filter((c) => c.type === "put").map((c) => [c.strike, c]));
  const maxCallOI = Math.max(...filtered.filter((c) => c.type === "call").map((c) => c.open_interest), 1);
  const maxPutOI  = Math.max(...filtered.filter((c) => c.type === "put").map((c) => c.open_interest), 1);
  const underlying = filtered.find((c) => c.underlying_price)?.underlying_price ?? null;
  const expiries  = [...new Set(contracts.map((c) => c.expiry))].sort().slice(0, 6);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>

      {/* Max Pain Banner */}
      {maxPain?.max_pain_price != null && (
        <div style={{
          padding: "10px 14px", borderRadius: 5,
          backgroundColor: ARB_BLUE + "18",
          border: `1px solid ${ARB_BLUE}44`,
          display: "flex", alignItems: "center", justifyContent: "space-between",
        }}>
          <div>
            <div style={{ fontFamily: "monospace", fontSize: 10, color: "var(--t-muted)", letterSpacing: "0.07em" }}>
              ◆ MAX PAIN · {maxPain.expiry}
            </div>
            <div style={{ fontFamily: "monospace", fontSize: 18, fontWeight: 800, color: ARB_BLUE }}>
              ${maxPain.max_pain_price.toLocaleString()}
            </div>
          </div>
          {underlying != null && (
            <div style={{ textAlign: "right" }}>
              <div style={{ fontFamily: "monospace", fontSize: 10, color: "var(--t-muted)" }}>SPOT</div>
              <div style={{ fontFamily: "monospace", fontSize: 13, fontWeight: 700, color: "var(--t-text)" }}>
                ${underlying.toLocaleString("en-US", { maximumFractionDigits: 0 })}
              </div>
              <div style={{
                fontFamily: "monospace", fontSize: 11,
                color: underlying > maxPain.max_pain_price ? colors.bull : colors.bear,
              }}>
                {underlying > maxPain.max_pain_price ? "▲" : "▼"}
                {Math.abs((underlying - maxPain.max_pain_price) / maxPain.max_pain_price * 100).toFixed(1)}% from MP
              </div>
            </div>
          )}
        </div>
      )}

      {/* Expiry Selector */}
      <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
        {expiries.map((exp) => (
          <button
            key={exp}
            onClick={() => setExpiry(exp)}
            style={{
              padding: "3px 9px", fontFamily: "monospace", fontSize: 11, borderRadius: 3,
              cursor: "pointer", transition: "all 0.12s",
              color:           expiry === exp ? "var(--t-bg)" : "var(--t-muted)",
              backgroundColor: expiry === exp ? ARB_BLUE : "transparent",
              border:          `1px solid ${expiry === exp ? ARB_BLUE : "var(--t-border)"}`,
            }}
          >
            {exp}
          </button>
        ))}
      </div>

      {/* Column legend */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 50px 1fr", gap: 2, fontFamily: "monospace", fontSize: 10, letterSpacing: "0.05em" }}>
        <div style={{ textAlign: "center", color: colors.bull }}>CALLS</div>
        <div style={{ textAlign: "center", color: "var(--t-muted)" }}>STRIKE</div>
        <div style={{ textAlign: "center", color: colors.bear }}>PUTS</div>
      </div>

      {/* Options Matrix */}
      <div style={{ overflowY: "auto", maxHeight: 340, border: "1px solid var(--t-border)", borderRadius: 4 }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr style={{ backgroundColor: "rgba(0,0,0,0.4)", position: "sticky", top: 0, zIndex: 1 }}>
              <th style={{ ..._thS, textAlign: "right", color: "var(--t-muted)" }}>OI</th>
              <th style={{ ..._thS, textAlign: "right", color: "var(--t-muted)" }}>IV</th>
              <th style={{ ..._thS, textAlign: "right", color: colors.bull }}>BID</th>
              <th style={{ ..._thS, textAlign: "center", color: ARB_BLUE, padding: "4px 3px" }}>K</th>
              <th style={{ ..._thS, color: colors.bear }}>BID</th>
              <th style={{ ..._thS, color: "var(--t-muted)" }}>IV</th>
              <th style={{ ..._thS, color: "var(--t-muted)" }}>OI</th>
            </tr>
          </thead>
          <tbody>
            {strikes.map((strike) => {
              const call       = callMap.get(strike);
              const put        = putMap.get(strike);
              const callOIPct  = call ? call.open_interest / maxCallOI : 0;
              const putOIPct   = put  ? put.open_interest  / maxPutOI  : 0;
              const isMaxPain  = maxPain?.max_pain_price === strike;
              const itmCall    = underlying != null && strike < underlying;
              const highCallOI = callOIPct > 0.65;
              const highPutOI  = putOIPct  > 0.65;

              return (
                <tr
                  key={strike}
                  style={{
                    backgroundColor: isMaxPain
                      ? ARB_BLUE + "20"
                      : itmCall
                      ? "rgba(255,255,255,0.025)"
                      : "transparent",
                    borderBottom: "1px solid rgba(255,255,255,0.04)",
                    borderTop: isMaxPain ? `1px solid ${ARB_BLUE}55` : undefined,
                  }}
                >
                  <td style={{ ..._tdS, textAlign: "right", color: highCallOI ? colors.bull : "var(--t-muted)", fontWeight: highCallOI ? 700 : 400 }}>
                    {call ? fmtOI(call.open_interest) : "—"}
                  </td>
                  <td style={{ ..._tdS, textAlign: "right", color: "var(--t-muted)" }}>
                    {call ? `${call.iv.toFixed(0)}%` : "—"}
                  </td>
                  <td style={{ ..._tdS, textAlign: "right", color: colors.bull }}>
                    {call && call.bid > 0 ? fmtPx(call.bid) : "—"}
                  </td>
                  <td style={{
                    ..._tdS, textAlign: "center", padding: "4px 3px",
                    fontWeight: 700,
                    color:     isMaxPain ? ARB_BLUE : "var(--t-text)",
                    fontSize:  isMaxPain ? 12 : 11,
                    minWidth:  42,
                  }}>
                    {strike >= 1000 ? `${(strike / 1000).toFixed(0)}K` : strike}
                    {isMaxPain && " ◆"}
                  </td>
                  <td style={{ ..._tdS, color: colors.bear }}>
                    {put && put.bid > 0 ? fmtPx(put.bid) : "—"}
                  </td>
                  <td style={{ ..._tdS, color: "var(--t-muted)" }}>
                    {put ? `${put.iv.toFixed(0)}%` : "—"}
                  </td>
                  <td style={{ ..._tdS, color: highPutOI ? colors.bear : "var(--t-muted)", fontWeight: highPutOI ? 700 : 400 }}>
                    {put ? fmtOI(put.open_interest) : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Greeks legend */}
      <div style={{ fontFamily: "monospace", fontSize: 10, color: "var(--t-muted)", display: "flex", gap: 10, justifyContent: "center" }}>
        <span>◆ = Max Pain Strike</span>
        <span style={{ color: colors.bull }}>Bold OI = Support</span>
        <span style={{ color: colors.bear }}>Bold OI = Resistance</span>
      </div>

      {/* IV summary */}
      {filtered.length > 0 && (() => {
        const calls = filtered.filter((c) => c.type === "call" && c.iv > 0);
        const puts  = filtered.filter((c) => c.type === "put"  && c.iv > 0);
        const avgCIV = calls.length ? calls.reduce((s, c) => s + c.iv, 0) / calls.length : 0;
        const avgPIV = puts.length  ? puts.reduce((s, c) => s + c.iv, 0) / puts.length   : 0;
        return (
          <div style={{ display: "flex", gap: 6 }}>
            {[
              { label: "AVG CALL IV", value: `${avgCIV.toFixed(1)}%`, color: colors.bull },
              { label: "AVG PUT IV",  value: `${avgPIV.toFixed(1)}%`, color: colors.bear },
              { label: "PUT/CALL SKEW", value: avgCIV > 0 ? `${((avgPIV - avgCIV) / avgCIV * 100).toFixed(1)}%` : "N/A", color: PURPLE },
            ].map(({ label, value, color }) => (
              <div key={label} style={{ flex: 1, textAlign: "center", padding: "7px 5px", backgroundColor: "rgba(0,0,0,0.2)", border: "1px solid var(--t-border)", borderRadius: 4 }}>
                <div style={{ fontFamily: "monospace", fontSize: 10, color: "var(--t-muted)", letterSpacing: "0.06em", marginBottom: 3 }}>{label}</div>
                <div style={{ fontFamily: "monospace", fontSize: 13, fontWeight: 700, color }}>{value}</div>
              </div>
            ))}
          </div>
        );
      })()}
    </div>
  );
}

// ─── Section wrapper ──────────────────────────────────────────────────────────

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <div className="font-mono text-[11px] tracking-widest" style={{ color: "var(--t-muted)" }}>
          {title}
        </div>
        <div className="flex-1 h-px" style={{ backgroundColor: "var(--t-border)" }} />
      </div>
      {children}
    </div>
  );
}

// ─── Main Drawer ──────────────────────────────────────────────────────────────

export function InspectionDrawer({ node, influencers, hypeStats, onClose }: Props) {
  const { colors } = useTheme();
  const [drawerTab, setDrawerTab] = useState<"overview" | "derivatives">("overview");

  useEffect(() => { setDrawerTab("overview"); }, [node?.symbol]);

  if (!node) return null;

  const hype = hypeStats.find((h) => h.ticker === node.symbol);
  const velocity = hype?.velocity_per_min ?? 0;
  const acceleration = hype?.acceleration ?? 0;

  const sentimentColor =
    node.sentiment === "bullish" ? colors.bull :
    node.sentiment === "bearish" ? colors.bear : colors.neutral;

  return (
    <>
      <div
        className="fixed inset-0 z-30 bg-black/30 backdrop-blur-sm"
        onClick={onClose}
      />

      <div
        className="inspection-drawer fixed top-0 right-0 bottom-0 z-40 w-[340px] flex flex-col overflow-hidden animate-slide-in-right"
        style={{
          backgroundColor: "var(--t-panel)",
          borderLeft: "1px solid var(--t-border)",
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-4 py-3 border-b shrink-0"
          style={{ borderColor: "var(--t-border)" }}
        >
          <div>
            <div className="font-mono text-xl font-bold" style={{ color: "var(--t-green)" }}>
              {node.symbol}
            </div>
            <div className="font-mono text-[12px]" style={{ color: "var(--t-muted)" }}>
              Rank #{node.rank} · ${node.price.toLocaleString(undefined, { maximumFractionDigits: 4 })}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div
              className="font-mono text-[12px] px-2.5 py-0.5 rounded border"
              style={{ color: sentimentColor, borderColor: sentimentColor + "60", backgroundColor: sentimentColor + "15" }}
            >
              {node.sentiment.toUpperCase()}
            </div>
            <button
              onClick={onClose}
              className="font-mono text-xl leading-none transition-opacity hover:opacity-100 opacity-50"
              style={{ color: "var(--t-text)" }}
            >
              ×
            </button>
          </div>
        </div>

        {/* Sub-tab bar */}
        <div
          className="flex shrink-0 border-b"
          style={{ borderColor: "var(--t-border)" }}
        >
          {(["overview", "derivatives"] as const).map((tab) => {
            const active = drawerTab === tab;
            const label  = tab === "overview" ? "◈ OVERVIEW" : "◆ DERIVATIVES";
            const ac     = tab === "derivatives" ? "#58a6ff" : "var(--t-green)";
            return (
              <button
                key={tab}
                onClick={() => setDrawerTab(tab)}
                style={{
                  flex: 1, padding: "9px 0",
                  fontFamily: "monospace", fontSize: 12, letterSpacing: "0.07em",
                  cursor: "pointer", border: "none", outline: "none",
                  backgroundColor: active ? (tab === "derivatives" ? "#58a6ff18" : "var(--t-bg)") : "transparent",
                  color:           active ? ac : "var(--t-muted)",
                  borderBottom:    active ? `2px solid ${ac}` : "2px solid transparent",
                  transition: "all 0.15s",
                }}
              >
                {label}
              </button>
            );
          })}
        </div>

        {/* Scrollable content */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">

          {drawerTab === "derivatives" && (
            <DerivativesPanel ticker={node.symbol} />
          )}

          {drawerTab === "overview" && (<>

          <Section title="WHALE LEDGER BOARD">
            <WhaleLedger node={node} />
          </Section>

          <Section title="HYPE DECAY VELOCITY">
            <div className="text-center space-y-1">
              <Speedometer value={velocity} max={8} />
              <div className="flex justify-center gap-4 mt-1">
                <div className="text-center">
                  <div className="font-mono text-[11px]" style={{ color: "var(--t-muted)" }}>ACCELERATION</div>
                  <div
                    className="font-mono text-[13px] font-bold"
                    style={{ color: acceleration > 0 ? colors.bull : acceleration < 0 ? colors.bear : colors.neutral }}
                  >
                    {acceleration > 0 ? "▲" : acceleration < 0 ? "▼" : "—"}
                    {Math.abs(acceleration).toFixed(3)}
                  </div>
                </div>
                <div className="text-center">
                  <div className="font-mono text-[11px]" style={{ color: "var(--t-muted)" }}>STATUS</div>
                  <div
                    className="font-mono text-[12px] font-bold tracking-widest"
                    style={{
                      color: hype?.is_pumping ? colors.bull :
                             hype?.is_decaying ? colors.bear : colors.neutral,
                    }}
                  >
                    {hype?.is_pumping ? "PUMPING 🚀" :
                     hype?.is_decaying ? "DECAYING ⚠" : "STABLE"}
                  </div>
                </div>
                <div className="text-center">
                  <div className="font-mono text-[11px]" style={{ color: "var(--t-muted)" }}>60M MENTIONS</div>
                  <div className="font-mono text-[13px] font-bold" style={{ color: "var(--t-green)" }}>
                    {hype?.total_mentions_60m ?? 0}
                  </div>
                </div>
              </div>
            </div>
          </Section>

          <Section title="INFLUENCER ALPHA SCORECARD">
            <InfluencerSection ticker={node.symbol} influencers={influencers} />
          </Section>

          {node.confidence > 0 && (
            <Section title="AI SIGNAL">
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <div className="font-mono text-[11px]" style={{ color: "var(--t-muted)" }}>CONFIDENCE</div>
                  <div className="flex-1 h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: "var(--t-border)" }}>
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${node.confidence * 100}%`,
                        backgroundColor: node.confidence > 0.88 ? colors.bull : colors.accent2,
                      }}
                    />
                  </div>
                  <div className="font-mono text-[13px] font-bold" style={{ color: "var(--t-green)" }}>
                    {(node.confidence * 100).toFixed(0)}%
                  </div>
                </div>
                {node.confidence >= 0.88 && (
                  <div
                    className="font-mono text-[12px] px-2 py-1.5 rounded border text-center tracking-widest"
                    style={{ color: colors.bull, borderColor: colors.bull + "60", backgroundColor: colors.bull + "15" }}
                  >
                    ✓ MEETS TRADE THRESHOLD
                  </div>
                )}
              </div>
            </Section>
          )}

          <Section title="AI STRATEGIST CHAT">
            <ChatPanel ticker={node.symbol} />
          </Section>

          </>)}
        </div>

        {/* Footer */}
        <div
          className="px-4 py-2 border-t shrink-0 font-mono text-[11px] text-center"
          style={{ borderColor: "var(--t-border)", color: "var(--t-muted)" }}
        >
          Click backdrop to close · Whale data refreshes every ~5min
        </div>
      </div>
    </>
  );
}
