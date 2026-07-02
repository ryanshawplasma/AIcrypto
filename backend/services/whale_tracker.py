"""
On-Chain Whale Shadow Tracker
Derives a Whale Concentration Index and top-10 holder breakdown from public
market-cap / price-action signals. When an Etherscan API key is present it
will attempt real holder data; otherwise a deterministic mock (seeded by
symbol + rank) produces realistic-looking demo data.

Status flags:
  accumulating  — whales net-buying (price trend up + high concentration)
  distributing  — whales net-selling (price trend down + high concentration)
  neutral       — low concentration or sideways price

Publishes whale_update topic each time a price_update fires.
"""
import asyncio
import logging
import math
from datetime import datetime, timezone

import httpx

from config import get_settings
from services import signal_bus

log = logging.getLogger(__name__)
settings = get_settings()

# In-memory whale cache: symbol -> whale dict
_whale_cache: dict[str, dict] = {}


# ─── Mock Derivation ──────────────────────────────────────────────────────────

_LABEL_TIERS = [
    ["Genesis Wallet", "Foundation Reserve", "Exchange Cold Wallet", "VC Strategic Reserve", "Protocol Treasury"],
    ["Institutional Fund", "Market Maker Desk", "Exchange Hot Wallet", "DeFi Protocol", "DAO Reserve"],
    ["Whale Wallet", "OTC Block Desk", "Mining Pool", "Staking Pool", "Unknown Large Holder"],
]


def _deterministic_noise(symbol: str, salt: int, lo: float, hi: float) -> float:
    seed = (sum(ord(c) for c in symbol) * (salt + 1) * 1337) % 10_000
    return lo + (seed / 10_000) * (hi - lo)


def _build_holder_ledger(symbol: str, concentration_total: float, trend_pct: float) -> list[dict]:
    holders = []
    remaining = concentration_total
    for i in range(10):
        if i == 0:
            share = min(remaining * 0.40, _deterministic_noise(symbol, i, 18.0, 30.0))
        elif i < 3:
            share = min(remaining * 0.22, _deterministic_noise(symbol, i, 8.0, 15.0))
        else:
            share = min(remaining * 0.12, _deterministic_noise(symbol, i, 2.0, 7.0))
        share = round(max(0.5, min(share, remaining - (9 - i) * 0.5)), 2)
        remaining = max(0.0, remaining - share)

        tier = 0 if i == 0 else (1 if i < 3 else 2)
        seed_i = int(_deterministic_noise(symbol, i * 7, 0, 5))
        label = _LABEL_TIERS[tier][seed_i % len(_LABEL_TIERS[tier])]

        # Each holder's 24h flow tracks the broad trend with individual noise
        holder_flow = round(trend_pct * _deterministic_noise(symbol, i + 99, 0.6, 1.4), 2)

        addr_seed = abs(hash(f"{symbol}{i}")) % (16 ** 8)
        holders.append({
            "rank": i + 1,
            "address": f"0x{addr_seed:08x}…{(addr_seed ^ 0xABCD):04x}",
            "label": label,
            "pct": share,
            "change_24h_pct": holder_flow,
        })

    return holders


def _derive_whale_data(
    symbol: str,
    rank: int,
    price_change_24h: float,
    volume_24h: float,
) -> dict:
    """Derive realistic whale concentration from public market metrics."""
    # Base concentration: large-caps tend toward institutional concentration
    if rank <= 5:
        base = 72.0
    elif rank <= 20:
        base = 60.0
    elif rank <= 50:
        base = 48.0
    else:
        base = 36.0

    noise = _deterministic_noise(symbol, 0, -8.0, 8.0)
    concentration_index = round(max(15.0, min(95.0, base + noise)), 1)

    # Determine status from price action magnitude
    abs_chg = abs(price_change_24h)
    if abs_chg < 1.5:
        status = "neutral"
    elif price_change_24h >= 1.5:
        status = "accumulating" if concentration_index > 45 else "neutral"
    else:
        status = "distributing" if concentration_index > 45 else "neutral"

    holders = _build_holder_ledger(symbol, concentration_index, price_change_24h)

    return {
        "symbol": symbol,
        "rank": rank,
        "concentration_index": concentration_index,
        "status": status,
        "net_flow_24h_pct": round(price_change_24h, 2),
        "top10_pct": round(concentration_index, 1),
        "holders": holders,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }


