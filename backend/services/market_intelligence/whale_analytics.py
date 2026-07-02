"""
WhaleAnalyticsService — real-time whale intelligence engine.

Exposes two critical data structures:

1. get_global_whale_positions(top_n)
   Ranked matrix of the top N largest known wallet clusters with
   cold-storage vs CEX classification.

2. get_largest_position_peak(ticker, whale_cache)
   Three-component footprint for any ticker:
     a) Largest single resting limit order (Binance L2 book)
     b) Largest known on-chain wallet balance
     c) Highest Open Interest concentration per derivatives expiry

All aggregations use vectorized Polars expressions — no Python loops
in any hot path.
"""
import logging
import math
import time
from datetime import datetime, timezone
from typing import Optional

import polars as pl

from .arrow_store import ArrowRingBuffer, compute_rolling_vwap, largest_resting_order

log = logging.getLogger(__name__)

_COLD_LABELS = frozenset({
    "Cold Storage", "Genesis Wallet", "Foundation Reserve",
    "Protocol Treasury", "DAO Treasury",
})
_CEX_LABELS = frozenset({
    "Binance", "Coinbase", "Kraken", "OKX", "Bybit",
    "Bitfinex", "FTX Recovery Fund",
})

_DEMO_LABELS = [
    "Satoshi Wallet",        "Binance Cold",        "Coinbase Custody",
    "Genesis Fund",          "BlackRock BTC ETF",   "Grayscale Trust",
    "MicroStrategy",         "Tesla Treasury",      "Jump Crypto",
    "Three Arrows Recovery", "DAO Reserve",         "OTC Desk Alpha",
    "Mining Pool Foundry",   "Protocol Treasury",   "Institutional DeFi",
    "Kraken Exchange",       "FTX Recovery Fund",   "Ark Invest",
    "Fidelity Digital",      "Unknown Accumulator", "Winter DeFi",
    "Bybit Hot Wallet",      "OKX Cold",            "Crypto.com Reserve",
    "Whale X",               "Whale Y",             "Hedge Fund Alpha",
    "Quant Desk Beta",       "Cross-Chain Bridge",  "MEV Bot Cluster",
]

_DEMO_TOKENS = ["BTC", "ETH", "SOL", "BNB", "XRP", "LINK", "AVAX", "MATIC"]
_DEMO_CHAINS = {
    "BTC": "bitcoin",  "ETH": "ethereum", "LINK": "ethereum",
    "SOL": "solana",   "BNB": "bnb",      "XRP": "ripple",
    "AVAX": "avalanche", "MATIC": "ethereum",
}


