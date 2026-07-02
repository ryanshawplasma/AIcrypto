"""
Market Intelligence API routes.

GET  /api/intelligence/status               — buffer sizes, active symbols
GET  /api/intelligence/whale-positions      — top N global whale wallets
GET  /api/intelligence/position-peak/{sym}  — 3-component footprint per ticker
GET  /api/intelligence/vwap                 — VWAP per symbol from order book
GET  /api/intelligence/whale-feed           — recent large on-chain transactions
GET  /api/intelligence/order-book/{sym}     — top N bids + asks from buffer
"""
import logging

import polars as pl
from fastapi import APIRouter, HTTPException, Query

log = logging.getLogger(__name__)

router = APIRouter(prefix="/api/intelligence", tags=["market_intelligence"])

# Late-bound engine reference — set by main.py after engine.start()
_engine = None


def set_engine(engine) -> None:
    global _engine
    _engine = engine


def _eng():
    if _engine is None:
        raise HTTPException(503, detail="Market Intelligence Engine not initialized yet")
    return _engine


# ─── Routes ───────────────────────────────────────────────────────────────────

@router.get("/status")
async def intelligence_status():
    """Buffer health and active symbol list."""
    eng = _eng()
    return {
        "status":       "ok",
        "symbols":      eng.symbols,
        "buffer_sizes": eng.buffer_sizes,
        "metadata_count": len(eng.metadata),
    }


@router.get("/whale-positions")
async def get_whale_positions(top_n: int = Query(default=50, ge=1, le=100)):
    """
    Ranked global whale position matrix.
    Each entry includes address, label, estimated USD, and
    cold_storage / on_exchange classification.
    """
    return {
        "count":     top_n,
        "positions": _eng().get_whale_positions(top_n),
    }


@router.get("/position-peak/{ticker}")
async def get_position_peak(ticker: str):
    """
    Largest single active footprint for a ticker:
      - largest_book_order  (Binance L2)
      - largest_onchain     (whale alert buffer or tracker cache)
      - highest_oi_expiry   (Binance Futures OI)
    """
    ticker = ticker.upper()
    try:
        from services.whale_tracker import get_whale_stats
        wc = {ticker: get_whale_stats(ticker)}
    except Exception:
        wc = None

    return _eng().get_position_peak(ticker, wc)


@router.get("/vwap")
async def get_vwap():
    """VWAP per symbol computed from the order book ring buffer."""
    return {"vwap": _eng().get_vwap()}


@router.get("/whale-feed")
async def get_whale_feed(limit: int = Query(default=50, ge=1, le=500)):
    """
    Most recent large on-chain transactions from the whale buffer,
    sorted newest-first.
    """
    eng   = _eng()
    df    = eng.whale_tx_buffer.to_polars()
    if df.is_empty():
        return {"count": 0, "transactions": []}

    rows = (
        df
        .sort("ts", descending=True)
        .head(limit)
        .with_columns(pl.col("ts").cast(pl.Utf8))   # ISO string for JSON
        .to_dicts()
    )
    return {"count": len(rows), "transactions": rows}


@router.get("/order-book/{ticker}")
async def get_order_book(ticker: str, depth: int = Query(default=20, ge=1, le=100)):
    """
    Latest top-N bids and asks for a symbol from the Arrow order book buffer,
    annotated with notional USD (price × qty).
    """
    eng    = _eng()
    ticker = ticker.upper()
    df     = eng.book_buffer.to_polars()

    if df.is_empty():
        return {"available": False, "ticker": ticker, "reason": "Buffer empty"}

    sym_df = df.filter(pl.col("symbol") == ticker)
    if sym_df.is_empty():
        return {"available": False, "ticker": ticker, "reason": "No data for symbol"}

    sym_df = sym_df.with_columns(
        (pl.col("price") * pl.col("qty")).alias("notional_usd")
    )
    bids = (sym_df.filter(pl.col("side") == "bid")
            .sort("price", descending=True).head(depth)
            .with_columns(pl.col("ts").cast(pl.Utf8)).to_dicts())
    asks = (sym_df.filter(pl.col("side") == "ask")
            .sort("price").head(depth)
            .with_columns(pl.col("ts").cast(pl.Utf8)).to_dicts())

    spread = (asks[0]["price"] - bids[0]["price"]) if bids and asks else None

    return {
        "available": True,
        "ticker":    ticker,
        "spread":    round(spread, 6) if spread else None,
        "bids":      bids,
        "asks":      asks,
    }
