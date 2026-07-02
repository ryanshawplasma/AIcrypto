"""
DataIngestionEngine — top-level async coordinator.

Manages Arrow ring buffers, all background ingestion tasks, and exposes
the WhaleAnalyticsService to the rest of the application.

Event-loop optimization:
  Windows → winloop (if installed) else default asyncio ProactorEventLoop
  Linux / Mac → uvloop (if installed) else default asyncio
"""
import asyncio
import logging
import sys
from typing import Optional

from .arrow_store import ArrowRingBuffer, ORDER_BOOK_SCHEMA, WHALE_TX_SCHEMA, OI_SCHEMA
from .binance_ws import stream_order_book, poll_futures_oi, DEFAULT_SYMBOLS
from .whale_alert_ws import connect_whale_alert_ws, fetch_bitquery_whale_txs
from .coinstats_client import fetch_coin_metadata
from .whale_analytics import WhaleAnalyticsService

log = logging.getLogger(__name__)


# ─── Event-loop optimizer ─────────────────────────────────────────────────────

def apply_fast_event_loop() -> str:
    """
    Patch the asyncio event loop with the fastest available implementation.
    Must be called before any event loop is created (e.g. at module import time).

    Returns the name of the event loop in use: 'winloop' | 'uvloop' | 'asyncio'.
    """
    if sys.platform == "win32":
        try:
            import winloop
            winloop.install()
            log.info("winloop installed — low-latency event loop active (Windows)")
            return "winloop"
        except ImportError:
            log.debug("winloop not available; using default asyncio ProactorEventLoop")
    else:
        try:
            import uvloop
            uvloop.install()
            log.info("uvloop installed — low-latency event loop active")
            return "uvloop"
        except ImportError:
            log.debug("uvloop not available")

    log.info("Using standard asyncio event loop")
    return "asyncio"


# ─── Engine ───────────────────────────────────────────────────────────────────

class DataIngestionEngine:
    """
    Owns all Arrow buffers and background I/O tasks.
    Call `await engine.start()` inside a running event loop.
    """

    def __init__(
        self,
        symbols:          list[str] | None = None,
        whale_alert_key:  str | None = None,
        bitquery_key:     str | None = None,
        coinstats_key:    str | None = None,
    ):
        self.symbols         = [s.upper() for s in (symbols or DEFAULT_SYMBOLS)]
        self._wa_key         = whale_alert_key
        self._bq_key         = bitquery_key
        self._cs_key         = coinstats_key

        # ── Arrow ring buffers ──────────────────────────────────────────────
        self.book_buffer     = ArrowRingBuffer(ORDER_BOOK_SCHEMA, maxlen=100_000)
        self.oi_buffer       = ArrowRingBuffer(OI_SCHEMA,         maxlen=5_000)
        self.whale_tx_buffer = ArrowRingBuffer(WHALE_TX_SCHEMA,   maxlen=20_000)

        # ── Analytics surface ───────────────────────────────────────────────
        self.analytics = WhaleAnalyticsService(
            self.book_buffer,
            self.oi_buffer,
            self.whale_tx_buffer,
        )

        self._tasks:     list[asyncio.Task] = []
        self.metadata:   list[dict]         = []   # CoinStats cache

    async def start(self) -> None:
        """Launch all ingestion workers as asyncio Tasks."""
        log.info(f"DataIngestionEngine: starting ({len(self.symbols)} symbols)")

        self._tasks = [
            asyncio.create_task(
                stream_order_book(self.symbols, self.book_buffer),
                name="mi_binance_orderbook",
            ),
            asyncio.create_task(
                poll_futures_oi(self.symbols, self.oi_buffer),
                name="mi_binance_oi",
            ),
            asyncio.create_task(
                connect_whale_alert_ws(self._wa_key, self.whale_tx_buffer),
                name="mi_whale_alert",
            ),
            asyncio.create_task(
                self._metadata_loop(),
                name="mi_coinstats_metadata",
            ),
        ]

        if self._bq_key:
            self._tasks.append(asyncio.create_task(
                self._bitquery_loop(),
                name="mi_bitquery_poll",
            ))

        log.info(f"DataIngestionEngine: {len(self._tasks)} tasks launched")

    async def stop(self) -> None:
        for t in self._tasks:
            t.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)
        self._tasks.clear()
        log.info("DataIngestionEngine stopped")

    # ─── Background loops ─────────────────────────────────────────────────────

    async def _metadata_loop(self) -> None:
        while True:
            self.metadata = await fetch_coin_metadata(100, self._cs_key)
            log.debug(f"CoinStats metadata: {len(self.metadata)} coins")
            try:
                await asyncio.sleep(300)
            except asyncio.CancelledError:
                return

    async def _bitquery_loop(self) -> None:
        while True:
            n = await fetch_bitquery_whale_txs(self._bq_key, self.whale_tx_buffer)
            if n:
                log.info(f"Bitquery: ingested {n} whale TXs")
            try:
                await asyncio.sleep(120)
            except asyncio.CancelledError:
                return

    # ─── Public helpers ───────────────────────────────────────────────────────

    @property
    def buffer_sizes(self) -> dict[str, int]:
        return {
            "order_book":         len(self.book_buffer),
            "open_interest":      len(self.oi_buffer),
            "whale_transactions": len(self.whale_tx_buffer),
        }

    def get_whale_positions(self, top_n: int = 50) -> list[dict]:
        return self.analytics.get_global_whale_positions(top_n)

    def get_position_peak(
        self,
        ticker: str,
        whale_cache: dict | None = None,
    ) -> dict:
        return self.analytics.get_largest_position_peak(ticker, whale_cache)

    def get_vwap(self) -> list[dict]:
        return self.analytics.get_vwap_snapshot()
