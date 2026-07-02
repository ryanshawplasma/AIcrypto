import clsx from "clsx";
import type { HypeStats } from "../lib/types";

interface Props {
  stats: HypeStats[];
}

function VelocityBar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.min((value / max) * 100, 100) : 0;
  return (
    <div className="flex-1 h-2 bg-cyber-border rounded-full overflow-hidden">
      <div
        className="h-full rounded-full transition-all duration-500"
        style={{
          width: `${pct}%`,
          backgroundColor: pct > 70 ? "#3fb950" : pct > 35 ? "#d29922" : "#a371f7",
        }}
      />
    </div>
  );
}

export function HypeDecayClock({ stats }: Props) {
  const topStats = stats.slice(0, 12);
  const maxVel = Math.max(...topStats.map((s) => s.velocity_per_min), 0.01);

  return (
    <div className="cyber-panel flex flex-col h-full">
      <div className="flex items-center gap-2 px-4 py-2.5 border-b border-cyber-border">
        <span className="font-mono text-sm text-cyber-amber tracking-widest uppercase">
          Hype Decay Clock — 60m Window
        </span>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-2 space-y-2.5">
        {topStats.length === 0 ? (
          <div className="flex items-center justify-center h-20 text-cyber-muted text-[13px] font-mono">
            Tracking mentions…
          </div>
        ) : (
          topStats.map((s) => (
            <div key={s.ticker} className="space-y-1.5">
              <div className="flex items-center justify-between text-[13px] font-mono">
                <div className="flex items-center gap-2">
                  <span className="text-white font-bold">${s.ticker}</span>
                  <span
                    className={clsx(
                      "text-[11px] px-1.5 border rounded",
                      s.is_decaying
                        ? "border-cyber-red text-cyber-red"
                        : s.is_pumping
                        ? "border-cyber-green text-cyber-green"
                        : "border-cyber-muted text-cyber-muted"
                    )}
                  >
                    {s.is_decaying ? "DECAY" : s.is_pumping ? "PUMP" : "IDLE"}
                  </span>
                </div>
                <div className="flex items-center gap-3 text-cyber-muted text-[12px]">
                  <span>
                    <span className="text-cyber-text tabular-nums">{s.total_mentions_60m}</span> hits
                  </span>
                  <span
                    className={clsx(
                      "tabular-nums",
                      s.acceleration > 0 ? "neon-green" : s.acceleration < 0 ? "neon-red" : "text-cyber-muted"
                    )}
                  >
                    {s.acceleration > 0 ? "▲" : s.acceleration < 0 ? "▼" : "—"}
                    {Math.abs(s.acceleration).toFixed(2)}/m²
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <VelocityBar value={s.velocity_per_min} max={maxVel} />
                <span className="text-[12px] font-mono text-cyber-muted tabular-nums w-14 text-right">
                  {s.velocity_per_min.toFixed(2)}/m
                </span>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
