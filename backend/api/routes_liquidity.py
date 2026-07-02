"""
Liquidity Wall & Open Interest API routes.

GET /api/v1/market-intelligence/{symbol}
    Returns cached liquidity walls (bid/ask clusters) and OI data for a symbol.

GET /api/v1/market-intelligence/
    Lists all currently cached symbols and their last-updated timestamps.

GET /api/v1/market-intelligence/{symbol}/walls
    Thin alias — returns only the walls payload (lighter for chart-only consumers).
"""
import logging

from fastapi import APIRouter, HTTPException

log = logging.getLogger(__name__)

router = APIRouter(
    prefix="/api/v1/market-intelligence",
    tags=["liquidity_walls"],
)

_svc = None


def set_liquidity_service(svc) -> None:
    global _svc
    _svc = svc


def _get_svc():
    if _svc is None:
        raise HTTPException(
            503, detail="WhaleLiquidityService not initialized yet — retry in a few seconds."
        )
    return _svc


# ─── Routes ───────────────────────────────────────────────────────────────────

@router.get("/")
async def list_cached_symbols():
    """
    Health-check and index of cached symbols.

    Returns the list of symbols currently in the in-memory cache along with
    their last-update timestamps and a ready flag.
    """
    svc = _get_svc()
    cached = svc.cached_symbols
    return {
        "ready":          svc.is_warm,
        "cached_count":   len(cached),
        "cached_symbols": cached,
    }


@router.get("/{symbol}")
async def get_liquidity_intelligence(symbol: str):
    """
    Full market-intelligence payload for a single symbol.

    **JSON schema returned:**

    ```json
    {
      "symbol":        "BTC",
      "timestamp_utc": "2026-06-24T15:30:00+00:00",
      "oi": {
        "total_usd":   12500000000.0,
        "by_exchange": [{"exchange": "Binance", "open_interest_usd": 5200000000.0}, ...],
        "source":      "coinglass"       // "coinglass" | "unavailable"
      },
      "walls": {
        "bids": [                        // Buy walls / support levels, strongest first
          {
            "price_bin":        65000.0,
            "total_qty":        42.5,
            "total_volume_usd": 2762500.0,
            "is_mega_whale":    true
          }, ...
        ],
        "asks": [                        // Sell walls / resistance levels, strongest first
          { "price_bin": 68000.0, "total_qty": 28.1, "total_volume_usd": 1910800.0, "is_mega_whale": false }, ...
        ]
      },
      "summary": {
        "strongest_bid_usd":    2762500.0,
        "strongest_ask_usd":    1910800.0,
        "mega_whale_bid_count": 3,
        "mega_whale_ask_count": 1,
        "total_bid_depth_usd":  45000000.0,
        "total_ask_depth_usd":  38000000.0
      },
      "config": {
        "bin_size":                100.0,
        "mega_whale_threshold_usd": 1000000.0,
        "depth_limit":             1000,
        "top_walls_per_side":      20,
        "poll_interval_s":         15
      }
    }
    ```
    """
    svc    = _get_svc()
    sym    = symbol.upper()
    payload = svc.get_cached(sym)

    if payload is None:
        if not svc.is_warm:
            raise HTTPException(
                503,
                detail=(
                    f"WhaleLiquidityService is still warming up. "
                    f"Data for {sym} will be available in ~{svc._poll_interval}s."
                ),
            )
        raise HTTPException(
            404,
            detail=(
                f"{sym} is not tracked. "
                f"Tracked symbols: {svc.cached_symbols}"
            ),
        )

    return payload


@router.get("/{symbol}/walls")
async def get_walls_only(symbol: str):
    """
    Lightweight endpoint — returns only the bid/ask walls and summary
    (no OI data). Ideal for chart renderers that only need the order book.
    """
    payload = (await get_liquidity_intelligence(symbol))
    return {
        "symbol":        payload["symbol"],
        "timestamp_utc": payload["timestamp_utc"],
        "walls":         payload["walls"],
        "summary":       payload["summary"],
    }
