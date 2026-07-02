import clsx from "clsx";
import { formatDistanceToNow } from "date-fns";
import type { Influencer } from "../lib/types";

interface Props {
  influencers: Influencer[];
}

function AccuracyRing({ score }: { score: number }) {
  const pct = Math.round(score * 100);
  const color = pct >= 70 ? "#3fb950" : pct >= 45 ? "#d29922" : "#f85149";
  const r = 14;
  const circ = 2 * Math.PI * r;
  const dash = (pct / 100) * circ;

  return (
    <div className="relative flex items-center justify-center w-10 h-10">
      <svg width="40" height="40" className="rotate-[-90deg]">
        <circle cx="20" cy="20" r={r} fill="none" stroke="#30363d" strokeWidth="3" />
        <circle
          cx="20"
          cy="20"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="3"
          strokeDasharray={`${dash} ${circ - dash}`}
          strokeLinecap="round"
        />
      </svg>
      <span
        className="absolute text-[11px] font-mono font-bold"
        style={{ color }}
      >
        {pct}%
      </span>
    </div>
  );
}

export function InfluencerScorecard({ influencers }: Props) {
  return (
    <div className="cyber-panel cyber-panel-purple flex flex-col h-full">
      <div className="flex items-center gap-2 px-4 py-2.5 border-b border-cyber-border">
        <div className="w-2.5 h-2.5 rounded-full bg-cyber-purple" style={{ boxShadow: "0 0 6px #a371f7" }} />
        <span className="font-mono text-sm text-cyber-purple tracking-widest uppercase">
          Influencer Alpha Scorecard
        </span>
      </div>

      <div className="flex-1 overflow-y-auto">
        {/* Column headers */}
        <div className="grid grid-cols-[28px_1fr_48px_56px_64px] gap-2 px-3 py-2 border-b border-cyber-border text-[11px] font-mono text-cyber-muted uppercase tracking-wider">
          <span>#</span>
          <span>Handle</span>
          <span>Acc</span>
          <span>Calls</span>
          <span>Avg Δ%</span>
        </div>

        {influencers.length === 0 ? (
          <div className="flex items-center justify-center h-20 text-cyber-muted text-[13px] font-mono">
            Collecting data…
          </div>
        ) : (
          influencers.map((inf, idx) => (
            <div
              key={inf.handle}
              className="grid grid-cols-[28px_1fr_48px_56px_64px] gap-2 px-3 py-2 border-b border-cyber-border/30 hover:bg-cyber-purple/5 transition-colors items-center"
            >
              <span className="text-[11px] font-mono text-cyber-muted tabular-nums">
                {idx + 1}
              </span>
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="font-mono text-[13px] text-cyber-purple truncate">
                  @{inf.handle}
                </span>
                {inf.last_ticker && (
                  <span className="text-[11px] font-mono text-cyber-muted">
                    Last: <span className="text-white">${inf.last_ticker}</span>
                    {inf.last_called_at && (
                      <span className="text-cyber-muted">
                        {" "}
                        {formatDistanceToNow(new Date(inf.last_called_at), { addSuffix: true })}
                      </span>
                    )}
                  </span>
                )}
              </div>
              <AccuracyRing score={inf.accuracy_score} />
              <span className="text-[12px] font-mono text-cyber-text tabular-nums text-right">
                {inf.correct_calls}/{inf.total_calls}
              </span>
              <span
                className={clsx(
                  "text-[12px] font-mono tabular-nums text-right",
                  inf.avg_price_change_pct > 0
                    ? "neon-green"
                    : inf.avg_price_change_pct < 0
                    ? "neon-red"
                    : "text-cyber-muted"
                )}
              >
                {inf.avg_price_change_pct >= 0 ? "+" : ""}
                {inf.avg_price_change_pct.toFixed(1)}%
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
