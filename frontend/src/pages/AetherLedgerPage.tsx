import { useNavigate } from 'react-router-dom'
import { MetaverseWorld } from '../components/metaverse/MetaverseWorld'

export function AetherLedgerPage() {
  const navigate = useNavigate()

  return (
    <div style={{ width: '100vw', height: '100vh', overflow: 'hidden', position: 'relative', backgroundColor: '#020010' }}>
      {/* Full-screen 3D world */}
      <MetaverseWorld />

      {/* Persistent nav overlay — top-left corner, doesn't interfere with pointer lock */}
      <div style={{
        position: 'absolute', top: 0, left: 0,
        display: 'flex', alignItems: 'center', gap: 8,
        padding: '10px 14px',
        background: 'linear-gradient(to bottom, rgba(2,0,16,0.85), transparent)',
        pointerEvents: 'none',
        zIndex: 30,
      }}>
        <div style={{
          fontFamily: 'monospace', fontSize: 11, fontWeight: 900,
          letterSpacing: '0.2em', color: '#a371f7',
          textShadow: '0 0 12px #a371f7',
        }}>
          ◈ AETHER LEDGER
        </div>
        <div style={{ width: 1, height: 14, backgroundColor: '#2a1a4a' }} />
        <div style={{
          fontFamily: 'monospace', fontSize: 10,
          color: '#334466', letterSpacing: '0.15em',
        }}>
          CRYPTO METAVERSE
        </div>
      </div>

      {/* Back button — always clickable via pointer-events */}
      <button
        onClick={() => navigate('/')}
        style={{
          position: 'absolute', top: 10, right: 10,
          fontFamily: 'monospace', fontSize: 11,
          color: '#334466', backgroundColor: 'rgba(0,0,12,0.75)',
          border: '1px solid #1a2a5a', borderRadius: 4,
          padding: '5px 12px', cursor: 'pointer',
          letterSpacing: '0.1em',
          zIndex: 30, pointerEvents: 'all',
          transition: 'color 0.2s',
        }}
        onMouseEnter={(e) => (e.currentTarget.style.color = '#7799cc')}
        onMouseLeave={(e) => (e.currentTarget.style.color = '#334466')}
      >
        ← HUB
      </button>
    </div>
  )
}
