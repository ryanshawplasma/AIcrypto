"""
CoinGecko Fetcher Service
- Polls top-100 coins by market cap every 5 minutes
- Tracks new listings (coins that appear fresh in top-100)
- Publishes price_update and new_listing events to the signal bus
"""
import asyncio
import logging
from datetime import datetime, timezone

import httpx
from sqlalchemy import select, delete
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from config import get_settings
from database import AsyncSessionLocal
from models.hype import Top100Coin
from services import signal_bus

log = logging.getLogger(__name__)
settings = get_settings()

BASE_URL = "https://api.coingecko.com/api/v3"
_known_coin_ids: set[str] = set()


async def _fetch_top100() -> list[dict]:
    headers = {}
    if settings.coingecko_api_key:
        headers["x-cg-demo-api-key"] = settings.coingecko_api_key

    params = {
        "vs_currency": "usd",
        "order": "market_cap_desc",
        "per_page": 100,
        "page": 1,
        "sparkline": False,
        "price_change_percentage": "24h",
    }

    # verify=False needed on Windows when system cert store is incomplete
    async with httpx.AsyncClient(timeout=15, verify=False) as client:
        resp = await client.get(f"{BASE_URL}/coins/markets", params=params, headers=headers)
        resp.raise_for_status()
        return resp.json()


async def _upsert_coins(coins: list[dict]) -> list[str]:
    """Persist coins; return list of newly appeared coin_ids."""
    global _known_coin_ids
    new_ids: list[str] = []

    async with AsyncSessionLocal() as session:
        for c in coins:
            coin_id = c.get("id", "")
            if coin_id not in _known_coin_ids:
                new_ids.append(coin_id)

            stmt = sqlite_insert(Top100Coin).values(
                coin_id=coin_id,
                symbol=c.get("symbol", "").upper(),
                name=c.get("name", ""),
                current_price=c.get("current_price"),
                market_cap_rank=c.get("market_cap_rank"),
                price_change_24h=c.get("price_change_percentage_24h"),
                volume_24h=c.get("total_volume"),
                updated_at=datetime.now(timezone.utc),
            ).on_conflict_do_update(
                index_elements=["coin_id"],
                set_={
                    "current_price": c.get("current_price"),
                    "market_cap_rank": c.get("market_cap_rank"),
                    "price_change_24h": c.get("price_change_percentage_24h"),
                    "volume_24h": c.get("total_volume"),
                    "updated_at": datetime.now(timezone.utc),
                },
            )
            await session.execute(stmt)
        await session.commit()

    _known_coin_ids = {c["id"] for c in coins}
    return new_ids


async def get_top100_symbols() -> set[str]:
    async with AsyncSessionLocal() as session:
        result = await session.execute(select(Top100Coin.symbol))
        return {row[0] for row in result.fetchall()}


async def get_top100_snapshot() -> list[dict]:
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            select(Top100Coin).order_by(Top100Coin.market_cap_rank)
        )
        coins = result.scalars().all()
        return [
            {
                "coin_id": c.coin_id,
                "symbol": c.symbol,
                "name": c.name,
                "price": c.current_price,
                "rank": c.market_cap_rank,
                "change_24h": c.price_change_24h,
                "volume_24h": c.volume_24h,
            }
            for c in coins
        ]


async def run_forever():
    log.info("CoinGecko fetcher started")
    while True:
        try:
            coins = await _fetch_top100()
            new_ids = await _upsert_coins(coins)

            coin_map = {c["id"]: c for c in coins}

            # Publish full price update snapshot
            await signal_bus.publish(
                "price_update",
                [
                    {
                        "symbol": c.get("symbol", "").upper(),
                        "price": c.get("current_price"),
                        "change_24h": c.get("price_change_percentage_24h"),
                        "volume_24h": c.get("total_volume"),
                        "rank": c.get("market_cap_rank"),
                    }
                    for c in coins
                ],
            )

            # Fire new_listing events
            for coin_id in new_ids:
                c = coin_map.get(coin_id, {})
                log.info(f"NEW LISTING detected: {c.get('symbol')}")
                await signal_bus.publish(
                    "raw_text",
                    {
                        "text": f"NEW LISTING on CoinGecko top-100: {c.get('name')} ({c.get('symbol','').upper()}). Ranked #{c.get('market_cap_rank')}.",
                        "source": "coingecko_listing",
                        "handle": "coingecko",
                        "ticker_hint": c.get("symbol", "").upper(),
                        "catalyst": "listing",
                    },
                )

        except Exception:
            log.exception("CoinGecko fetch error")

        await asyncio.sleep(300)  # 5 minutes
