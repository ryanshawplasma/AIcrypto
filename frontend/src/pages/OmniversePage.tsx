import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

// ── Types ─────────────────────────────────────────────────────────────────────

interface SceneState {
  title: string;
  emoji: string;
  theme_color: string;
  description: string;
  prompt: string;
  file: string;
  built: boolean;
  metrics: Record<string, unknown>;
}

interface EcosystemStatus {
  last_update_ts: number;
  nucleus_ok: boolean;
  usd_ok: boolean;
  hub_file: string;
  age_s: number | null;
  scenes: Record<string, SceneState>;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function fmtUSD(n: number): string {
  if (n >= 1e12) return `$${(n / 1e12).toFixed(2)}T`;
  if (n >= 1e9)  return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6)  return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3)  return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}

function timeSince(ts: number): string {
  const secs = Math.round(Date.now() / 1000 - ts);
  if (secs < 10)  return "just now";
  if (secs < 60)  return `${secs}s ago`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`;
  return `${Math.floor(secs / 3600)}h ago`;
}

// ── Animated SVG Scene Previews ───────────────────────────────────────────────

function MevArenaPreview({ metrics }: { metrics: Record<string, unknown> }) {
  const drones  = (metrics.active_drones  as number) || 0;
  const color   = (metrics.arena_color    as string) || "indigo";
  const glow    = (metrics.glow_level     as string) || "LOW";

  const accentColor = color === "gold" ? "#ffd700" : color === "crimson" ? "#ff2020" : "#8855ff";
  const glowRadius  = glow === "PEAK" ? 18 : glow === "HIGH" ? 12 : glow === "MED" ? 8 : 5;

  return (
    <svg viewBox="0 0 160 120" className="w-full h-full">
      <defs>
        <radialGradient id="arenaGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%"   stopColor={accentColor} stopOpacity="0.3" />
          <stop offset="100%" stopColor={accentColor} stopOpacity="0" />
        </radialGradient>
        <filter id="arenaBlur"><feGaussianBlur stdDeviation="1.5" /></filter>
      </defs>
      {/* Arena glow */}
      <circle cx="80" cy="60" r="55" fill="url(#arenaGlow)" />
      {/* Octagon walls */}
      {[0,1,2,3,4,5,6,7].map((i) => {
        const a  = (i / 8) * 2 * Math.PI;
        const a2 = ((i + 1) / 8) * 2 * Math.PI;
        const r  = 50;
        return (
          <line key={i}
            x1={80 + r * Math.cos(a)}  y1={60 + r * Math.sin(a)}
            x2={80 + r * Math.cos(a2)} y2={60 + r * Math.sin(a2)}
            stroke={accentColor} strokeWidth="2.5" strokeOpacity="0.7"
          />
        );
      })}
      {/* Data rings */}
      {[30, 40, 48].map((r, i) => (
        <circle key={i} cx="80" cy="60" r={r}
          fill="none" stroke={accentColor} strokeWidth="0.5" strokeOpacity={0.3 + i * 0.1}
          strokeDasharray="4 3"
        >
          <animateTransform attributeName="transform" type="rotate"
            from={`${i % 2 === 0 ? 0 : 360} 80 60`}
            to={`${i % 2 === 0 ? 360 : 0} 80 60`}
            dur={`${6 + i * 2}s`} repeatCount="indefinite" />
        </circle>
      ))}
      {/* Drones */}
      {[0,1,2,3,4,5,6,7,8,9,10,11].map((i) => {
        const a = (i / 12) * 2 * Math.PI;
        const active = i < drones;
        return (
          <g key={i}>
            <circle
              cx={80 + 22 * Math.cos(a)} cy={60 + 22 * Math.sin(a)}
              r={active ? 4 : 2}
              fill={active ? (i % 2 === 0 ? "#ffd700" : "#ff3030") : "#333"}
              opacity={active ? 1 : 0.3}
            >
              {active && (
                <animate attributeName="r" values="3;5;3" dur="1.5s" repeatCount="indefinite" />
              )}
            </circle>
            {active && (
              <circle
                cx={80 + 22 * Math.cos(a)} cy={60 + 22 * Math.sin(a)}
                r={glowRadius} fill={i % 2 === 0 ? "#ffd700" : "#ff3030"}
                opacity="0.15" filter="url(#arenaBlur)"
              />
            )}
          </g>
        );
      })}
      {/* Center cross */}
      <line x1="77" y1="60" x2="83" y2="60" stroke={accentColor} strokeWidth="1" opacity="0.6" />
      <line x1="80" y1="57" x2="80" y2="63" stroke={accentColor} strokeWidth="1" opacity="0.6" />
    </svg>
  );
}

function DepinGridPreview({ metrics }: { metrics: Record<string, unknown> }) {
  const active   = (metrics.active_servers    as number) || 0;
  const overload = (metrics.overloaded_servers as number) || 0;
  const flow     = (metrics.fiber_flow_level  as string) || "LOW";

  const flowSpeed = flow === "VERY HIGH" ? "0.8s" : flow === "HIGH" ? "1.2s" : flow === "MEDIUM" ? "2s" : "4s";

  return (
    <svg viewBox="0 0 160 120" className="w-full h-full">
      <defs>
        <filter id="fiberGlow"><feGaussianBlur stdDeviation="1" /></filter>
      </defs>
      {/* Grid floor */}
      {[0,1,2,3].map((x) => (
        <line key={`gx${x}`} x1={20 + x * 35} y1="10" x2={20 + x * 35} y2="110"
          stroke="#1a2a40" strokeWidth="0.5" />
      ))}
      {[0,1,2,3].map((y) => (
        <line key={`gy${y}`} x1="10" y1={20 + y * 30} x2="150" y2={20 + y * 30}
          stroke="#1a2a40" strokeWidth="0.5" />
      ))}
      {/* 5×5 servers */}
      {[0,1,2,3,4].map((row) =>
        [0,1,2,3,4].map((col) => {
          const idx    = row * 5 + col;
          const isActive = idx < active;
          const isHot    = idx < overload;
          const cx = 20 + col * 28;
          const cy = 18 + row * 22;
          return (
            <g key={idx}>
              <rect x={cx - 5} y={cy - 8} width="10" height="16" rx="1"
                fill={isActive ? "#0a1520" : "#0a0a0a"}
                stroke={isActive ? (isHot ? "#ff3333" : "#0055aa") : "#222"}
                strokeWidth="0.7"
              />
              <circle cx={cx} cy={cy - 12} r="2"
                fill={isActive ? (isHot ? "#ff3333" : "#00cc55") : "#333"}
                opacity={isActive ? 1 : 0.3}
              >
                {isActive && (
                  <animate attributeName="opacity" values="1;0.4;1"
                    dur={isHot ? "0.6s" : "2s"} repeatCount="indefinite" />
                )}
              </circle>
            </g>
          );
        })
      )}
      {/* Fiber conduits (horizontal) */}
      {[0,1,2,3,4].map((row) =>
        [0,1,2,3].map((col) => {
          const x1 = 25 + col * 28;
          const x2 = x1 + 18;
          const y  = 18 + row * 22;
          return (
            <line key={`fh${row}${col}`} x1={x1} y1={y} x2={x2} y2={y}
              stroke="#0088ff" strokeWidth="0.8" opacity="0.6"
            >
              <animate attributeName="opacity" values="0.2;0.8;0.2"
                dur={flowSpeed} repeatCount="indefinite"
                begin={`${(row * 4 + col) * 0.15}s`} />
            </line>
          );
        })
      )}
    </svg>
  );
}

function LiqVortexPreview({ metrics }: { metrics: Record<string, unknown> }) {
  const scale = (metrics.vortex_scale   as number) || 1.0;
  const storm = (metrics.storm_level    as string) || "CALM";
  const pillar = (metrics.pillar_intensity as number) ?? 1.0;

  const stormSpeed = storm === "PEAK" ? "1s" : storm === "STORM" ? "1.8s" : storm === "BUILDING" ? "3s" : "6s";
  const pillarOpacity = Math.max(0.1, pillar * 0.9);

  return (
    <svg viewBox="0 0 160 120" className="w-full h-full">
      <defs>
        <radialGradient id="oceanGrad" cx="50%" cy="50%" r="50%">
          <stop offset="0%"   stopColor="#330022" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#0a000f" stopOpacity="1" />
        </radialGradient>
        <filter id="vortexBlur"><feGaussianBlur stdDeviation="2" /></filter>
        <filter id="pillarBlur"><feGaussianBlur stdDeviation="3" /></filter>
      </defs>
      {/* Ocean */}
      <ellipse cx="80" cy="90" rx="75" ry="25" fill="url(#oceanGrad)" />
      {/* Vortex rings */}
      {[0,1,2,3,4].map((i) => {
        const baseR = (8 + i * 7) * Math.min(scale, 3);
        return (
          <ellipse key={i} cx="80" cy="70" rx={baseR} ry={baseR * 0.35}
            fill="none" stroke="#cc1122" strokeWidth={1.5 - i * 0.2}
            opacity={0.8 - i * 0.12}
          >
            <animateTransform attributeName="transform" type="rotate"
              from={`${i % 2 === 0 ? 0 : 360} 80 70`}
              to={`${i % 2 === 0 ? 360 : 0} 80 70`}
              dur={stormSpeed} repeatCount="indefinite" />
          </ellipse>
        );
      })}
      {/* Light pillar */}
      <line x1="80" y1="5" x2="80" y2="70"
        stroke="white" strokeWidth="2" opacity={pillarOpacity}
        filter="url(#pillarBlur)"
      />
      <line x1="80" y1="5" x2="80" y2="70"
        stroke="white" strokeWidth="0.5" opacity={pillarOpacity * 1.5}
      />
      {/* Storm clouds */}
      {[0,1,2,3,4,5,6,7].map((i) => {
        const a = (i / 8) * 2 * Math.PI;
        const r = 38;
        return (
          <circle key={i}
            cx={80 + r * Math.cos(a)} cy={40 + r * 0.3 * Math.sin(a)}
            r={4 + (i % 3) * 2}
            fill="#220008" opacity={storm === "CALM" ? 0.3 : 0.7}
          />
        );
      })}
    </svg>
  );
}

function SkyWayPreview({ metrics }: { metrics: Record<string, unknown> }) {
  const bulletPct = ((metrics.bullet_speed_pct as number) || 0) / 100;
  const armored   = (metrics.armored_status    as string) || "IDLING";
  const btcDom    = (metrics.btc_dominance_pct as number) || 0;

  const bulletX = 15 + bulletPct * 110;
  const armorX  = armored === "LAUNCHING" ? 110 : armored === "ACTIVE" ? 70 : 30;

  return (
    <svg viewBox="0 0 160 120" className="w-full h-full">
      <defs>
        <filter id="skyBlur"><feGaussianBlur stdDeviation="2" /></filter>
        <linearGradient id="voidGrad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%"   stopColor="#000814" />
          <stop offset="100%" stopColor="#00060a" />
        </linearGradient>
      </defs>
      {/* Void background */}
      <rect width="160" height="120" fill="url(#voidGrad)" />
      {/* Stars */}
      {[{x:20,y:15},{x:50,y:8},{x:100,y:12},{x:140,y:20},{x:130,y:5},{x:75,y:18},{x:35,y:25}].map((s,i) => (
        <circle key={i} cx={s.x} cy={s.y} r="0.8" fill="white" opacity="0.6">
          <animate attributeName="opacity" values="0.6;0.2;0.6" dur={`${2 + i * 0.4}s`} repeatCount="indefinite" />
        </circle>
      ))}
      {/* Terminal building */}
      <rect x="5" y="40" width="30" height="25" rx="1"
        fill="#e8ecf0" stroke="#aab8c8" strokeWidth="0.5" opacity="0.9" />
      <rect x="2" y="48" width="15" height="17" rx="1"
        fill="#d0d8e0" stroke="#aab8c8" strokeWidth="0.5" opacity="0.8" />
      <rect x="18" y="48" width="15" height="17" rx="1"
        fill="#d0d8e0" stroke="#aab8c8" strokeWidth="0.5" opacity="0.8" />
      {/* Track 1 (cyan bullet train track) */}
      <rect x="10" y="67" width="145" height="2" fill="#445566" />
      {/* Track 2 (gold armored train track) */}
      <rect x="10" y="80" width="145" height="3" fill="#445566" />
      {/* Track sleepers */}
      {[0,1,2,3,4,5,6,7,8,9].map((i) => (
        <rect key={i} x={15 + i * 14} y="65" width="2" height="21" rx="0.5"
          fill="#334" opacity="0.6" />
      ))}
      {/* Bullet train (cyan) */}
      <g>
        <rect x={bulletX} y="61" width="28" height="7" rx="2"
          fill="#00ccff" opacity="0.95"
          style={{ transition: "x 0.5s ease" }}
        />
        <rect x={bulletX + 22} y="62" width="6" height="5" rx="1"
          fill="#00eeff" opacity="0.7" />
        {/* speed glow */}
        <rect x={bulletX - 8} y="62" width="10" height="5" rx="1"
          fill="#00ccff" opacity="0.2" filter="url(#skyBlur)" />
      </g>
      {/* Armored train (gold) */}
      <rect x={armorX} y="73" width="22" height="9" rx="1.5"
        fill="#ffd700" opacity="0.9"
        style={{ transition: "x 0.8s ease" }}
      />
      <rect x={armorX + 2} y="74" width="4" height="7" rx="0.5"
        fill="#cc9900" opacity="0.6" />
      {/* BTC dom label */}
      <text x="140" y="115" fontFamily="monospace" fontSize="8"
        fill="#ffd700" textAnchor="end" opacity="0.7">
        BTC.DOM {btcDom.toFixed(1)}%
      </text>
    </svg>
  );
}

// ── Metric Display Components ──────────────────────────────────────────────────

const PREVIEW_COMPONENTS: Record<string, React.FC<{ metrics: Record<string, unknown> }>> = {
  mev_arena:          MevArenaPreview,
  depin_grid:         DepinGridPreview,
  liquidation_vortex: LiqVortexPreview,
  interop_skyway:     SkyWayPreview,
};

function MetricRow({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <div className="flex justify-between items-center gap-2">
      <span className="font-mono text-[11px] uppercase tracking-wider" style={{ color: "var(--t-muted)" }}>
        {label}
      </span>
      <span className="font-mono text-[12px] font-bold" style={{ color: accent || "var(--t-green)" }}>
        {value}
      </span>
    </div>
  );
}

function SceneMetrics({ id, metrics }: { id: string; metrics: Record<string, unknown> }) {
  if (id === "mev_arena") {
    return (
      <div className="flex flex-col gap-1.5 mt-2">
        <MetricRow label="Active Drones" value={String(metrics.active_drones ?? 0)} />
        <MetricRow label="Arb Opps"      value={String(metrics.arb_opportunities ?? 0)} />
        <MetricRow label="Regime"         value={String(metrics.regime ?? "SIDEWAYS")}
          accent={String(metrics.regime).includes("BULL") ? "#00ff88" :
                  String(metrics.regime).includes("BEAR") ? "#ff3333" : "#aabb00"} />
        <MetricRow label="Glow Level"    value={String(metrics.glow_level ?? "LOW")}
          accent={metrics.glow_level === "PEAK" ? "#ffd700" :
                  metrics.glow_level === "HIGH" ? "#ff9900" : undefined} />
      </div>
    );
  }
  if (id === "depin_grid") {
    return (
      <div className="flex flex-col gap-1.5 mt-2">
        <MetricRow label="Active Servers"   value={`${metrics.active_servers ?? 0}/25`} />
        <MetricRow label="Overloaded"        value={String(metrics.overloaded_servers ?? 0)}
          accent={(metrics.overloaded_servers as number) > 5 ? "#ff3333" : undefined} />
        <MetricRow label="Fiber Flow"        value={String(metrics.fiber_flow_level ?? "LOW")}
          accent={metrics.fiber_flow_level === "VERY HIGH" ? "#00aaff" :
                  metrics.fiber_flow_level === "HIGH" ? "#0088cc" : undefined} />
        <MetricRow label="24h Volume"        value={fmtUSD(metrics.total_volume_usd as number || 0)} />
      </div>
    );
  }
  if (id === "liquidation_vortex") {
    return (
      <div className="flex flex-col gap-1.5 mt-2">
        <MetricRow label="Vortex Scale"     value={`${metrics.vortex_scale ?? 1}×`}
          accent={(metrics.vortex_scale as number) > 3 ? "#ff3333" : undefined} />
        <MetricRow label="Storm Level"      value={String(metrics.storm_level ?? "CALM")}
          accent={metrics.storm_level === "PEAK" ? "#ff0000" :
                  metrics.storm_level === "STORM" ? "#cc2200" : undefined} />
        <MetricRow label="Bear Coins >5%↓"  value={String(metrics.bear_coin_count ?? 0)}
          accent={(metrics.bear_coin_count as number) > 10 ? "#ff4444" : undefined} />
        <MetricRow label="Pillar Intensity" value={`${Math.round((metrics.pillar_intensity as number || 0) * 100)}%`} />
      </div>
    );
  }
  if (id === "interop_skyway") {
    return (
      <div className="flex flex-col gap-1.5 mt-2">
        <MetricRow label="Bullet Speed"    value={`${metrics.bullet_speed_pct ?? 0}%`}
          accent={(metrics.bullet_speed_pct as number) > 70 ? "#00eeff" : undefined} />
        <MetricRow label="Armored Status"  value={String(metrics.armored_status ?? "IDLING")}
          accent={metrics.armored_status === "LAUNCHING" ? "#ffd700" :
                  metrics.armored_status === "ACTIVE"    ? "#cc9900" : undefined} />
        <MetricRow label="BTC Dominance"   value={`${metrics.btc_dominance_pct ?? 0}%`}
          accent={(metrics.btc_dominance_pct as number) > 55 ? "#ffd700" : undefined} />
        <MetricRow label="Tracks Active"   value={`${metrics.tracks_active ?? 0}/2`} />
      </div>
    );
  }
  return null;
}

// ── Scene Card ────────────────────────────────────────────────────────────────

function SceneCard({ id, scene }: { id: string; scene: SceneState }) {
  const Preview = PREVIEW_COMPONENTS[id];
  const [hover, setHover] = useState(false);

  return (
    <div
      className="relative flex flex-col rounded-lg border overflow-hidden transition-all duration-300"
      style={{
        borderColor: hover ? scene.theme_color + "99" : scene.theme_color + "33",
        backgroundColor: "var(--t-panel)",
        boxShadow: hover ? `0 0 24px ${scene.theme_color}22` : "none",
      }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      {/* Scene header */}
      <div className="flex items-center justify-between px-3 py-2 border-b"
        style={{ borderColor: scene.theme_color + "33" }}>
        <div className="flex items-center gap-2">
          <span className="text-base">{scene.emoji}</span>
          <div>
            <div className="font-mono text-[12px] font-bold tracking-wider"
              style={{ color: scene.theme_color }}>
              {scene.title.toUpperCase()}
            </div>
            <div className="font-mono text-[10px]" style={{ color: "var(--t-muted)" }}>
              {scene.description}
            </div>
          </div>
        </div>
        <div className="flex flex-col items-end gap-0.5">
          <div className="flex items-center gap-1">
            <div className="w-1.5 h-1.5 rounded-full"
              style={{
                backgroundColor: scene.built ? "#00ff88" : "#ff6600",
                boxShadow: `0 0 4px ${scene.built ? "#00ff88" : "#ff6600"}`,
              }}
            />
            <span className="font-mono text-[10px]" style={{ color: "var(--t-muted)" }}>
              {scene.built ? "USD BUILT" : "METRICS ONLY"}
            </span>
          </div>
        </div>
      </div>

      {/* Animated preview */}
      <div className="relative overflow-hidden" style={{ height: 140, backgroundColor: "#050508" }}>
        {Preview && <Preview metrics={scene.metrics} />}
        {/* Corner decoration */}
        <div className="absolute top-1 right-1 font-mono text-[9px]"
          style={{ color: scene.theme_color, opacity: 0.5 }}>
          USD·3D
        </div>
      </div>

      {/* Metrics */}
      <div className="px-3 py-2 flex-1">
        <SceneMetrics id={id} metrics={scene.metrics} />
      </div>

      {/* File path */}
      {scene.file && (
        <div className="px-3 pb-2">
          <div className="font-mono text-[9px] truncate" style={{ color: "var(--t-muted)", opacity: 0.5 }}
            title={scene.file}>
            {scene.file.split(/[/\\]/).pop()}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Nucleus Status Bar ────────────────────────────────────────────────────────

function StatusBar({ status }: { status: EcosystemStatus | null }) {
  if (!status) return null;
  return (
    <div className="flex items-center gap-4 px-4 py-2 border rounded font-mono text-[11px]"
      style={{ borderColor: "var(--t-border)", backgroundColor: "var(--t-panel)" }}>
      <div className="flex items-center gap-1.5">
        <div className="w-2 h-2 rounded-full"
          style={{ backgroundColor: status.usd_ok ? "#00ff88" : "#ff6600",
                   boxShadow: `0 0 4px ${status.usd_ok ? "#00ff88" : "#ff6600"}` }} />
        <span style={{ color: status.usd_ok ? "#00ff88" : "#ff6600" }}>
          {status.usd_ok ? "usd-core ACTIVE" : "usd-core NOT INSTALLED"}
        </span>
      </div>
      <div className="w-px h-4" style={{ backgroundColor: "var(--t-border)" }} />
      <div className="flex items-center gap-1.5">
        <div className="w-2 h-2 rounded-full"
          style={{ backgroundColor: status.nucleus_ok ? "#00ff88" : "#555",
                   boxShadow: status.nucleus_ok ? "0 0 4px #00ff88" : "none" }} />
        <span style={{ color: status.nucleus_ok ? "#00ff88" : "var(--t-muted)" }}>
          Nucleus {status.nucleus_ok ? "CONNECTED" : "OFFLINE"}
        </span>
      </div>
      <div className="w-px h-4" style={{ backgroundColor: "var(--t-border)" }} />
      <span style={{ color: "var(--t-muted)" }}>
        Last update:{" "}
        <span style={{ color: "var(--t-green)" }}>
          {status.last_update_ts ? timeSince(status.last_update_ts) : "waiting…"}
        </span>
      </span>
      {status.hub_file && (
        <>
          <div className="w-px h-4" style={{ backgroundColor: "var(--t-border)" }} />
          <span style={{ color: "var(--t-muted)" }} title={status.hub_file}>
            Hub: <span style={{ color: "var(--t-green)" }}>
              {status.hub_file.split(/[/\\]/).pop()}
            </span>
          </span>
        </>
      )}
    </div>
  );
}

// ── Setup Instructions ────────────────────────────────────────────────────────

function SetupGuide({ usdOk, nucleusOk }: { usdOk: boolean; nucleusOk: boolean }) {
  const steps = [
    {
      done: true,
      label: "Backend service running",
      detail: "Omniverse bridge worker active",
    },
    {
      done: usdOk,
      label: "Install usd-core",
      detail: "pip install usd-core",
    },
    {
      done: nucleusOk,
      label: "Connect Nucleus server",
      detail: "omniverse://localhost (port 3009)",
    },
    {
      done: false,
      label: "Open ecosystem_hub.usd in Omniverse Create",
      detail: "File → Open → select hub file from backend folder",
    },
  ];

  return (
    <div className="border rounded p-4"
      style={{ borderColor: "var(--t-border)", backgroundColor: "var(--t-panel)" }}>
      <div className="font-mono text-[11px] font-bold tracking-widest mb-3"
        style={{ color: "var(--t-muted)" }}>
        OMNIVERSE SETUP
      </div>
      <div className="flex flex-col gap-2">
        {steps.map((s, i) => (
          <div key={i} className="flex items-start gap-2">
            <div className="mt-0.5 w-4 h-4 rounded-full flex items-center justify-center shrink-0 text-[10px] font-bold"
              style={{
                backgroundColor: s.done ? "#00ff8820" : "#55330020",
                border: `1px solid ${s.done ? "#00ff88" : "#ff6600"}`,
                color: s.done ? "#00ff88" : "#ff6600",
              }}>
              {s.done ? "✓" : i + 1}
            </div>
            <div>
              <div className="font-mono text-[11px]"
                style={{ color: s.done ? "var(--t-green)" : "var(--t-muted)" }}>
                {s.label}
              </div>
              <div className="font-mono text-[10px] opacity-60" style={{ color: "var(--t-muted)" }}>
                {s.detail}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Data Flow Map ─────────────────────────────────────────────────────────────

function DataFlowMap() {
  const flows = [
    { src: "CoinGecko",       dst: "DePIN Grid",          metric: "24h volume",     color: "#0088ff" },
    { src: "Binance",         dst: "DePIN Grid",          metric: "price feeds",    color: "#0088ff" },
    { src: "Arbitrage Eng.",  dst: "MEV Arena",           metric: "arb opps",       color: "#ffd700" },
    { src: "Market Regime",   dst: "MEV Arena",           metric: "bull/bear mode", color: "#ffd700" },
    { src: "Price Data",      dst: "Liq. Maelstrom",      metric: "bear coin %",    color: "#cc1122" },
    { src: "Whale Tracker",   dst: "DePIN Grid",          metric: "distrib. heat",  color: "#0055cc" },
    { src: "Arbitrage Eng.",  dst: "Interop Skyway",      metric: "best profit %",  color: "#00ccff" },
    { src: "Price Data",      dst: "Interop Skyway",      metric: "BTC dominance",  color: "#ffd700" },
  ];

  return (
    <div className="border rounded p-4"
      style={{ borderColor: "var(--t-border)", backgroundColor: "var(--t-panel)" }}>
      <div className="font-mono text-[11px] font-bold tracking-widest mb-3"
        style={{ color: "var(--t-muted)" }}>
        DATA FLOWS  ·  SIGNAL BUS → SCENES
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {flows.map((f, i) => (
          <div key={i} className="flex items-center gap-2 text-[10px] font-mono">
            <span style={{ color: "var(--t-muted)" }}>{f.src}</span>
            <span style={{ color: f.color, flexShrink: 0 }}>→</span>
            <span style={{ color: f.color, fontWeight: 700 }}>{f.dst}</span>
            <span style={{ color: "var(--t-muted)", opacity: 0.6 }}>[{f.metric}]</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

const SCENE_ORDER = ["mev_arena", "depin_grid", "liquidation_vortex", "interop_skyway"];

export function OmniversePage() {
  const navigate  = useNavigate();
  const [status,  setStatus]  = useState<EcosystemStatus | null>(null);
  const [error,   setError]   = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [countdown, setCountdown] = useState(5);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const timerRef    = useRef<ReturnType<typeof setInterval> | null>(null);

  const refresh = async () => {
    try {
      const r = await fetch("/api/omniverse/status");
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      setStatus(await r.json());
      setError(null);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh();
    intervalRef.current = setInterval(() => {
      refresh();
      setCountdown(5);
    }, 5000);
    timerRef.current = setInterval(() => setCountdown((c) => Math.max(0, c - 1)), 1000);
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
      if (timerRef.current)    clearInterval(timerRef.current);
    };
  }, []);

  return (
    <div className="flex flex-col h-screen overflow-hidden" style={{ backgroundColor: "var(--t-bg)" }}>
      {/* Header */}
      <header className="flex items-center justify-between px-6 py-3 border-b shrink-0"
        style={{ borderColor: "var(--t-border)", backgroundColor: "var(--t-panel)" }}>
        <div>
          <div className="font-mono font-bold text-sm tracking-widest" style={{ color: "#8855ff" }}>
            ⬡ OMNIVERSE ECOSYSTEM
          </div>
          <div className="font-mono text-[11px] tracking-widest" style={{ color: "var(--t-muted)" }}>
            4-SCENE USD ECOSYSTEM · DATA-DRIVEN 3D VISUALIZATION
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono text-[11px]" style={{ color: "var(--t-muted)" }}>
            refresh in {countdown}s
          </span>
          <button
            onClick={() => { refresh(); setCountdown(5); }}
            className="px-3 py-1 rounded border font-mono text-[11px] tracking-wider"
            style={{ borderColor: "#8855ff55", color: "#8855ff", backgroundColor: "#8855ff11" }}
          >
            ↺ REFRESH
          </button>
          <button
            onClick={() => navigate("/")}
            className="px-3 py-1 rounded border font-mono text-[11px] tracking-wider"
            style={{ borderColor: "var(--t-border)", color: "var(--t-muted)" }}
          >
            ← HOME
          </button>
        </div>
      </header>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4">
        {loading && !status && (
          <div className="flex items-center justify-center h-64">
            <div className="font-mono text-sm" style={{ color: "var(--t-muted)" }}>
              Loading ecosystem state…
            </div>
          </div>
        )}

        {error && (
          <div className="border rounded p-6 text-center mb-4"
            style={{ borderColor: "#ff333344", backgroundColor: "#ff111108" }}>
            <div className="font-mono text-sm mb-2" style={{ color: "#ff5555" }}>
              Cannot reach /api/omniverse/status
            </div>
            <div className="font-mono text-[11px]" style={{ color: "var(--t-muted)" }}>
              {error} — Is the backend running? Try start.bat
            </div>
          </div>
        )}

        {status && (
          <div className="flex flex-col gap-4">
            {/* Status bar */}
            <StatusBar status={status} />

            {/* 2×2 Scene grid */}
            <div className="grid grid-cols-2 gap-4">
              {SCENE_ORDER.map((id) => {
                const scene = status.scenes[id];
                if (!scene) return null;
                return <SceneCard key={id} id={id} scene={scene} />;
              })}
            </div>

            {/* Bottom info row */}
            <div className="grid grid-cols-2 gap-4">
              <DataFlowMap />
              <SetupGuide usdOk={status.usd_ok} nucleusOk={status.nucleus_ok} />
            </div>

            {/* Prompts accordion */}
            <div className="border rounded p-4"
              style={{ borderColor: "var(--t-border)", backgroundColor: "var(--t-panel)" }}>
              <div className="font-mono text-[11px] font-bold tracking-widest mb-3"
                style={{ color: "var(--t-muted)" }}>
                CINEMATIC PROMPTS  ·  USE IN MIDJOURNEY / DALL·E / STABLE DIFFUSION
              </div>
              <div className="grid grid-cols-2 gap-3">
                {SCENE_ORDER.map((id) => {
                  const scene = status.scenes[id];
                  if (!scene || !scene.prompt) return null;
                  return (
                    <div key={id} className="rounded p-3 border"
                      style={{ borderColor: scene.theme_color + "33",
                               backgroundColor: scene.theme_color + "06" }}>
                      <div className="font-mono text-[10px] font-bold mb-1"
                        style={{ color: scene.theme_color }}>
                        {scene.emoji} {scene.title.toUpperCase()}
                      </div>
                      <div className="font-mono text-[10px] leading-relaxed"
                        style={{ color: "var(--t-muted)" }}>
                        {scene.prompt}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
