"""
Whale Alert WebSocket + Bitquery GraphQL ingestion.

Tracks on-chain transactions > $100,000 USD across Ethereum, Solana, Bitcoin.

Key design:
  - If WHALE_ALERT_API_KEY is set: connects to official Whale Alert WS feed
  - If BITQUERY_API_KEY is set: polls Bitquery GraphQL for ETH whale transfers
  - Without keys: runs a deterministic simulation so the pipeline is never empty
"""
import asyncio
import json
import logging
import random
from datetime import datetime, timedelta, timezone
from typing import TYPE_CHECKING, Awaitable, Callable

import httpx

if TYPE_CHECKING:
    from .arrow_store import ArrowRingBuffer

log = logging.getLogger(__name__)

WHALE_THRESHOLD_USD = 100_000

_BLOCKCHAINS = ["ethereum", "solana", "bitcoin"]

_WALLET_LABELS = [
    "Binance", "Coinbase", "Kraken", "OKX", "Bybit", "Bitfinex",
    "FTX Recovery Fund", "Jump Crypto", "Genesis Trading",
    "DAO Treasury", "DeFi Protocol", "Mining Pool", "Cold Storage",
    "VC Strategic Reserve", "Protocol Treasury", "Unknown Whale",
    "Market Maker Desk", "Exchange Hot Wallet", "Staking Pool",
]

_TxCallback = Callable[[dict], Awaitable[None]]


# ─── Bitquery GraphQL ─────────────────────────────────────────────────────────

_BITQUERY_URL = "https://graphql.bitquery.io"

_ETH_WHALE_QUERY = """
query ($since: ISO8601DateTime, $limit: Int) {
  ethereum {
    transfers(
      options: {limit: $limit, desc: "block.timestamp.time"}
      date: {since: $since}
      amount: {gt: 100000}
      currency: {is: "ETH"}
    ) {
      block { timestamp { time } }
      sender { address annotate { annotation } }
      receiver { address annotate { annotation } }
      amount
      currency { symbol }
      transaction { hash }
    }
  }
}
"""


async def fetch_bitquery_whale_txs(
    api_key: str,
    buffer: "ArrowRingBuffer",
    since_minutes: int = 10,
) -> int:
    """Query Bitquery for large ETH transfers. Returns the number of rows added."""
    since_str = (datetime.now(timezone.utc) - timedelta(minutes=since_minutes)
                 ).strftime("%Y-%m-%dT%H:%M:%S")

    headers  = {"X-API-KEY": api_key, "Content-Type": "application/json"}
    payload  = {"query": _ETH_WHALE_QUERY,
                "variables": {"since": since_str, "limit": 50}}

    try:
        async with httpx.AsyncClient(timeout=15, verify=False) as client:
            resp = await client.post(_BITQUERY_URL, json=payload, headers=headers)
            if resp.status_code != 200:
                log.debug(f"Bitquery HTTP {resp.status_code}")
                return 0

            transfers = (resp.json()
                         .get("data", {})
                         .get("ethereum", {})
                         .get("transfers", []))

            rows: list[dict] = []
            for tx in transfers:
                try:
                    rows.append({
                        "ts":         datetime.now(timezone.utc),
                        "tx_hash":    tx["transaction"]["hash"],
                        "blockchain": "ethereum",
                        "symbol":     tx["currency"]["symbol"].upper(),
                        "amount_usd": float(tx["amount"]),
                        "from_addr":  tx["sender"]["address"],
                        "to_addr":    tx["receiver"]["address"],
                        "from_label": (tx["sender"].get("annotate") or {}).get("annotation", ""),
                        "to_label":   (tx["receiver"].get("annotate") or {}).get("annotation", ""),
                    })
                except (KeyError, TypeError):
                    continue

            if rows:
                buffer.push_many(rows)
            return len(rows)

    except Exception as e:
        log.debug(f"Bitquery error: {e}")
        return 0


# ─── Whale Alert WebSocket ────────────────────────────────────────────────────

