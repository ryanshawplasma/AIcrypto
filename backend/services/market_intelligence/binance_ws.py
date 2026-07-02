"""
Binance WebSocket ingestion layer.

Streams:
  - Spot L2 order book (20 levels @ 100 ms) via combined WebSocket
  - Futures Open Interest: polled via Binance Futures REST every 60 s (no auth)

Both feeds push into Arrow ring buffers for zero-copy analytics.
"""
import asyncio
import json
import logging
from datetime import datetime, timezone
from typing import TYPE_CHECKING, Awaitable, Callable

import httpx

if TYPE_CHECKING:
    from .arrow_store import ArrowRingBuffer

log = logging.getLogger(__name__)

_WS_SPOT_BASE    = "wss://stream.binance.com:9443/stream?streams="
_FUTURES_OI_URL  = "https://fapi.binance.com/fapi/v1/openInterest"

DEFAULT_SYMBOLS = ["BTC", "ETH", "SOL", "BNB", "XRP"]

_UpdateCallback = Callable[[str, list[dict]], Awaitable[None]]


async def stream_order_book(
    symbols: list[str],
    book_buffer: "ArrowRingBuffer",
    on_update: _UpdateCallback | None = None,
) -> None:
    """
    Opens a Binance combined WebSocket stream for L2 book depth (20 levels).
    Reconnects automatically with exponential back-off on disconnect.
    Pushes every price level into `book_buffer` as an Arrow row.
    """
    import websockets

    streams = "/".join(f"{s.lower()}usdt@depth20@100ms" for s in symbols)
    url = _WS_SPOT_BASE + streams
    log.info(f"Binance L2 WS: connecting ({len(symbols)} symbols)")

    backoff = 2.0
    while True:
        try:
            async with websockets.connect(
                url,
                ping_interval=20,
                ping_timeout=30,
                max_size=2 ** 22,   # 4 MB — depth snapshots can be large
            ) as ws:
                log.info("Binance L2 WS: connected")
                backoff = 2.0
                async for raw in ws:
                    try:
                        msg  = json.loads(raw)
                        data = msg.get("data", msg)
                        stream_name = msg.get("stream", "")
                        # "btcusdt@depth20@100ms" → "BTC"
                        symbol = stream_name.split("usdt@")[0].upper()
                        now    = datetime.now(timezone.utc)

                        rows: list[dict] = []
                        for price_str, qty_str in data.get("bids", []):
                            price, qty = float(price_str), float(qty_str)
                            if qty > 0:
                                rows.append({"ts": now, "symbol": symbol,
                                             "price": price, "qty": qty, "side": "bid"})
                        for price_str, qty_str in data.get("asks", []):
                            price, qty = float(price_str), float(qty_str)
                            if qty > 0:
                                rows.append({"ts": now, "symbol": symbol,
                                             "price": price, "qty": qty, "side": "ask"})

                        if rows:
                            book_buffer.push_many(rows)
                            if on_update:
                                await on_update(symbol, rows)

                    except Exception as e:
                        log.debug(f"Binance WS parse error: {e}")

        except asyncio.CancelledError:
            log.info("Binance L2 WS: cancelled")
            return
        except Exception as e:
            log.warning(f"Binance L2 WS: disconnected ({e}), retrying in {backoff:.0f}s")
            await asyncio.sleep(backoff)
            backoff = min(backoff * 1.5, 60.0)


async def poll_futures_oi(
    symbols: list[str],
    oi_buffer: "ArrowRingBuffer",
    interval_s: int = 60,
) -> None:
    """
    Polls Binance Futures REST for Open Interest per symbol.
    Runs on a fixed interval; no WebSocket auth required.
    """
    log.info(f"Binance Futures OI poller: {len(symbols)} symbols, {interval_s}s interval")
    await asyncio.sleep(8)   # stagger: let WS connect first

    while True:
        now = datetime.now(timezone.utc)
        async with httpx.AsyncClient(timeout=10, verify=False) as client:
            for sym in symbols:
                try:
                    resp = await client.get(
                        _FUTURES_OI_URL,
                        params={"symbol": f"{sym.upper()}USDT"},
                    )
                    if resp.status_code != 200:
                        continue
                    d = resp.json()
                    oi_contracts = float(d.get("openInterest", 0) or 0)
                    # Approximate USD: OI × last price from the response symbol
                    oi_usd = oi_contracts  # stored raw; multiply by price in analytics layer
                    oi_buffer.push({
                        "ts":                      now,
                        "symbol":                  sym.upper(),
                        "expiry":                  "PERP",
                        "open_interest_usd":       oi_usd,
                        "open_interest_contracts": oi_contracts,
                    })
                except asyncio.CancelledError:
                    return
                except Exception as e:
                    log.debug(f"OI poll error ({sym}): {e}")

        try:
            await asyncio.sleep(interval_s)
        except asyncio.CancelledError:
            return
