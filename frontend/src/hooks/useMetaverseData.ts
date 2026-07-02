import { useState, useEffect } from 'react'

export interface OrderLevel {
  price: number
  volume: number
  side: 'bid' | 'ask'
  isMegaWhale: boolean
}

export interface CoinData {
  symbol: string
  price: number
  change_24h: number
  volume_24h: number
  rank: number
}

export interface MetaverseData {
  spotPrice: number
  refPrice: number
  orderBook: OrderLevel[]
  coins: CoinData[]
  regime: string
  volatility: number
  whaleCount: number
}

const DEMO_COINS: CoinData[] = [
  { symbol: 'BTC',   price: 67000, change_24h:  2.1, volume_24h: 28e9,  rank: 1 },
  { symbol: 'ETH',   price:  3500, change_24h:  3.4, volume_24h: 15e9,  rank: 2 },
  { symbol: 'SOL',   price:   180, change_24h:  8.2, volume_24h:  4e9,  rank: 3 },
  { symbol: 'BNB',   price:   600, change_24h: -1.5, volume_24h:  3e9,  rank: 4 },
  { symbol: 'AVAX',  price:    42, change_24h:  5.7, volume_24h:  2e9,  rank: 5 },
  { symbol: 'MATIC', price:   0.9, change_24h: -3.2, volume_24h: 1.5e9, rank: 6 },
  { symbol: 'LINK',  price:    18, change_24h:  4.1, volume_24h:  1e9,  rank: 7 },
  { symbol: 'UNI',   price:    12, change_24h: -0.8, volume_24h: 0.8e9, rank: 8 },
]

function buildOrderBook(refPrice: number, jitter = 0): OrderLevel[] {
  const tick = refPrice * 0.0005
  const levels: OrderLevel[] = []
  for (let i = 1; i <= 12; i++) {
    const base = 5_000_000 * Math.exp(-0.3 * i)
    const n    = 1 + jitter * (Math.random() - 0.5) * 0.4
    const bVol = base * n
    const aVol = base * 0.9 * n
    levels.push({ price: refPrice - tick * i, volume: bVol, side: 'bid', isMegaWhale: bVol > 2_000_000 })
    levels.push({ price: refPrice + tick * i, volume: aVol, side: 'ask', isMegaWhale: aVol > 2_000_000 })
  }
  return levels
}

export function useMetaverseData(): MetaverseData {
  const [data, setData] = useState<MetaverseData>({
    spotPrice:  67_000,
    refPrice:   67_000,
    orderBook:  buildOrderBook(67_000),
    coins:      DEMO_COINS,
    regime:     'BULL_BREAKOUT',
    volatility: 15,
    whaleCount: 3,
  })

  useEffect(() => {
    const url = `ws://${window.location.host}/ws`
    let ws: WebSocket | null = null
    let retry: ReturnType<typeof setTimeout>
    let refPrice = 67_000

    function connect() {
      try {
        ws = new WebSocket(url)

        ws.onmessage = (e) => {
          try {
            const { topic, data: d } = JSON.parse(e.data as string)

            if (topic === 'price_update' && Array.isArray(d) && d.length) {
              const top = [...d].sort((a: any, b: any) => (a.rank ?? 999) - (b.rank ?? 999))[0]
              const spot = (top?.price as number) ?? refPrice
              if (!refPrice) refPrice = spot
              setData(prev => ({
                ...prev,
                spotPrice: spot,
                refPrice:  prev.refPrice || spot,
                coins:     d.slice(0, 12) as CoinData[],
                orderBook: buildOrderBook(spot, 1),
              }))
            }

            if (topic === 'regime_update' && d) {
              setData(prev => ({
                ...prev,
                regime:     (d.regime    ?? prev.regime)    as string,
                volatility: (d.volatility_pct ?? prev.volatility) as number,
              }))
            }

            if (topic === 'whale_update' && Array.isArray(d)) {
              const active = d.filter((w: any) =>
                ['accumulating', 'distributing'].includes(w.status as string)
              ).length
              setData(prev => ({ ...prev, whaleCount: active }))
            }
          } catch { /* ignore parse errors */ }
        }

        ws.onclose = () => { retry = setTimeout(connect, 3000) }
        ws.onerror = () => ws?.close()
      } catch { /* ignore connection errors */ }
    }

    connect()
    return () => { ws?.close(); clearTimeout(retry) }
  }, [])

  return data
}
