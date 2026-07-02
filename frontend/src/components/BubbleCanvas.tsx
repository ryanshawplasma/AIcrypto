import {
  useEffect,
  useRef,
  useState,
  useCallback,
  type MouseEvent,
} from "react";
import {
  forceSimulation,
  forceCenter,
  forceManyBody,
  forceCollide,
  forceX,
  forceY,
  type SimulationNodeDatum,
} from "d3-force";
import { useTheme } from "../lib/theme";
import type { PriceEntry, HypeStats, AISignal, WhaleStat, PortfolioHolding } from "../lib/types";

export type SortMode = "volume" | "sentiment" | "whale" | "arb_yield" | "max_pain";

export interface BubbleNode extends SimulationNodeDatum {
  id: string;
  symbol: string;
  price: number;
  change_24h: number;
  volume_24h: number;
  rank: number;
  sentiment: "bullish" | "bearish" | "neutral";
  confidence: number;
  velocity: number;
  acceleration: number;
  whale_status: "accumulating" | "distributing" | "neutral";
  concentration_index: number;
  whale_data: WhaleStat | null;
  radius: number;
}

interface Props {
  prices: PriceEntry[];
  signals: AISignal[];
  hypeStats: HypeStats[];
  whaleStats: WhaleStat[];
  onSelectNode: (node: BubbleNode) => void;
  portfolioHoldings?: PortfolioHolding[] | null;
  portfolioName?: string | null;
  arbMap?: Record<string, number>;      // ticker → net profit %
  maxPainMap?: Record<string, number>;  // currency → max pain price (BTC/ETH)
}

const OPTIONS_ASSETS = new Set(["BTC", "ETH"]);

function logScale(v: number, min: number, max: number, outMin: number, outMax: number): number {
  if (max <= min) return (outMin + outMax) / 2;
  const lv = Math.log(Math.max(v, 1));
  const lmin = Math.log(Math.max(min, 1));
  const lmax = Math.log(Math.max(max, 1));
  const t = lmax > lmin ? (lv - lmin) / (lmax - lmin) : 0.5;
  return outMin + t * (outMax - outMin);
}

function buildNodes(
  prices: PriceEntry[],
  signals: AISignal[],
  hypeStats: HypeStats[],
  whaleStats: WhaleStat[],
  w: number,
  h: number,
  existing: Map<string, { x?: number; y?: number; vx?: number; vy?: number }>,
  holdingMap?: Map<string, PortfolioHolding> | null
): BubbleNode[] {
  const sigMap = new Map<string, AISignal>();
  for (const s of signals) sigMap.set(s.ticker, s);
  const hyMap = new Map<string, HypeStats>();
  for (const hy of hypeStats) hyMap.set(hy.ticker, hy);
  const whMap = new Map<string, WhaleStat>();
  for (const wh of whaleStats) whMap.set(wh.symbol, wh);

  const priceList = holdingMap
    ? prices.filter((p) => holdingMap.has(p.symbol))
    : prices.slice(0, 100);

  let minScale = 1, maxScale = 2;
  if (holdingMap) {
    const usdVals = priceList.map((p) => holdingMap.get(p.symbol)?.usd_value ?? 0).filter((v) => v > 0);
    minScale = Math.min(...usdVals, 1);
    maxScale = Math.max(...usdVals, 2);
  } else {
    const vols = priceList.map((p) => p.volume_24h ?? 0).filter((v) => v > 0);
    minScale = Math.min(...vols, 1);
    maxScale = Math.max(...vols, 2);
  }

  return priceList.map((p) => {
    const sym = p.symbol;
    const sig = sigMap.get(sym);
    const hy  = hyMap.get(sym);
    const wh  = whMap.get(sym);
    const pos = existing.get(sym);
    const holding = holdingMap?.get(sym);

    const scaleVal = holdingMap
      ? (holding?.usd_value ?? minScale)
      : (p.volume_24h ?? minScale);

    const radius = logScale(scaleVal, minScale, maxScale, 14, 68);

    return {
      id: sym, symbol: sym,
      price: p.price ?? 0,
      change_24h: p.change_24h ?? 0,
      volume_24h: p.volume_24h ?? 0,
      rank: p.rank ?? 99,
      sentiment: sig?.sentiment ?? "neutral",
      confidence: sig?.confidence ?? 0,
      velocity: hy?.velocity_per_min ?? 0,
      acceleration: hy?.acceleration ?? 0,
      whale_status: wh?.status ?? "neutral",
      concentration_index: wh?.concentration_index ?? 0,
      whale_data: wh ?? null,
      radius,
      x: pos?.x ?? w / 2 + (Math.random() - 0.5) * w * 0.6,
      y: pos?.y ?? h / 2 + (Math.random() - 0.5) * h * 0.6,
      vx: pos?.vx ?? 0,
      vy: pos?.vy ?? 0,
    } as BubbleNode;
  });
}

