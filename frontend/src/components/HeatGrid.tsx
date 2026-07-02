import { useMemo } from "react";
import clsx from "clsx";
import type { PriceEntry, HypeStats } from "../lib/types";

interface Props {
  prices: PriceEntry[];
  hypeStats: HypeStats[];
}

function hypeColor(stats: HypeStats | undefined): string {
  if (!stats || stats.total_mentions_60m === 0) return "#161b22";
  if (stats.is_decaying) return "#f8514918";
  if (stats.is_pumping && stats.velocity_per_min > 1) return "#3fb95028";
  if (stats.velocity_per_min > 0.5) return "#d2992220";
  return "#a371f718";
}

function velLabel(stats: HypeStats | undefined): string {
  if (!stats || stats.velocity_per_min === 0) return "—";
  return `${stats.velocity_per_min.toFixed(2)}/m`;
}

function accelIcon(stats: HypeStats | undefined): string {
  if (!stats) return "";
  if (stats.acceleration > 0.5) return "▲▲";
  if (stats.acceleration > 0) return "▲";
  if (stats.acceleration < -0.5) return "▼▼";
  if (stats.acceleration < 0) return "▼";
  return "—";
}

function priceColor(change: number | null): string {
  if (change === null) return "#e6edf3";
  if (change > 5) return "#3fb950";
  if (change > 0) return "#2ea043";
  if (change < -5) return "#f85149";
  if (change < 0) return "#cf4a44";
  return "#e6edf3";
}

export function HeatGrid({ prices, hypeStats }: Props) {
  const hypeMap = useMemo(
    () => Object.fromEntries(hypeStats.map((h) => [h.ticker, h])),
    [hypeStats]
  );

  const sorted = useMemo(
    () =>
      [...prices].sort((a, b) => {
        const ha = hypeMap[a.symbol]?.velocity_per_min ?? 0;
        const hb = hypeMap[b.symbol]?.velocity_per_min ?? 0;
        return hb - ha;
      }),
    [prices, hypeMap]
  );

  return (
    <div className="cyber-panel flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-cyber-border">
        <div className="flex items-center gap-2">
          <span className="font-mono text-sm text-cyber-green tracking-widest uppercase">
            Top-100 Hype Heat Grid
          </span>
        </div>
        <div className="flex gap-3 text-[11px] font-mono text-cyber-muted">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm inline-block bg-cyber-green/40" />
            PUMPING
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm inline-block bg-cyber-amber/40" />
            ACTIVE
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm inline-block bg-cyber-red/40" />
            DECAYING
          </span>
        </div>
      </div>

      {/* Grid */}
      <div className="flex-1 overflow-y-auto">
        {/* Column headers */}
        <div className="sticky top-0 grid grid-cols-[90px_1fr_90px_80px_70px_60px] gap-2 px-3 py-2 bg-cyber-panel border-b border-cyber-border text-[11px] font-mono text-cyber-muted uppercase tracking-wider">
          <span>Ticker</span>
          <span>Price</span>
          <span>24h</span>
          <span>Vel/min</span>
          <span>Accel</span>
          <span>Hits</span>
        </div>

        {sorted.slice(0, 100).map((coin) => {
          const stats = hypeMap[coin.symbol];
          const bg = hypeColor(stats);
          return (
            <div
              key={coin.symbol}
              className="grid grid-cols-[90px_1fr_90px_80px_70px_60px] gap-2 px-3 py-1.5 items-center border-b border-cyber-border/30 hover:bg-white/[0.025] transition-colors cursor-default"
              style={{ backgroundColor: bg }}
            >
              <span className="font-mono font-bold text-[13px] text-white tracking-wide">
                {coin.symbol}
              </span>
              <span className="font-mono text-[13px] text-cyber-text tabular-nums">
                {coin.price != null ? `$${coin.price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 })}` : "—"}
              </span>
              <span
                className="font-mono text-[13px] tabular-nums font-medium"
                style={{ color: priceColor(coin.change_24h) }}
              >
                {coin.change_24h != null
                  ? `${coin.change_24h >= 0 ? "+" : ""}${coin.change_24h.toFixed(2)}%`
                  : "—"}
              </span>
              <span
                className={clsx(
                  "font-mono text-[13px] tabular-nums",
                  stats?.velocity_per_min
                    ? stats.velocity_per_min > 0.5
                      ? "neon-green"
                      : "text-cyber-muted"
                    : "text-cyber-muted"
                )}
              >
                {velLabel(stats)}
              </span>
              <span
                className={clsx(
                  "font-mono text-[12px] font-bold",
                  stats?.acceleration != null
                    ? stats.acceleration > 0
                      ? "neon-green"
                      : stats.acceleration < 0
                      ? "neon-red"
                      : "text-cyber-muted"
                    : "text-cyber-muted"
                )}
              >
                {accelIcon(stats)}
              </span>
              <span className="font-mono text-[12px] text-cyber-muted tabular-nums">
                {stats?.total_mentions_60m ?? 0}
              </span>
            </div>
          );
        })}

        {sorted.length === 0 && (
          <div className="flex items-center justify-center h-24 text-cyber-muted text-sm font-mono">
            Loading market data…
          </div>
        )}
      </div>
    </div>
  );
}