class WhaleAnalyticsService:
    """
    Real-time whale analytics. Operates entirely on Arrow-backed Polars
    DataFrames — no DB calls in hot paths.
    """

    def __init__(
        self,
        book_buffer:     ArrowRingBuffer,
        oi_buffer:       ArrowRingBuffer,
        whale_tx_buffer: ArrowRingBuffer,
    ):
        self._book    = book_buffer
        self._oi      = oi_buffer
        self._whale   = whale_tx_buffer
        self._peak_cache:  dict[str, dict] = {}
        self._peak_ts:     float = 0.0
        self._CACHE_TTL =  5.0   # seconds

    # ─── 1. Global Whale Positions ────────────────────────────────────────────

    def get_global_whale_positions(self, top_n: int = 50) -> list[dict]:
        """
        Returns a ranked list of the top N wallets by cumulative USD inflow,
        with flow classification (COLD_STORAGE | CEX_INFLOW | CEX_OUTFLOW | UNKNOWN).
        Falls back to deterministic demo data when the buffer is empty.
        """
        whale_df = self._whale.to_polars()

        if whale_df.is_empty():
            return _build_demo_positions(top_n)

        cold_list = list(_COLD_LABELS)
        cex_list  = list(_CEX_LABELS)

        classified = whale_df.with_columns([
            pl.when(pl.col("to_label").is_in(cex_list))
              .then(pl.lit("CEX_INFLOW"))
              .when(pl.col("to_label").is_in(cold_list))
              .then(pl.lit("COLD_STORAGE"))
              .when(pl.col("from_label").is_in(cex_list))
              .then(pl.lit("CEX_OUTFLOW"))
              .otherwise(pl.lit("UNKNOWN"))
              .alias("flow_type"),
        ])

        agg = (
            classified
            .group_by(["to_addr", "symbol"])
            .agg([
                pl.col("amount_usd").sum().alias("total_usd"),
                pl.col("flow_type").last().alias("flow_type"),
                pl.col("to_label").last().alias("label"),
                pl.col("blockchain").last().alias("blockchain"),
                pl.col("ts").max().alias("last_seen"),
            ])
            .sort("total_usd", descending=True)
            .head(top_n)
        )

        out: list[dict] = []
        for i, row in enumerate(agg.iter_rows(named=True)):
            ts = row["last_seen"]
            out.append({
                "rank":          i + 1,
                "address":       row["to_addr"],
                "label":         row["label"] or "Unknown",
                "symbol":        row["symbol"],
                "blockchain":    row["blockchain"],
                "estimated_usd": round(row["total_usd"], 2),
                "flow_type":     row["flow_type"],
                "last_seen":     ts.isoformat() if ts else None,
                "cold_storage":  row["flow_type"] == "COLD_STORAGE",
                "on_exchange":   row["flow_type"] in ("CEX_INFLOW", "CEX_OUTFLOW"),
            })
        return out

    # ─── 2. Largest Single Position Peak ─────────────────────────────────────

    def get_largest_position_peak(
        self,
        ticker: str,
        whale_cache: dict | None = None,
    ) -> dict:
        """
        Three-component footprint for any ticker:
          a) largest_book_order  — biggest resting limit order in Binance L2
          b) largest_onchain     — biggest known wallet (whale buffer or cache)
          c) highest_oi_expiry   — biggest OI concentration per expiry
        Result is cached for CACHE_TTL seconds to prevent thrashing.
        """
        ticker = ticker.upper()
        now = time.monotonic()

        if ticker in self._peak_cache and (now - self._peak_ts) < self._CACHE_TTL:
            return self._peak_cache[ticker]

        result = {
            "ticker":       ticker,
            "computed_at":  datetime.now(timezone.utc).isoformat(),
            "largest_book_order": self._book_peak(ticker),
            "largest_onchain":    self._onchain_peak(ticker, whale_cache),
            "highest_oi_expiry":  self._oi_peak(ticker),
        }

        self._peak_cache[ticker] = result
        self._peak_ts = now
        return result

    def _book_peak(self, ticker: str) -> dict:
        book_df = self._book.to_polars()
        if book_df.is_empty():
            return {"available": False, "reason": "No order book data yet"}

        # Check both sides; return whichever notional is larger
        bid = largest_resting_order(book_df, ticker, "bid")
        ask = largest_resting_order(book_df, ticker, "ask")

        if bid is None and ask is None:
            return {"available": False, "reason": f"No book data for {ticker}"}

        best = max(
            [x for x in [bid, ask] if x is not None],
            key=lambda x: x["notional_usd"],
        )
        return {"available": True, **best}

    def _onchain_peak(self, ticker: str, whale_cache: dict | None) -> dict:
        # Primary: aggregate inflows from whale alert buffer
        whale_df = self._whale.to_polars()
        if not whale_df.is_empty():
            sym_df = whale_df.filter(pl.col("symbol") == ticker)
            if not sym_df.is_empty():
                top = (
                    sym_df
                    .group_by("to_addr")
                    .agg([
                        pl.col("amount_usd").sum().alias("total_usd"),
                        pl.col("to_label").last().alias("label"),
                        pl.col("blockchain").last().alias("blockchain"),
                    ])
                    .sort("total_usd", descending=True)
                    .head(1)
                )
                if not top.is_empty():
                    row = top.row(0, named=True)
                    return {
                        "available":     True,
                        "address":       row["to_addr"],
                        "label":         row["label"] or "Unknown",
                        "blockchain":    row["blockchain"],
                        "estimated_usd": round(row["total_usd"], 2),
                        "source":        "whale_alert_buffer",
                    }

        # Fallback: existing whale_tracker cache
        if whale_cache and ticker in whale_cache:
            holders = whale_cache[ticker].get("holders", [])
            if holders:
                h = holders[0]
                return {
                    "available":           True,
                    "address":             h.get("address", "N/A"),
                    "label":               h.get("label", "Unknown"),
                    "blockchain":          "unknown",
                    "estimated_pct_supply": h.get("pct", 0),
                    "source":              "whale_tracker_cache",
                }

        return {"available": False, "reason": f"No on-chain data for {ticker}"}

    def _oi_peak(self, ticker: str) -> dict:
        oi_df = self._oi.to_polars()
        if oi_df.is_empty():
            return {"available": False, "reason": "No OI data yet"}

        sym_df = oi_df.filter(pl.col("symbol") == ticker)
        if sym_df.is_empty():
            return {"available": False, "reason": f"No OI data for {ticker}"}

        by_expiry = (
            sym_df
            .group_by("expiry")
            .agg([
                pl.col("open_interest_usd").last().alias("oi_usd"),
                pl.col("open_interest_contracts").last().alias("oi_contracts"),
            ])
            .sort("oi_usd", descending=True)
        )

        if by_expiry.is_empty():
            return {"available": False, "reason": "Empty OI frame"}

        total_oi = by_expiry["oi_usd"].sum()
        top = by_expiry.head(1).row(0, named=True)
        concentration = (top["oi_usd"] / total_oi * 100) if total_oi > 0 else 0.0

        return {
            "available":               True,
            "expiry":                  top["expiry"],
            "open_interest_usd":       round(top["oi_usd"], 2),
            "open_interest_contracts": round(top["oi_contracts"], 2),
            "concentration_pct":       round(concentration, 2),
        }

    # ─── VWAP snapshot ────────────────────────────────────────────────────────

    def get_vwap_snapshot(self) -> list[dict]:
        book_df = self._book.to_polars()
        if book_df.is_empty():
            return []
        return compute_rolling_vwap(book_df).to_dicts()


# ─── Demo data ────────────────────────────────────────────────────────────────

def _build_demo_positions(top_n: int) -> list[dict]:
    """Deterministic demo whale positions while the buffer warms up."""
    out: list[dict] = []
    base_usd = 4_500_000_000.0
    flow_cycle = ["COLD_STORAGE", "CEX_INFLOW", "CEX_OUTFLOW", "UNKNOWN"]

    for i in range(top_n):
        usd   = base_usd * math.exp(-0.09 * i)
        token = _DEMO_TOKENS[i % len(_DEMO_TOKENS)]
        flow  = flow_cycle[i % 4]
        chain = _DEMO_CHAINS.get(token, "ethereum")
        addr  = abs(hash(f"addr{i}")) & 0xFFFF_FFFF

        out.append({
            "rank":          i + 1,
            "address":       f"0x{addr:08x}…{addr ^ 0xABCD:04x}",
            "label":         _DEMO_LABELS[i % len(_DEMO_LABELS)],
            "symbol":        token,
            "blockchain":    chain,
            "estimated_usd": round(usd, 2),
            "flow_type":     flow,
            "last_seen":     datetime.now(timezone.utc).isoformat(),
            "cold_storage":  flow == "COLD_STORAGE",
            "on_exchange":   flow in ("CEX_INFLOW", "CEX_OUTFLOW"),
        })
    return out