export function BubbleCanvas({
  prices, signals, hypeStats, whaleStats,
  onSelectNode, portfolioHoldings, portfolioName,
  arbMap = {}, maxPainMap = {},
}: Props) {
  const { colors, theme } = useTheme();
  const containerRef  = useRef<HTMLDivElement>(null);
  const canvasRef     = useRef<HTMLCanvasElement>(null);
  const simRef        = useRef<ReturnType<typeof forceSimulation<BubbleNode>> | null>(null);
  const nodesRef      = useRef<BubbleNode[]>([]);
  const dimsRef       = useRef({ w: 800, h: 600 });
  const hoveredIdRef  = useRef<string | null>(null);
  const sortModeRef   = useRef<SortMode>("volume");
  const colorsRef     = useRef(colors);
  const arbMapRef     = useRef<Record<string, number>>(arbMap);
  const maxPainMapRef = useRef<Record<string, number>>(maxPainMap);
  const animRef       = useRef<number>(0);

  const [sortMode,    setSortMode]    = useState<SortMode>("volume");
  const [hoveredNode, setHoveredNode] = useState<BubbleNode | null>(null);

  colorsRef.current    = colors;
  arbMapRef.current    = arbMap;
  maxPainMapRef.current = maxPainMap;

  // ─── Render frame ──────────────────────────────────────────────────────────
  const renderFrame = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const { w, h } = dimsRef.current;
    ctx.clearRect(0, 0, w * dpr, h * dpr);

    const c   = colorsRef.current;
    const arb = arbMapRef.current;

    for (const node of nodesRef.current) {
      const nx      = (node.x ?? 0) * dpr;
      const ny      = (node.y ?? 0) * dpr;
      const nr      = node.radius * dpr;
      const hovered = hoveredIdRef.current === node.id;

      // ── Arbitrage neon-blue flash ring (outermost) ──
      const arbPct = arb[node.symbol];
      if (arbPct && arbPct > 0) {
        const pulse = (Math.sin(Date.now() / 220) + 1) * 0.5;
        ctx.save();
        ctx.strokeStyle = `rgba(0, 160, 255, ${0.45 + pulse * 0.55})`;
        ctx.lineWidth   = (2.5 + pulse * 2) * dpr;
        ctx.shadowColor = "#00A0FF";
        ctx.shadowBlur  = (18 + pulse * 22) * dpr;
        ctx.beginPath();
        ctx.arc(nx, ny, nr + (7 + pulse * 5) * dpr, 0, Math.PI * 2);
        ctx.stroke();
        // inner secondary ring
        ctx.strokeStyle = `rgba(100, 200, 255, ${0.2 + pulse * 0.25})`;
        ctx.lineWidth   = 1 * dpr;
        ctx.shadowBlur  = 6 * dpr;
        ctx.beginPath();
        ctx.arc(nx, ny, nr + 2 * dpr, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // ── Whale outer ring ──
      if (node.whale_status === "accumulating") {
        ctx.save();
        ctx.strokeStyle = c.whalAcc + "90";
        ctx.lineWidth   = 2.5 * dpr;
        ctx.setLineDash([5 * dpr, 3 * dpr]);
        ctx.shadowColor = c.whalAcc;
        ctx.shadowBlur  = 10 * dpr;
        ctx.beginPath();
        ctx.arc(nx, ny, nr + 5 * dpr, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (node.whale_status === "distributing") {
        ctx.save();
        ctx.strokeStyle = c.whalDist + "70";
        ctx.lineWidth   = 1.5 * dpr;
        ctx.setLineDash([2 * dpr, 5 * dpr]);
        ctx.beginPath();
        ctx.arc(nx, ny, nr + 4 * dpr, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // ── Glow shadow ──
      ctx.save();
      const glowColor =
        node.sentiment === "bullish" ? c.bull :
        node.sentiment === "bearish" ? c.bear : c.muted;

      ctx.shadowBlur  = hovered ? 30 * dpr : 12 * dpr;
      ctx.shadowColor = glowColor;

      // ── Bubble fill ──
      const grad = ctx.createRadialGradient(
        nx - nr * 0.28, ny - nr * 0.28, nr * 0.05,
        nx, ny, nr,
      );
      grad.addColorStop(0, glowColor + "55");
      grad.addColorStop(1, glowColor + "10");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(nx, ny, nr, 0, Math.PI * 2);
      ctx.fill();

      // ── Bubble border ──
      ctx.strokeStyle = hovered ? glowColor : glowColor + "c0";
      ctx.lineWidth   = (hovered ? 2 : 1) * dpr;
      ctx.shadowBlur  = 0;
      ctx.stroke();
      ctx.restore();

      // ── Symbol label ──
      const fontSize = Math.max(11, Math.min(node.radius * 0.52, 17));
      ctx.fillStyle  = "#ffffff";
      ctx.font       = `bold ${fontSize * dpr}px 'JetBrains Mono', 'Fira Code', monospace`;
      ctx.textAlign  = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(node.symbol, nx, ny - (node.radius > 22 ? 4 * dpr : 0));

      // ── Price change % ──
      if (node.radius > 20) {
        const pctStr = `${node.change_24h > 0 ? "+" : ""}${node.change_24h.toFixed(1)}%`;
        const pctSize = Math.max(9, Math.min(node.radius * 0.32, 12));
        ctx.fillStyle = node.change_24h >= 0 ? c.bull : c.bear;
        ctx.font      = `${pctSize * dpr}px monospace`;
        ctx.fillText(pctStr, nx, ny + node.radius * 0.45 * dpr);
      }

      // ── ARB yield label on bubble ──
      if (arbPct && arbPct > 0 && node.radius > 26) {
        ctx.fillStyle = "#00CCFF";
        ctx.font      = `bold ${9 * dpr}px monospace`;
        ctx.fillText(`⚡${arbPct.toFixed(2)}%`, nx, ny - node.radius * 0.72 * dpr);
      }
    }
  }, []);

  // ─── Continuous animation loop when arb data is present ───────────────────
  useEffect(() => {
    const hasArb = Object.keys(arbMap).length > 0;
    if (!hasArb) {
      cancelAnimationFrame(animRef.current);
      return;
    }
    const loop = () => {
      renderFrame();
      animRef.current = requestAnimationFrame(loop);
    };
    animRef.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(animRef.current);
  }, [arbMap, renderFrame]);

  // ─── Update simulation forces ──────────────────────────────────────────────
  const applyForces = useCallback((mode: SortMode) => {
    const sim = simRef.current;
    if (!sim) return;
    const { w, h } = dimsRef.current;

    sim.force("center", forceCenter(w / 2, h / 2).strength(0.04));
    sim.force("charge", forceManyBody<BubbleNode>().strength(-25));
    sim.force("collide", forceCollide<BubbleNode>().radius((n) => n.radius + 3).strength(0.85));

    if (mode === "sentiment") {
      sim.force("x", forceX<BubbleNode>((n) =>
        n.sentiment === "bullish" ? w * 0.27 :
        n.sentiment === "bearish" ? w * 0.73 : w * 0.5,
      ).strength(0.14));
      sim.force("y", forceY<BubbleNode>(h / 2).strength(0.04));
    } else if (mode === "whale") {
      sim.force("y", forceY<BubbleNode>((n) =>
        n.whale_status === "accumulating" ? h * 0.3 :
        n.whale_status === "distributing" ? h * 0.72 : h * 0.5,
      ).strength(0.14));
      sim.force("x", forceX<BubbleNode>(w / 2).strength(0.04));
    } else if (mode === "arb_yield") {
      // Arb-eligible bubbles float to the top, sorted by yield magnitude
      sim.force("y", forceY<BubbleNode>((n) => {
        const pct = arbMapRef.current[n.symbol] ?? 0;
        if (pct <= 0) return h * 0.65;
        // Higher yield → further up; scale between 0.1 and 0.35
        return h * Math.max(0.1, 0.35 - pct * 0.05);
      }).strength((n) => {
        const pct = arbMapRef.current[n.symbol] ?? 0;
        return pct > 0 ? 0.35 : 0.06;
      }));
      sim.force("x", forceX<BubbleNode>(w / 2).strength(0.05));
    } else if (mode === "max_pain") {
      // Options-eligible assets (BTC/ETH) cluster to center-top; others scatter
      sim.force("x", forceX<BubbleNode>((n) =>
        OPTIONS_ASSETS.has(n.symbol) ? w * 0.5 :
        n.rank % 2 === 0 ? w * 0.18 : w * 0.82,
      ).strength((n) => OPTIONS_ASSETS.has(n.symbol) ? 0.25 : 0.12));
      sim.force("y", forceY<BubbleNode>((n) =>
        OPTIONS_ASSETS.has(n.symbol) ? h * 0.35 : h * 0.62,
      ).strength((n) => OPTIONS_ASSETS.has(n.symbol) ? 0.25 : 0.08));
    } else {
      sim.force("x", null);
      sim.force("y", null);
    }

    sim.alpha(0.5).restart();
  }, []);

  // ─── Init / update simulation when data changes ────────────────────────────
  useEffect(() => {
    if (prices.length === 0) return;
    const { w, h } = dimsRef.current;

    const posMap = new Map(nodesRef.current.map((n) => [
      n.id, { x: n.x, y: n.y, vx: n.vx, vy: n.vy },
    ]));

    const holdingMap = portfolioHoldings
      ? new Map(portfolioHoldings.map((h) => [h.ticker, h]))
      : null;

    nodesRef.current = buildNodes(prices, signals, hypeStats, whaleStats, w, h, posMap, holdingMap);

    if (!simRef.current) {
      const sim = forceSimulation<BubbleNode>(nodesRef.current)
        .alphaDecay(0.012)
        .velocityDecay(0.35)
        .on("tick", renderFrame);
      simRef.current = sim;
      applyForces(sortModeRef.current);
    } else {
      simRef.current.nodes(nodesRef.current);
      simRef.current.alpha(0.3).restart();
    }
  }, [prices, signals, hypeStats, whaleStats, portfolioHoldings, renderFrame, applyForces]);

  // ─── Sort mode change ──────────────────────────────────────────────────────
  useEffect(() => {
    sortModeRef.current = sortMode;
    applyForces(sortMode);
  }, [sortMode, applyForces]);

  // ─── Re-render when theme changes ─────────────────────────────────────────
  useEffect(() => { renderFrame(); }, [theme, renderFrame]);

  // ─── Canvas resize ─────────────────────────────────────────────────────────
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const dpr = window.devicePixelRatio || 1;

    const observer = new ResizeObserver((entries) => {
      const { width, height } = entries[0].contentRect;
      dimsRef.current = { w: width, h: height };

      const canvas = canvasRef.current;
      if (canvas) {
        canvas.width  = width  * dpr;
        canvas.height = height * dpr;
        canvas.style.width  = `${width}px`;
        canvas.style.height = `${height}px`;
        const ctx = canvas.getContext("2d");
        if (ctx) ctx.scale(dpr, dpr);
      }

      if (simRef.current) {
        simRef.current.force("center", forceCenter(width / 2, height / 2).strength(0.04));
        applyForces(sortModeRef.current);
      }
    });

    observer.observe(container);
    return () => observer.disconnect();
  }, [applyForces]);

  // ─── Mouse interaction ─────────────────────────────────────────────────────
  const findNodeAt = (cx: number, cy: number): BubbleNode | null => {
    for (const n of nodesRef.current) {
      const dx = cx - (n.x ?? 0);
      const dy = cy - (n.y ?? 0);
      if (Math.sqrt(dx * dx + dy * dy) <= n.radius) return n;
    }
    return null;
  };

  const handleMouseMove = useCallback((e: MouseEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const node = findNodeAt(e.clientX - rect.left, e.clientY - rect.top);
    const newId = node?.id ?? null;
    if (newId !== hoveredIdRef.current) {
      hoveredIdRef.current = newId;
      setHoveredNode(node);
      canvasRef.current!.style.cursor = node ? "pointer" : "default";
      renderFrame();
    }
  }, [renderFrame]);

  const handleClick = useCallback((e: MouseEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const node = findNodeAt(e.clientX - rect.left, e.clientY - rect.top);
    if (node) onSelectNode(node);
  }, [onSelectNode]);

  const handleMouseLeave = useCallback(() => {
    hoveredIdRef.current = null;
    setHoveredNode(null);
    if (canvasRef.current) canvasRef.current.style.cursor = "default";
    renderFrame();
  }, [renderFrame]);

  // ─── Sort button config ────────────────────────────────────────────────────
  const SORT_BUTTONS: { id: SortMode; label: string; color?: string }[] = [
    { id: "volume",    label: portfolioHoldings ? "HOLDINGS VALUE" : "SOCIAL VOLUME" },
    { id: "sentiment", label: "AI SENTIMENT" },
    { id: "whale",     label: "WHALE FLOWS" },
    { id: "arb_yield", label: "⚡ ARB YIELD",  color: "#00A0FF" },
    { id: "max_pain",  label: "◆ MAX PAIN",    color: "#CC88FF" },
  ];

  // ─── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="cyber-panel flex flex-col h-full" style={{ backgroundColor: "var(--t-panel)" }}>
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-2 border-b" style={{ borderColor: "var(--t-border)" }}>
        <div className="font-mono text-[11px] tracking-widest" style={{ color: "var(--t-green)" }}>
          {portfolioHoldings
            ? `◎ ${portfolioName ?? "PORTFOLIO"} · ${nodesRef.current.length} HOLDINGS`
            : `◈ CRYPTO BUBBLES · ${prices.length} ASSETS`}
        </div>
        <div className="flex items-center gap-1 flex-wrap justify-end">
          {SORT_BUTTONS.map(({ id, label, color }) => {
            const active = sortMode === id;
            const ac     = color ?? "var(--t-green)";
            return (
              <button
                key={id}
                onClick={() => setSortMode(id)}
                className="px-2 py-0.5 font-mono text-[9px] tracking-widest rounded border transition-all duration-200"
                style={
                  active
                    ? { borderColor: ac, color: "var(--t-bg)", backgroundColor: ac }
                    : { borderColor: "var(--t-border)", color: color ?? "var(--t-muted)", backgroundColor: "transparent" }
                }
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Zone labels */}
      {(sortMode === "sentiment" || sortMode === "whale" || sortMode === "arb_yield" || sortMode === "max_pain") && (
        <div className="relative flex justify-between px-8 py-1 text-[9px] font-mono tracking-widest opacity-40 select-none pointer-events-none" style={{ color: "var(--t-text)" }}>
          {sortMode === "sentiment" && (
            <>
              <span style={{ color: "var(--t-bull)" }}>▲ BULLISH ZONE</span>
              <span style={{ color: "var(--t-muted)" }}>NEUTRAL</span>
              <span style={{ color: "var(--t-bear)" }}>▼ BEARISH ZONE</span>
            </>
          )}
          {sortMode === "whale" && (
            <div className="w-full flex flex-col gap-1">
              <span style={{ color: "var(--t-bull)" }}>▲ ACCUMULATING</span>
              <span style={{ color: "var(--t-muted)" }}>NEUTRAL</span>
              <div className="absolute bottom-1 left-8">
                <span style={{ color: "var(--t-bear)" }}>▼ DISTRIBUTING</span>
              </div>
            </div>
          )}
          {sortMode === "arb_yield" && (
            <>
              <span style={{ color: "#00CCFF" }}>⚡ ACTIVE ARB OPPORTUNITIES (TOP)</span>
              <span style={{ color: "var(--t-muted)" }}>NO ARB (BOTTOM)</span>
            </>
          )}
          {sortMode === "max_pain" && (
            <>
              <span style={{ color: "#CC88FF" }}>◆ OPTIONS ELIGIBLE (BTC/ETH) — CENTER</span>
              <span style={{ color: "var(--t-muted)" }}>PERIPHERY</span>
            </>
          )}
        </div>
      )}

      {/* Max Pain overlay labels */}
      {sortMode === "max_pain" && Object.keys(maxPainMap).length > 0 && (
        <div className="flex gap-4 px-4 pb-1 text-[9px] font-mono" style={{ color: "#CC88FF" }}>
          {Object.entries(maxPainMap).map(([cur, price]) => (
            <span key={cur}>
              {cur} MAX PAIN: <strong>${price.toLocaleString()}</strong>
            </span>
          ))}
        </div>
      )}

      {/* Canvas */}
      <div ref={containerRef} className="flex-1 relative bubble-canvas-bg overflow-hidden">
        <canvas
          ref={canvasRef}
          onMouseMove={handleMouseMove}
          onClick={handleClick}
          onMouseLeave={handleMouseLeave}
          className="absolute inset-0"
        />

        {/* Hover tooltip */}
        {hoveredNode && (
          <div
            className="absolute pointer-events-none z-20 rounded border px-2 py-1.5 font-mono text-[10px] shadow-xl"
            style={{
              left: `${(hoveredNode.x ?? 0) + hoveredNode.radius + 8}px`,
              top:  `${(hoveredNode.y ?? 0) - 20}px`,
              backgroundColor: "var(--t-panel)",
              borderColor: "var(--t-border)",
              color: "var(--t-text)",
              maxWidth: "180px",
            }}
          >
            <div className="font-bold" style={{ color: "var(--t-green)" }}>{hoveredNode.symbol}</div>
            <div>${hoveredNode.price.toLocaleString(undefined, { maximumFractionDigits: 4 })}</div>
            <div style={{ color: hoveredNode.change_24h >= 0 ? colors.bull : colors.bear }}>
              {hoveredNode.change_24h >= 0 ? "+" : ""}{hoveredNode.change_24h.toFixed(2)}%
            </div>
            {hoveredNode.whale_status !== "neutral" && (
              <div style={{ color: hoveredNode.whale_status === "accumulating" ? colors.whalAcc : colors.whalDist }}>
                🐋 {hoveredNode.whale_status.toUpperCase()}
              </div>
            )}
            {(arbMap[hoveredNode.symbol] ?? 0) > 0 && (
              <div style={{ color: "#00CCFF", fontWeight: 700 }}>
                ⚡ ARB +{arbMap[hoveredNode.symbol].toFixed(3)}% NET
              </div>
            )}
            <div className="mt-1 opacity-50 text-[8px]">Click to inspect</div>
          </div>
        )}

        {/* Legend */}
        <div
          className="absolute bottom-3 right-3 flex flex-col gap-1 text-[8px] font-mono opacity-60"
          style={{ color: "var(--t-text)" }}
        >
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-full inline-block" style={{ background: colors.bull + "60", border: `1px solid ${colors.bull}` }} />
            BULLISH
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-full inline-block" style={{ background: colors.bear + "60", border: `1px solid ${colors.bear}` }} />
            BEARISH
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-full inline-block" style={{ background: colors.neutral + "60", border: `1px solid ${colors.neutral}` }} />
            NEUTRAL
          </div>
          <div className="flex items-center gap-1.5 mt-1">
            <span className="w-3 h-0.5 inline-block" style={{ background: colors.whalAcc, boxShadow: `0 0 4px ${colors.whalAcc}` }} />
            WHALE ACCUM.
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 inline-block border-dashed border-t-2" style={{ borderColor: colors.whalDist }} />
            WHALE DIST.
          </div>
          <div className="flex items-center gap-1.5 mt-1">
            <span className="w-3 h-3 rounded-full inline-block" style={{ border: "2px solid #00A0FF", boxShadow: "0 0 6px #00A0FF" }} />
            ARB ACTIVE
          </div>
        </div>
      </div>
    </div>
  );
}
