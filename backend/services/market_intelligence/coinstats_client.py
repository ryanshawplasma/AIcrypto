"""
CoinStats API client — normalized asset metadata.
Free-tier endpoint requires an API key for most calls.
Gracefully returns empty list when key is absent.
"""
import logging

import httpx

log = logging.getLogger(__name__)

_BASE = "https://openapiv1.coinstats.app"


async def fetch_coin_metadata(
    limit: int = 100,
    api_key: str | None = None,
) -> list[dict]:
    """
    Fetch normalized coin list from CoinStats.
    Returns a list of dicts with: symbol, name, price_usd, market_cap,
    volume_24h, change_24h, circulating_supply, rank.
    Returns [] when no key is provided or on any HTTP error.
    """
    if not api_key:
        log.debug("COINSTATS_API_KEY not set — skipping metadata fetch")
        return []

    headers = {"X-API-KEY": api_key, "accept": "application/json"}
    params  = {"limit": min(limit, 100), "currency": "USD"}

    try:
        async with httpx.AsyncClient(timeout=12, verify=False) as client:
            resp = await client.get(_BASE + "/coins", headers=headers, params=params)

        if resp.status_code == 401:
            log.warning("CoinStats: invalid API key")
            return []
        if resp.status_code != 200:
            log.warning(f"CoinStats HTTP {resp.status_code}")
            return []

        raw = resp.json()
        coins: list[dict] = raw.get("result", raw) if isinstance(raw, dict) else raw
        if not isinstance(coins, list):
            return []

        return [
            {
                "symbol":              c.get("symbol", ""),
                "name":                c.get("name", ""),
                "price_usd":           float(c.get("price",            0) or 0),
                "market_cap":          float(c.get("marketCap",        0) or 0),
                "volume_24h":          float(c.get("volume",           0) or 0),
                "change_24h":          float(c.get("priceChange1d",    0) or 0),
                "circulating_supply":  float(c.get("availableSupply",  0) or 0),
                "rank":                int(  c.get("rank",             0) or 0),
                "source":              "coinstats",
            }
            for c in coins
            if c.get("symbol")
        ]

    except Exception as e:
        log.warning(f"CoinStats fetch error: {e}")
        return []
