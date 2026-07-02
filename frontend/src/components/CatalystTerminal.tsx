import { useEffect, useRef, useState } from "react";
import { formatDistanceToNow } from "date-fns";
import clsx from "clsx";
import type { AISignal } from "../lib/types";

interface Props {
  signals: AISignal[];
}

const SENTIMENT_COLOR: Record<string, string> = {
  bullish: "neon-green",
  bearish: "neon-red",
  neutral: "text-cyber-muted",
};

const CATALYST_LABEL: Record<string, string> = {
  listing:     "LIST",
  news:        "NEWS",
  social_hype: "SOCL",
};

const CATALYST_COLOR: Record<string, string> = {
  listing:     "neon-blue",
  news:        "neon-amber",
  social_hype: "neon-purple",
};

function ConfidenceBar({ value }: { value: number }) {
  const pct = Math.round(value * 100);
  const color =
    pct >= 88 ? "#3fb950" : pct >= 60 ? "#d29922" : "#f85149";
  return (
    <div className="flex items-center gap-1.5 min-w-[80px]">
      <div className="flex-1 h-1.5 bg-cyber-border rounded-full overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-300"
          style={{ width: `${pct}%`, backgroundColor: color }}
        />
      </div>
      <span
        className="text-[12px] font-mono tabular-nums"
        style={{ color }}
      >
        {pct}%
      </span>
    </div>
  );
}

export function CatalystTerminal({ signals }: Props) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState<"all" | "bullish" | "bearish">("all");
  const [autoScroll, setAutoScroll] = useState(true);

  const filtered = signals.filter(
    (s) => filter === "all" || s.sentiment === filter
  );

  useEffect(() => {
    if (autoScroll) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [signals, autoScroll]);

  return (
    <div className="cyber-panel flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-cyber-border">
        <div className="flex items-center gap-2">
          <div className="w-2.5 h-2.5 rounded-full bg-cyber-green animate-pulse-green" />
          <span className="font-mono text-sm text-cyber-green tracking-widest uppercase">
            Live Catalyst Terminal
          </span>
          <span className="font-mono text-[12px] text-cyber-muted">
            [{signals.length} events]
          </span>
        </div>
        <div className="flex items-center gap-2">
          {(["all", "bullish", "bearish"] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={clsx(
                "text-[12px] font-mono px-2.5 py-0.5 border rounded transition-colors",
                filter === f
                  ? f === "bullish"
                    ? "border-cyber-green text-cyber-green bg-cyber-green/10"
                    : f === "bearish"
                    ? "border-cyber-red text-cyber-red bg-cyber-red/10"
                    : "border-cyber-blue text-cyber-blue bg-cyber-blue/10"
                  : "border-cyber-border text-cyber-muted hover:border-cyber-muted"
              )}
            >
              {f.toUpperCase()}
            </button>
          ))}
          <button
            onClick={() => setAutoScroll((v) => !v)}
            className={clsx(
              "text-[12px] font-mono px-2.5 py-0.5 border rounded transition-colors",
              autoScroll
                ? "border-cyber-amber text-cyber-amber bg-cyber-amber/10"
                : "border-cyber-border text-cyber-muted"
            )}
          >
            AUTO
          </button>
        </div>
      </div>

      {/* Stream */}
      <div className="flex-1 overflow-y-auto px-3 py-2 space-y-1.5 font-mono text-[13px]">
        {filtered.length === 0 && (
          <div className="flex items-center justify-center h-24 text-cyber-muted text-sm">
            <span className="animate-blink">▋</span>
            &nbsp;Awaiting signals…
          </div>
        )}
        {filtered.map((sig) => (
          <div
            key={sig.id}
            className={clsx(
              "flex flex-col gap-1 px-3 py-2 rounded border-l-2 transition-all duration-200",
              sig.sentiment === "bullish"
                ? "border-cyber-green bg-cyber-green/5"
                : sig.sentiment === "bearish"
                ? "border-cyber-red bg-cyber-red/5"
                : "border-cyber-muted bg-white/[0.02]"
            )}
          >
            {/* Row 1: timestamp, ticker, catalyst, sentiment */}
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-cyber-muted text-[11px]">
                {formatDistanceToNow(new Date(sig.timestamp), { addSuffix: true })}
              </span>
              <span className="font-bold tracking-wide text-white text-[13px]">
                ${sig.ticker}
              </span>
              <span
                className={clsx(
                  "text-[11px] px-1.5 py-0.5 border rounded-sm",
                  CATALYST_COLOR[sig.catalyst] === "neon-blue"
                    ? "border-cyber-blue text-[#58a6ff]"
                    : CATALYST_COLOR[sig.catalyst] === "neon-amber"
                    ? "border-cyber-amber text-[#d29922]"
                    : "border-cyber-purple text-[#a371f7]"
                )}
              >
                {CATALYST_LABEL[sig.catalyst]}
              </span>
              <span className={clsx("font-semibold uppercase text-[12px]", SENTIMENT_COLOR[sig.sentiment])}>
                {sig.sentiment}
              </span>
              {sig.sarcasmDetected && (
                <span className="text-[11px] text-cyber-amber border border-cyber-amber px-1.5 rounded">
                  SARCASM
                </span>
              )}
              {sig.isTop100 && (
                <span className="text-[11px] text-cyber-blue border border-cyber-blue px-1.5 rounded">
                  TOP100
                </span>
              )}
              <div className="ml-auto">
                <ConfidenceBar value={sig.confidence} />
              </div>
            </div>

            {/* Row 2: AI summary */}
            <p className="text-cyber-text/85 leading-relaxed pl-0.5 text-[12px]">
              {sig.extractedTextSummary}
            </p>

            {/* Row 3: source handle */}
            {sig.handle && (
              <span className="text-cyber-purple text-[11px]">@{sig.handle}</span>
            )}
          </div>
        ))}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
