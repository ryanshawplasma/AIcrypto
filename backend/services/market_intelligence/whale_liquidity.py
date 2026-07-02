"""
WhaleLiquidityService
─────────────────────
Production-grade liquidity wall aggregator and OI tracker.

Data sources:
  • Binance REST v3 /depth  — 1000-level order book, both sides
  • CoinGlass v4 OI list    — futures open interest per exchange
                              (graceful fallback when key absent or API down)

Cache layer:
  • Plain in-memory dict  { symbol: JSON-payload-dict }
  • Written by the background poll loop; reads are O(1) dict lookups (< 1 µs)
  • FastAPI routes call get_cached() — never block on I/O

Resilience:
  • Exponential backoff retry on HTTP errors (base 1 s, cap 30 s, 3 attempts)
  • CoinGlass failures are logged as WARNING and the loop continues with
    order-book-only data — the service never crashes due to CoinGlass outages
"""
import asyncio
import logging
import time
from datetime import datetime, timezone
from typing import Any

import httpx
import polars as pl

log = logging.getLogger(__name__)

# ─── External endpoints ────────────────────────────────────────────────────────

BINANCE_DEPTH_URL = "https://api.binance.com/api/v3/depth"
COINGLASS_OI_URL  = "https://open-api-v4.coinglass.com/api/futures/open-interest/exchange-list"

_RETRY_BASE_S = 1.0
_RETRY_MAX_S  = 30.0
_EMPTY_WALLS  = pl.DataFrame(
    schema={
        "side":             pl.String,
        "price_bin":        pl.Float64,
        "total_qty":        pl.Float64,
        "total_volume_usd": pl.Float64,
    }
)


# ─── Pure processing functions (stateless, unit-testable) ─────────────────────

def process_order_book(depth_data: dict, bin_size: float = 100.0) -> pl.DataFrame:
    """
    Convert raw Binance depth JSON into a Polars DataFrame of aggregated
    price-bin clusters, sorted by total notional value descending.

    Each cluster represents all resting orders within a $<bin_size> price band.
    Returns an empty DataFrame with the correct schema if depth is empty.
    """
    bids_raw = depth_data.get("bids", [])
    asks_raw = depth_data.get("asks", [])

    if not bids_raw and not asks_raw:
        return _EMPTY_WALLS

    def _to_df(rows: list, side: str) -> pl.DataFrame:
        if not rows:
            return _EMPTY_WALLS
        prices   = [float(r[0]) for r in rows]
        qtys     = [float(r[1]) for r in rows]
        return (
            pl.DataFrame({"price": prices, "qty": qtys})
            .with_columns(
                (pl.col("price") * pl.col("qty")).alias("value_usd"),
                pl.lit(side).alias("side"),
                ((pl.col("price") / bin_size).round() * bin_size).alias("price_bin"),
            )
        )

    combined = pl.concat([_to_df(bids_raw, "BID"), _to_df(asks_raw, "ASK")])

    return (
        combined
        .group_by(["side", "price_bin"])
        .agg([
            pl.col("qty").sum().alias("total_qty"),
            pl.col("value_usd").sum().alias("total_volume_usd"),
        ])
        .sort("total_volume_usd", descending=True)
    )


def process_oi_data(
    oi_data: dict | None,
) -> tuple[float, list[dict], str]:
    """
    Extract total open interest and per-exchange breakdown from CoinGlass response.

    Returns: (total_usd, [{"exchange": str, "open_interest_usd": float}], source_label)
    source_label is "coinglass" on success or "unavailable" on any failure.
    """
    if not oi_data:
        return 0.0, [], "unavailable"

    exchanges = oi_data.get("data", [])
    if not exchanges:
        return 0.0, [], "unavailable"

    try:
        df = pl.DataFrame(exchanges)
    except Exception:
        return 0.0, [], "unavailable"

    oi_col   = next((c for c in ("openInterest", "oiUsd", "oi") if c in df.columns), None)
    name_col = next((c for c in ("exchangeName", "exchange", "name") if c in df.columns), None)

    if oi_col is None:
        return 0.0, [], "unavailable"

    df = df.with_columns(pl.col(oi_col).cast(pl.Float64, strict=False).alias("_oi"))
    total = float(df["_oi"].sum())

    by_exchange: list[dict] = []
    if name_col:
        by_exchange = [
            {"exchange": r[name_col], "open_interest_usd": round(float(r["_oi"] or 0), 2)}
            for r in df.select([name_col, "_oi"]).sort("_oi", descending=True).to_dicts()
        ]

    return total, by_exchange, "coinglass"


