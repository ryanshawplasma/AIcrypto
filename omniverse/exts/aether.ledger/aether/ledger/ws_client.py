"""
ws_client.py — Aether Ledger
==============================
Async WebSocket client that consumes the AI Crypto Hub backend stream and
routes messages to all three metaverse zone generators.

Backend message envelope (from backend/api/websocket.py)
─────────────────────────────────────────────────────────
{
  "topic": "price_update" | "whale_update" | "regime_update" | ...,
  "data":  { ... }
}

Topics consumed and routed
───────────────────────────
  price_update
      → PriceNodeController.on_price_tick()        (Zone 1 – spot LERP sphere)
      → LiquidityCanyonGenerator via orderbook_callback  (Zone 1 – walls)
      → YieldOrchardGenerator via coins_callback    (Zone 2 – biome crystals)
      → DAOCitadelGenerator via coins_callback      (Zone 3 – levitating plates)

  whale_update
      → enriches synthetic order-book (Zone 1)
      → whale_count passed to regime_callback       (Zone 3 – hologram ring)

  regime_update
      → DAOCitadelGenerator via regime_callback     (Zone 3 – spire split + light)

Reconnection strategy
─────────────────────
  Exponential back-off:  1s → 2s → 4s → … → 30s (capped)
  Full jitter to spread reconnects from multiple Kit clients.
"""

from __future__ import annotations

import asyncio
import json
import logging
import math
import random
from typing import Callable

log = logging.getLogger(__name__)

# ─── Optional dependencies ────────────────────────────────────────────────────
try:
    import websockets
    import websockets.exceptions as _ws_exc
    _WS_OK = True
except ImportError:
    _WS_OK = False
    log.warning("[WSClient] websockets not installed — run: pip install websockets>=12.0")

try:
    import polars as pl
    _PL_OK = True
except ImportError:
    _PL_OK = False
    log.warning("[WSClient] polars not installed — run: pip install polars>=0.20")

# ─── Type aliases ─────────────────────────────────────────────────────────────
PriceCallback     = Callable[[float], None]
OrderbookCallback = Callable[["pl.DataFrame", float], None]
CoinsCallback     = Callable[[list[dict]], None]
RegimeCallback    = Callable[[str, float, int], None]   # (regime, volatility_pct, whale_count)


# ─── Orderbook state accumulator ──────────────────────────────────────────────

class _OrderbookAccumulator:
    """
    Merges whale_update data into the price_update snapshot to produce the
    combined Polars DataFrame for LiquidityCanyonGenerator.

    Also tracks active whale count for the DAO Citadel hologram ring.
    """

    def __init__(self, mega_whale_threshold: float = 1_000_000.0) -> None:
        self._threshold     = mega_whale_threshold
        self._latest_prices: list[dict]      = []
        self._whale_map:     dict[str, dict] = {}   # symbol → whale dict
        self.active_whale_count: int         = 0

    def on_price_update(self, coins: list[dict]) -> None:
        self._latest_prices = coins

    def on_whale_update(self, whales: list[dict]) -> None:
        self._whale_map = {}
        active = 0
        for w in whales:
            sym = (w.get("symbol") or "").upper()
            if sym:
                self._whale_map[sym] = w
                if w.get("status") in ("accumulating", "distributing"):
                    active += 1
        self.active_whale_count = active

    def build_dataframe(self) -> "pl.DataFrame | None":
        """
        Construct a synthetic L2 order-book DataFrame from accumulated coin data.
        In production replace with a dedicated Binance / exchange depth stream.
        """
        if not _PL_OK or not self._latest_prices:
            return None

        rows: list[dict] = []
        for coin in self._latest_prices[:30]:
            sym   = (coin.get("symbol") or "").upper()
            price = coin.get("price")     or 0.0
            vol   = coin.get("volume_24h") or 0.0
            chg   = coin.get("change_24h") or 0.0

            if price <= 0 or vol <= 0:
                continue

            whale  = self._whale_map.get(sym, {})
            conc   = whale.get("concentration_index", 30.0)
            status = whale.get("status", "neutral")

            tick = price * 0.0005
            for i in range(1, 6):
                level_vol  = vol * (0.15 * math.exp(-0.4 * i))
                whale_adj  = 1.0 + (conc / 100.0) * (1.0 / i)
                bid_vol    = level_vol * whale_adj * (1.0 + max(0.0, -chg / 10.0))
                ask_vol    = level_vol * whale_adj * (1.0 + max(0.0,  chg / 10.0))
                is_mega_bid = bid_vol >= self._threshold or status == "accumulating"
                is_mega_ask = ask_vol >= self._threshold or status == "distributing"

                rows.append({"price": price - tick * i, "volume_usd": bid_vol,
                              "side": "bid", "is_mega_whale": is_mega_bid, "symbol": sym})
                rows.append({"price": price + tick * i, "volume_usd": ask_vol,
                              "side": "ask", "is_mega_whale": is_mega_ask, "symbol": sym})

        if not rows:
            return None
        return pl.DataFrame(rows).sort("price")

    @property
    def latest_spot(self) -> float:
        if not self._latest_prices:
            return 0.0
        top = min(self._latest_prices, key=lambda c: c.get("rank", 9999))
        return top.get("price", 0.0)

    @property
    def latest_coins(self) -> list[dict]:
        return self._latest_prices


# ─── WebSocket client ─────────────────────────────────────────────────────────