# ─── Etherscan Real Data (optional) ───────────────────────────────────────────

async def _try_etherscan_holders(symbol: str) -> list[dict] | None:
    """
    Attempt to fetch real top-holder data from Etherscan.
    Only runs if ETHERSCAN_API_KEY is configured.
    Returns None if unavailable or fails.
    """
    # Placeholder: extend with real contract address lookup
    return None


# ─── Public API ───────────────────────────────────────────────────────────────

def get_whale_stats(symbol: str) -> dict:
    return _whale_cache.get(symbol.upper(), {})


def get_all_whale_stats() -> list[dict]:
    return sorted(_whale_cache.values(), key=lambda x: x.get("concentration_index", 0), reverse=True)


async def _refresh_all(coins: list[dict]) -> list[dict]:
    results = []
    for coin in coins:
        symbol = coin.get("symbol", "").upper()
        if not symbol:
            continue
        rank = coin.get("rank") or 100
        change = coin.get("change_24h") or 0.0
        volume = coin.get("volume_24h") or 0.0

        real = await _try_etherscan_holders(symbol)
        if real is not None:
            data = real
        else:
            data = _derive_whale_data(symbol, rank, change, volume)

        _whale_cache[symbol] = data
        results.append(data)

    return results


_DEMO_SEED: list[tuple] = [
    # (symbol, rank, change_24h, volume_24h)
    ("BTC",  1,   4.2, 35_000_000_000), ("ETH",  2,   2.1, 18_000_000_000),
    ("BNB",  3,  -0.8,  2_800_000_000), ("SOL",  4,   5.7,  4_100_000_000),
    ("XRP",  5,   1.3,  3_200_000_000), ("USDC", 6,   0.0,  8_900_000_000),
    ("STETH",7,   2.0,  1_200_000_000), ("ADA",  8,  -1.5,  1_100_000_000),
    ("AVAX", 9,   3.4,  1_800_000_000), ("DOGE",10,   6.2,  2_400_000_000),
    ("TRX", 11,   0.5,    900_000_000), ("LINK",12,   2.8,  1_500_000_000),
    ("DOT", 13,  -2.1,    700_000_000), ("MATIC",14,  1.9,  1_200_000_000),
    ("SHIB",15,   8.4,  1_100_000_000), ("LTC", 16,  -0.3,    800_000_000),
    ("DAI", 17,   0.0,  2_100_000_000), ("UNI", 18,   1.2,    500_000_000),
    ("ATOM",19,  -1.8,    600_000_000), ("ETC", 20,   0.7,    400_000_000),
]


async def _seed_demo_cache() -> None:
    """Pre-populate cache with top-20 coins so API responds immediately on startup."""
    for symbol, rank, change, volume in _DEMO_SEED:
        _whale_cache[symbol] = _derive_whale_data(symbol, rank, change, volume)
    log.info(f"Whale demo cache seeded with {len(_whale_cache)} coins")


async def run_forever():
    """Recomputes whale stats on every price_update event, publishes whale_update."""
    log.info("Whale tracker started")
    await _seed_demo_cache()
    q = signal_bus.subscribe("price_update")

    while True:
        try:
            event = await asyncio.wait_for(q.get(), timeout=90.0)
            coins: list[dict] = event["data"]
            stats = await _refresh_all(coins)
            await signal_bus.publish("whale_update", stats)
            log.debug(f"Whale stats refreshed for {len(stats)} coins")
        except asyncio.TimeoutError:
            if _whale_cache:
                await signal_bus.publish("whale_update", get_all_whale_stats())
        except Exception:
            log.exception("Whale tracker error")
