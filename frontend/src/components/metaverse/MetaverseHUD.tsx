import { useEffect, useRef } from 'react'
import type { CoinData } from '../../hooks/useMetaverseData'

// ─── Mini-map ─────────────────────────────────────────────────────────────────

// World bounds used for minimap projection
const MAP_X_MIN = -90
const MAP_X_MAX =  90
const MAP_Z_MIN = -40
const MAP_Z_MAX =  50

const MAP_W = 160
const MAP_H = 100

function worldToMap(wx: number, wz: number): [number, number] {
  const mx = ((wx - MAP_X_MIN) / (MAP_X_MAX - MAP_X_MIN)) * MAP_W
  const my = ((wz - MAP_Z_MIN) / (MAP_Z_MAX - MAP_Z_MIN)) * MAP_H
  return [mx, my]
}

function MiniMap({ playerX, playerZ }: { playerX: number; playerZ: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const c = canvasRef.current
    if (!c) return
    const ctx = c.getContext('2d')
    if (!ctx) return

    ctx.clearRect(0, 0, MAP_W, MAP_H)

    // Background
    ctx.fillStyle = 'rgba(2,0,16,0.88)'
    ctx.fillRect(0, 0, MAP_W, MAP_H)

    // Grid lines
    ctx.strokeStyle = '#1a2a5a'
    ctx.lineWidth = 0.5
    for (let x = 0; x < MAP_W; x += 20) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, MAP_H); ctx.stroke()
    }
    for (let y = 0; y < MAP_H; y += 20) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(MAP_W, y); ctx.stroke()
    }

    // Zone 1 — Canyon (center)
    const [z1x, z1y] = worldToMap(0, -12)
    ctx.fillStyle = 'rgba(59,158,255,0.2)'
    ctx.strokeStyle = '#3b9eff'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.rect(z1x - 10, z1y - 14, 20, 28)
    ctx.fill(); ctx.stroke()
    ctx.fillStyle = '#3b9eff'
    ctx.font = 'bold 7px monospace'
    ctx.fillText('Z1', z1x - 4, z1y + 4)

    // Zone 2 — Orchard (left)
    const [z2x, z2y] = worldToMap(-60, 0)
    ctx.fillStyle = 'rgba(163,113,247,0.2)'
    ctx.strokeStyle = '#a371f7'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.arc(z2x, z2y, 14, 0, Math.PI * 2)
    ctx.fill(); ctx.stroke()
    ctx.fillStyle = '#a371f7'
    ctx.fillText('Z2', z2x - 4, z2y + 4)

    // Zone 3 — Citadel (right)
    const [z3x, z3y] = worldToMap(60, 0)
    ctx.fillStyle = 'rgba(240,180,41,0.2)'
    ctx.strokeStyle = '#f0b429'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.rect(z3x - 10, z3y - 10, 20, 20)
    ctx.fill(); ctx.stroke()
    ctx.fillStyle = '#f0b429'
    ctx.fillText('Z3', z3x - 4, z3y + 4)

    // Player dot
    const [px, py] = worldToMap(playerX, playerZ)
    ctx.fillStyle = '#ffffff'
    ctx.shadowColor = '#ffffff'
    ctx.shadowBlur = 8
    ctx.beginPath()
    ctx.arc(
      Math.max(4, Math.min(MAP_W - 4, px)),
      Math.max(4, Math.min(MAP_H - 4, py)),
      3, 0, Math.PI * 2
    )
    ctx.fill()
    ctx.shadowBlur = 0

    // Border
    ctx.strokeStyle = '#2244ff'
    ctx.lineWidth = 1
    ctx.strokeRect(0, 0, MAP_W, MAP_H)
  }, [playerX, playerZ])

  return (
    <canvas
      ref={canvasRef}
      width={MAP_W}
      height={MAP_H}
      style={{ display: 'block', imageRendering: 'pixelated' }}
    />
  )
}

// ─── Price Ticker ─────────────────────────────────────────────────────────────

function PriceTicker({ spotPrice, coins }: { spotPrice: number; coins: CoinData[] }) {
  const top3 = coins.slice(0, 3)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-end' }}>
      {top3.map((c) => {
        const isBull = c.change_24h >= 0
        return (
          <div key={c.symbol} style={{
            fontFamily: 'monospace', fontSize: 12, fontWeight: 700,
            display: 'flex', gap: 6, alignItems: 'center',
            backgroundColor: 'rgba(0,0,0,0.7)',
            padding: '3px 8px', borderRadius: 4,
            border: '1px solid #1a2a5a',
          }}>
            <span style={{ color: '#7799cc' }}>{c.symbol}</span>
            <span style={{ color: '#ffffff' }}>
              ${c.price >= 1000
                ? c.price.toLocaleString(undefined, { maximumFractionDigits: 0 })
                : c.price.toFixed(2)}
            </span>
            <span style={{ color: isBull ? '#22ff88' : '#ff4444' }}>
              {isBull ? '▲' : '▼'}{Math.abs(c.change_24h).toFixed(1)}%
            </span>
          </div>
        )
      })}
    </div>
  )
}

// ─── Crosshair ───────────────────────────────────────────────────────────────

function Crosshair() {
  const S = 10
  const T = 1.5
  const G = 4
  const c = '#ffffff'

  return (
    <div style={{ position: 'relative', width: S * 2 + G * 2, height: S * 2 + G * 2 }}>
      {/* Horizontal */}
      <div style={{ position: 'absolute', left: 0, top: S + G - T / 2, width: S, height: T, backgroundColor: c }} />
      <div style={{ position: 'absolute', right: 0, top: S + G - T / 2, width: S, height: T, backgroundColor: c }} />
      {/* Vertical */}
      <div style={{ position: 'absolute', top: 0, left: S + G - T / 2, width: T, height: S, backgroundColor: c }} />
      <div style={{ position: 'absolute', bottom: 0, left: S + G - T / 2, width: T, height: S, backgroundColor: c }} />
    </div>
  )
}