class AetherWebSocketClient:
    """
    Resilient async WebSocket consumer for all three Aether Ledger zones.

    Parameters
    ──────────
    url                  Backend WebSocket endpoint
    price_callback       Callable(price: float)
    orderbook_callback   Callable(df: pl.DataFrame, ref_price: float)
    coins_callback       Callable(coins: list[dict])   — routes to Orchard + Citadel
    regime_callback      Callable(regime: str, volatility_pct: float, whale_count: int)
    mega_whale_threshold Volume threshold (USD) for mega-whale flagging
    """

    def __init__(
        self,
        url:                  str,
        price_callback:       PriceCallback,
        orderbook_callback:   OrderbookCallback,
        coins_callback:       CoinsCallback     | None = None,
        regime_callback:      RegimeCallback    | None = None,
        mega_whale_threshold: float = 1_000_000.0,
    ) -> None:
        self._url           = url
        self._price_cb      = price_callback
        self._orderbook_cb  = orderbook_callback
        self._coins_cb      = coins_callback
        self._regime_cb     = regime_callback
        self._acc           = _OrderbookAccumulator(mega_whale_threshold)
        self._running       = False
        self._task: asyncio.Task | None = None

        # Track last-seen regime data for the Citadel
        self._last_regime:     str   = "SIDEWAYS_ACCUMULATION"
        self._last_volatility: float = 10.0

    # ── Lifecycle ─────────────────────────────────────────────────────────────

    async def start(self) -> None:
        if not _WS_OK:
            log.error("[WSClient] Cannot start — websockets library missing")
            return
        self._running = True
        self._task    = asyncio.ensure_future(self._run_forever())
        log.info("[WSClient] Started → %s", self._url)

    async def stop(self) -> None:
        self._running = False
        if self._task and not self._task.done():
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        log.info("[WSClient] Stopped")

    # ── Connection loop ───────────────────────────────────────────────────────

    async def _run_forever(self) -> None:
        attempt  = 0
        base     = 1.0
        max_wait = 30.0

        while self._running:
            try:
                log.info("[WSClient] Connecting (attempt %d) → %s", attempt + 1, self._url)
                async with websockets.connect(
                    self._url,
                    ping_interval = 20,
                    ping_timeout  = 10,
                    close_timeout = 5,
                ) as ws:
                    attempt = 0
                    log.info("[WSClient] Connected")
                    await self._listen(ws)

            except asyncio.CancelledError:
                break

            except (_ws_exc.ConnectionClosedError,
                    _ws_exc.ConnectionClosedOK,
                    ConnectionRefusedError,
                    OSError) as exc:
                if not self._running:
                    break
                wait = min(max_wait, base * (2 ** attempt) + random.uniform(0, 1))
                log.warning("[WSClient] Disconnected (%s) — retry in %.1fs", exc, wait)
                attempt += 1
                await asyncio.sleep(wait)

            except Exception as exc:
                log.exception("[WSClient] Unexpected error: %s", exc)
                await asyncio.sleep(5)

        log.info("[WSClient] Connection loop exited")

    # ── Message listener ──────────────────────────────────────────────────────

    async def _listen(self, ws) -> None:
        async for raw in ws:
            if not self._running:
                break
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                continue

            topic = msg.get("topic", "")
            data  = msg.get("data")

            if   topic == "price_update":  await self._handle_price(data)
            elif topic == "whale_update":  self._handle_whale(data)
            elif topic == "regime_update": self._handle_regime(data)

    # ── Topic handlers ────────────────────────────────────────────────────────

    async def _handle_price(self, data) -> None:
        if not isinstance(data, list):
            return

        self._acc.on_price_update(data)

        # ── Zone 1: spot price → LERP sphere ──────────────────────────────────
        spot = self._acc.latest_spot
        if spot > 0:
            try:
                self._price_cb(spot)
            except Exception as exc:
                log.debug("[WSClient] price_callback error: %s", exc)

        # ── Zone 1: synthetic order-book → canyon walls ───────────────────────
        df = self._acc.build_dataframe()
        if df is not None and len(df) > 0:
            try:
                self._orderbook_cb(df, spot)
            except Exception as exc:
                log.debug("[WSClient] orderbook_callback error: %s", exc)

        # ── Zone 2 + 3: raw coin list → orchard biomes + citadel plates ───────
        if self._coins_cb is not None:
            try:
                self._coins_cb(self._acc.latest_coins)
            except Exception as exc:
                log.debug("[WSClient] coins_callback error: %s", exc)

    def _handle_whale(self, data) -> None:
        if isinstance(data, list):
            self._acc.on_whale_update(data)
            # Re-fire regime with updated whale count so citadel ring updates
            if self._regime_cb is not None:
                try:
                    self._regime_cb(
                        self._last_regime,
                        self._last_volatility,
                        self._acc.active_whale_count,
                    )
                except Exception as exc:
                    log.debug("[WSClient] regime_callback (whale) error: %s", exc)

    def _handle_regime(self, data: dict) -> None:
        regime      = (data or {}).get("regime", "SIDEWAYS_ACCUMULATION")
        volatility  = float((data or {}).get("volatility_pct", 10.0))

        self._last_regime     = regime
        self._last_volatility = volatility

        log.debug("[WSClient] Regime: %s  vol=%.1f%%  whales=%d",
                  regime, volatility, self._acc.active_whale_count)

        if self._regime_cb is not None:
            try:
                self._regime_cb(regime, volatility, self._acc.active_whale_count)
            except Exception as exc:
                log.debug("[WSClient] regime_callback error: %s", exc)