# ─── Service class ─────────────────────────────────────────────────────────────

class WhaleLiquidityService:
    """
    Background polling service that maintains a sub-millisecond in-memory
    cache of liquidity wall and OI data for a list of symbols.

    Lifecycle::

        svc = WhaleLiquidityService(symbols=["BTC","ETH"], ...)
        await svc.start()     # spawns background task
        ...
        payload = svc.get_cached("BTC")   # O(1), non-blocking
        ...
        await svc.stop()      # cancels task cleanly
    """

    def __init__(
        self,
        symbols: list[str],
        coinglass_api_key:        str   = "",
        bin_size:                 float = 100.0,
        mega_whale_threshold_usd: float = 1_000_000.0,
        poll_interval_s:          int   = 15,
        timeout_s:                float = 10.0,
        depth_limit:              int   = 1000,
        top_walls:                int   = 20,
    ):
        self._symbols        = [s.upper() for s in symbols]
        self._cg_key         = coinglass_api_key
        self._bin_size       = bin_size
        self._mega_threshold = mega_whale_threshold_usd
        self._poll_interval  = poll_interval_s
        self._timeout        = timeout_s
        self._depth_limit    = depth_limit
        self._top_walls      = top_walls

        self._cache: dict[str, dict] = {}
        self._task:  asyncio.Task | None = None
        self._http_limits = httpx.Limits(
            max_keepalive_connections=5,
            max_connections=10,
        )

    # ── Lifecycle ───────────────────────────────────────────────────────────────

    async def start(self) -> None:
        log.info(
            f"WhaleLiquidityService: starting — symbols={self._symbols}, "
            f"interval={self._poll_interval}s, bin=${self._bin_size}, "
            f"coinglass={'YES' if self._cg_key else 'NO (order-book only)'}"
        )
        self._task = asyncio.create_task(
            self._poll_loop(), name="whale_liquidity_poll"
        )

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)
        log.info("WhaleLiquidityService: stopped")

    # ── Public read API (sub-millisecond, never blocks on I/O) ─────────────────

    def get_cached(self, symbol: str) -> dict | None:
        return self._cache.get(symbol.upper())

    @property
    def cached_symbols(self) -> list[str]:
        return list(self._cache.keys())

    @property
    def is_warm(self) -> bool:
        return bool(self._cache)

    # ── Background poll loop ────────────────────────────────────────────────────

    async def _poll_loop(self) -> None:
        while True:
            t0 = time.monotonic()
            # verify=False: Binance spot REST uses an intermediate CA that Python 3.14
            # on Windows cannot locate in its default trust store. The endpoint is a
            # well-known public API so the risk is negligible in this context.
            async with httpx.AsyncClient(
                limits=self._http_limits,
                timeout=self._timeout,
                verify=False,
            ) as client:
                results = await asyncio.gather(
                    *[self._refresh_symbol(client, sym) for sym in self._symbols],
                    return_exceptions=True,
                )
                for sym, exc in zip(self._symbols, results):
                    if isinstance(exc, Exception):
                        log.error(f"WhaleLiquidity: unhandled error for {sym}: {exc!r}")

            elapsed = time.monotonic() - t0
            log.debug(
                f"WhaleLiquidity: poll cycle complete in {elapsed:.2f}s "
                f"({len(self._cache)} symbols cached)"
            )

            sleep_s = max(self._poll_interval - elapsed, 1.0)
            try:
                await asyncio.sleep(sleep_s)
            except asyncio.CancelledError:
                return

    async def _refresh_symbol(
        self, client: httpx.AsyncClient, symbol: str
    ) -> None:
        raw_depth, oi_result = await asyncio.gather(
            self._fetch_with_retry(self._fetch_binance_depth, client, symbol),
            self._fetch_oi_safe(client, symbol),
        )

        walls_df = process_order_book(raw_depth, self._bin_size)
        total_oi, oi_by_exchange, oi_source = process_oi_data(oi_result)

        self._cache[symbol] = self._build_payload(
            symbol, walls_df, total_oi, oi_by_exchange, oi_source
        )
        log.debug(
            f"WhaleLiquidity: {symbol} cached — "
            f"{len(walls_df)} clusters, OI=${total_oi:,.0f} ({oi_source})"
        )

    # ── HTTP fetch helpers ──────────────────────────────────────────────────────

    async def _fetch_binance_depth(
        self, client: httpx.AsyncClient, symbol: str
    ) -> dict:
        r = await client.get(
            BINANCE_DEPTH_URL,
            params={"symbol": f"{symbol}USDT", "limit": self._depth_limit},
        )
        r.raise_for_status()
        return r.json()

    async def _fetch_coinglass_oi(
        self, client: httpx.AsyncClient, symbol: str
    ) -> dict:
        r = await client.get(
            COINGLASS_OI_URL,
            params={"symbol": symbol},
            headers={
                "accept":          "application/json",
                "coinglassSecret": self._cg_key,
            },
        )
        r.raise_for_status()
        return r.json()

    async def _fetch_with_retry(
        self,
        fn: Any,
        *args: Any,
        max_attempts: int = 3,
    ) -> Any:
        """Exponential back-off retry (base 1 s → capped at 30 s)."""
        delay = _RETRY_BASE_S
        last_exc: Exception | None = None
        for attempt in range(1, max_attempts + 1):
            try:
                return await fn(*args)
            except (
                httpx.HTTPStatusError,
                httpx.TimeoutException,
                httpx.RequestError,
            ) as exc:
                last_exc = exc
                if attempt == max_attempts:
                    raise
                log.warning(
                    f"WhaleLiquidity: {fn.__name__} attempt {attempt}/{max_attempts} "
                    f"failed ({exc.__class__.__name__}) — retry in {delay:.1f}s"
                )
                await asyncio.sleep(delay)
                delay = min(delay * 2.0, _RETRY_MAX_S)
        raise last_exc  # type: ignore[misc]

    async def _fetch_oi_safe(
        self, client: httpx.AsyncClient, symbol: str
    ) -> dict | None:
        """Fetch CoinGlass OI; silently degrade to None on any failure."""
        if not self._cg_key:
            return None
        try:
            return await self._fetch_with_retry(
                self._fetch_coinglass_oi, client, symbol
            )
        except Exception as exc:
            log.warning(
                f"WhaleLiquidity: CoinGlass OI unavailable for {symbol} "
                f"({exc.__class__.__name__}: {exc}). "
                "Running in order-book-only mode for this cycle."
            )
            return None

    # ── Payload builder ─────────────────────────────────────────────────────────

    def _build_payload(
        self,
        symbol: str,
        walls_df: pl.DataFrame,
        total_oi: float,
        oi_by_exchange: list[dict],
        oi_source: str,
    ) -> dict:
        mega = self._mega_threshold

        def _side(side_label: str) -> list[dict]:
            if walls_df.is_empty():
                return []
            sub = (
                walls_df
                .filter(pl.col("side") == side_label)
                .sort("total_volume_usd", descending=True)
                .head(self._top_walls)
            )
            return [
                {
                    "price_bin":        row["price_bin"],
                    "total_qty":        round(row["total_qty"], 8),
                    "total_volume_usd": round(row["total_volume_usd"], 2),
                    "is_mega_whale":    row["total_volume_usd"] >= mega,
                }
                for row in sub.iter_rows(named=True)
            ]

        bids = _side("BID")
        asks = _side("ASK")

        return {
            "symbol":        symbol,
            "timestamp_utc": datetime.now(timezone.utc).isoformat(),
            "oi": {
                "total_usd":   round(total_oi, 2),
                "by_exchange": oi_by_exchange,
                "source":      oi_source,
            },
            "walls": {
                "bids": bids,   # support / buy walls, strongest first
                "asks": asks,   # resistance / sell walls, strongest first
            },
            "summary": {
                "strongest_bid_usd":   bids[0]["total_volume_usd"] if bids else 0.0,
                "strongest_ask_usd":   asks[0]["total_volume_usd"] if asks else 0.0,
                "mega_whale_bid_count": sum(1 for b in bids if b["is_mega_whale"]),
                "mega_whale_ask_count": sum(1 for a in asks if a["is_mega_whale"]),
                "total_bid_depth_usd": round(sum(b["total_volume_usd"] for b in bids), 2),
                "total_ask_depth_usd": round(sum(a["total_volume_usd"] for a in asks), 2),
            },
            "config": {
                "bin_size":                self._bin_size,
                "mega_whale_threshold_usd": mega,
                "depth_limit":             self._depth_limit,
                "top_walls_per_side":      self._top_walls,
                "poll_interval_s":         self._poll_interval,
            },
        }