// ─── Enter overlay ────────────────────────────────────────────────────────────

function EnterOverlay({ onClick }: { onClick: () => void }) {
  return (
    <div
      onClick={onClick}
      style={{
        position: 'absolute', inset: 0,
        display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center',
        backgroundColor: 'rgba(1,0,14,0.82)',
        cursor: 'pointer', userSelect: 'none', zIndex: 20,
      }}
    >
      <div style={{
        fontFamily: 'monospace', fontSize: 28, fontWeight: 900,
        letterSpacing: '0.3em',
        background: 'linear-gradient(135deg,#a371f7,#f0b429,#00ccff)',
        WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent',
        marginBottom: 16,
      }}>
        AETHER LEDGER
      </div>
      <div style={{
        fontFamily: 'monospace', fontSize: 12,
        color: '#7799cc', letterSpacing: '0.2em', marginBottom: 40,
      }}>
        CRYPTO METAVERSE · THREE ZONES · LIVE DATA
      </div>
      <div style={{
        fontFamily: 'monospace', fontSize: 14, fontWeight: 700,
        color: '#ffffff', letterSpacing: '0.15em',
        border: '1px solid #3b9eff',
        padding: '10px 28px', borderRadius: 6,
        backgroundColor: 'rgba(59,158,255,0.15)',
        boxShadow: '0 0 24px #3b9eff55',
        animation: 'pulseBorder 2s ease-in-out infinite',
      }}>
        ▶ CLICK TO ENTER
      </div>
      <div style={{
        marginTop: 40, fontFamily: 'monospace', fontSize: 11,
        color: '#445566', textAlign: 'center', lineHeight: 1.8,
      }}>
        WASD · MOVE &nbsp;&nbsp; MOUSE · LOOK &nbsp;&nbsp; SHIFT · SPRINT &nbsp;&nbsp; E · FLY UP &nbsp;&nbsp; ESC · EXIT
      </div>
    </div>
  )
}

// ─── HUD ─────────────────────────────────────────────────────────────────────

interface Props {
  locked:     boolean
  zone:       string
  spotPrice:  number
  coins:      CoinData[]
  playerPos:  [number, number]
  regime:     string
}

const ZONE_COLORS: Record<string, string> = {
  'LIQUIDITY CHASM': '#3b9eff',
  'YIELD ORCHARD':   '#a371f7',
  'DAO CITADEL':     '#f0b429',
}

export function MetaverseHUD({ locked, zone, spotPrice, coins, playerPos, regime }: Props) {
  const zColor = ZONE_COLORS[zone] ?? '#ffffff'

  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 10 }}>
      {/* Enter overlay when not locked */}
      {!locked && (
        <div style={{ pointerEvents: 'all' }}>
          <EnterOverlay onClick={() => document.body.requestPointerLock()} />
        </div>
      )}

      {locked && (
        <>
          {/* Crosshair */}
          <div style={{
            position: 'absolute', top: '50%', left: '50%',
            transform: 'translate(-50%, -50%)',
          }}>
            <Crosshair />
          </div>

          {/* Top-left: zone indicator */}
          <div style={{
            position: 'absolute', top: 16, left: 16,
            fontFamily: 'monospace',
          }}>
            <div style={{
              fontSize: 10, letterSpacing: '0.2em', color: '#445566', marginBottom: 4,
            }}>
              CURRENT ZONE
            </div>
            <div style={{
              fontSize: 16, fontWeight: 900, letterSpacing: '0.12em',
              color: zColor, textShadow: `0 0 16px ${zColor}`,
            }}>
              ◈ {zone}
            </div>
            <div style={{ fontSize: 10, color: '#445566', marginTop: 4, letterSpacing: '0.1em' }}>
              {regime.replace(/_/g, ' ')}
            </div>
          </div>

          {/* Top-right: price ticker */}
          <div style={{ position: 'absolute', top: 16, right: 16 }}>
            <PriceTicker spotPrice={spotPrice} coins={coins} />
          </div>

          {/* Bottom-right: minimap */}
          <div style={{
            position: 'absolute', bottom: 16, right: 16,
            border: '1px solid #1a2a5a',
            borderRadius: 4, overflow: 'hidden',
          }}>
            <div style={{
              fontFamily: 'monospace', fontSize: 9, letterSpacing: '0.15em',
              color: '#2244aa', padding: '2px 6px',
              backgroundColor: 'rgba(0,0,12,0.9)',
            }}>
              AETHER MAP
            </div>
            <MiniMap playerX={playerPos[0]} playerZ={playerPos[1]} />
          </div>

          {/* Bottom-left: controls hint */}
          <div style={{
            position: 'absolute', bottom: 16, left: 16,
            fontFamily: 'monospace', fontSize: 10,
            color: '#334455', lineHeight: 1.9, letterSpacing: '0.08em',
            backgroundColor: 'rgba(0,0,0,0.55)',
            padding: '6px 12px', borderRadius: 4,
            border: '1px solid #1a2233',
          }}>
            <div><span style={{ color: '#5588aa' }}>WASD</span> · Move</div>
            <div><span style={{ color: '#5588aa' }}>SHIFT</span> · Sprint</div>
            <div><span style={{ color: '#5588aa' }}>E / Q</span> · Fly Up / Down</div>
            <div><span style={{ color: '#5588aa' }}>ESC</span> · Release cursor</div>
          </div>
        </>
      )}
    </div>
  )
}