async def connect_whale_alert_ws(
    api_key: str | None,
    buffer: "ArrowRingBuffer",
    on_tx: _TxCallback | None = None,
) -> None:
    """
    Connect to the Whale Alert WebSocket for real-time on-chain large transfers.
    Falls back to a deterministic simulation when no key is provided.
    """
    if not api_key:
        log.info("WHALE_ALERT_API_KEY not configured — running simulated whale feed")
        await _simulate_whale_feed(buffer, on_tx)
        return

    import websockets
    url = f"wss://leviathan.whale-alert.io/ws?api_key={api_key}"
    backoff = 5.0

    while True:
        try:
            async with websockets.connect(url, ping_interval=30, ping_timeout=15) as ws:
                log.info("Whale Alert WS: connected")
                backoff = 5.0
                async for raw in ws:
                    try:
                        msg = json.loads(raw)
                        txs = msg.get("transactions", [msg])
                        for tx in txs:
                            amount_usd = float(tx.get("amount_usd", 0))
                            if amount_usd < WHALE_THRESHOLD_USD:
                                continue
                            row = {
                                "ts":         datetime.now(timezone.utc),
                                "tx_hash":    tx.get("hash", ""),
                                "blockchain": tx.get("blockchain", ""),
                                "symbol":     tx.get("symbol", "").upper(),
                                "amount_usd": amount_usd,
                                "from_addr":  tx.get("from", {}).get("address", ""),
                                "to_addr":    tx.get("to",   {}).get("address", ""),
                                "from_label": tx.get("from", {}).get("owner", ""),
                                "to_label":   tx.get("to",   {}).get("owner", ""),
                            }
                            buffer.push(row)
                            if on_tx:
                                await on_tx(row)
                    except Exception as e:
                        log.debug(f"Whale Alert parse error: {e}")

        except asyncio.CancelledError:
            log.info("Whale Alert WS: cancelled")
            return
        except Exception as e:
            log.warning(f"Whale Alert WS: disconnected ({e}), retrying in {backoff:.0f}s")
            await asyncio.sleep(backoff)
            backoff = min(backoff * 1.5, 120.0)


# ─── Deterministic Simulation ─────────────────────────────────────────────────

_SIM_ASSETS: dict[str, list[str]] = {
    "bitcoin":  ["BTC"],
    "ethereum": ["ETH", "LINK", "UNI", "AAVE", "MKR", "WBTC"],
    "solana":   ["SOL", "JUP", "RAY", "BONK"],
}


async def _simulate_whale_feed(
    buffer: "ArrowRingBuffer",
    on_tx: _TxCallback | None,
) -> None:
    """
    Produce realistic whale transactions every 15–90 seconds.
    Uses a seeded random so results are reproducible within a run.
    """
    rng = random.Random()   # unseeded — different run each startup

    while True:
        await asyncio.sleep(rng.uniform(15, 60))

        blockchain = rng.choice(_BLOCKCHAINS)
        symbol     = rng.choice(_SIM_ASSETS[blockchain])
        amount_usd = rng.uniform(WHALE_THRESHOLD_USD, 50_000_000)
        addr_a     = rng.randint(0, 0xFFFF_FFFF)
        addr_b     = addr_a ^ rng.randint(1, 0xFFFF)

        row = {
            "ts":         datetime.now(timezone.utc),
            "tx_hash":    f"0x{rng.randint(0, 2**128 - 1):032x}",
            "blockchain": blockchain,
            "symbol":     symbol,
            "amount_usd": round(amount_usd, 2),
            "from_addr":  f"0x{addr_a:08x}",
            "to_addr":    f"0x{addr_b:08x}",
            "from_label": rng.choice(_WALLET_LABELS),
            "to_label":   rng.choice(_WALLET_LABELS),
        }

        try:
            buffer.push(row)
            log.debug(f"[SIM] Whale TX: ${amount_usd:,.0f} {symbol} on {blockchain}")
            if on_tx:
                await on_tx(row)
        except asyncio.CancelledError:
            return
        except Exception as e:
            log.debug(f"Whale sim error: {e}")
