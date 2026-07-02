"""
CEX portfolio sync via CCXT.
Runs every 5 minutes for all cex_api type portfolios.
"""
import asyncio
import json
import logging

from database import AsyncSessionLocal
from models.portfolio import Portfolio
from services import signal_bus
from sqlalchemy import select

log = logging.getLogger(__name__)

try:
    import ccxt.async_support as ccxt
    HAS_CCXT = True
except ImportError:
    HAS_CCXT = False
    log.warning("ccxt not installed — CEX sync disabled. Run: pip install ccxt")

_STABLECOINS = frozenset({"USDT", "USDC", "BUSD", "DAI", "FDUSD", "TUSD", "USDP"})


async def _get_vwap_entry(exchange, ticker: str) -> float | None:
    """Compute VWAP buy price from recent trade history."""
    try:
        symbol = f"{ticker}/USDT"
        await exchange.load_markets()
        if symbol not in exchange.markets:
            return None
        trades = await exchange.fetch_my_trades(symbol, limit=200)
        buys = [t for t in trades if t.get("side") == "buy"]
        if not buys:
            return None
        total_qty = sum(t["amount"] for t in buys)
        total_cost = sum(t["amount"] * t["price"] for t in buys)
        return round(total_cost / total_qty, 8) if total_qty > 0 else None
    except Exception:
        return None


async def sync_cex_portfolio(portfolio_id: int, creds: dict) -> list[dict]:
    """Fetch live balances from a CEX via CCXT. Returns raw holding dicts."""
    if not HAS_CCXT:
        return []

    exchange_id = creds.get("exchange_id", "binance")
    api_key = creds.get("api_key", "")
    secret = creds.get("secret", "")

    if not api_key or not secret:
        log.warning(f"Missing credentials for CEX portfolio {portfolio_id}")
        return []

    exchange_cls = getattr(ccxt, exchange_id, None)
    if exchange_cls is None:
        log.error(f"Unknown CCXT exchange: {exchange_id}")
        return []

    exchange = exchange_cls({"apiKey": api_key, "secret": secret, "enableRateLimit": True})
    holdings: list[dict] = []

    try:
        balance = await exchange.fetch_balance()
        total_section = balance.get("total", {})

        for ticker, qty in total_section.items():
            if not qty or float(qty) <= 0:
                continue
            if ticker in _STABLECOINS:
                continue
            qty = float(qty)
            avg_entry = await _get_vwap_entry(exchange, ticker)
            holdings.append({"ticker": ticker, "quantity": qty, "avg_entry_price": avg_entry})

        log.info(f"CEX sync (portfolio {portfolio_id}): found {len(holdings)} holdings on {exchange_id}")
    except Exception as e:
        log.error(f"CEX sync failed for portfolio {portfolio_id}: {e}")
    finally:
        await exchange.close()

    return holdings


async def run_forever():
    """Background worker: sync all CEX portfolios every 5 minutes."""
    log.info("CEX sync worker started (300s interval)")
    await asyncio.sleep(15)   # Let other services initialize first

    while True:
        try:
            async with AsyncSessionLocal() as session:
                result = await session.execute(
                    select(Portfolio).where(Portfolio.type == "cex_api")
                )
                portfolios = [(p.id, json.loads(p.credentials_json or "{}")) for p in result.scalars().all()]

            from services.portfolio_manager import upsert_holdings
            for pid, creds in portfolios:
                try:
                    holdings = await sync_cex_portfolio(pid, creds)
                    if holdings:
                        nav = await upsert_holdings(pid, holdings)
                        await signal_bus.publish("portfolio_sync_complete", {
                            "portfolio_id": pid,
                            "type": "cex_api",
                            "holding_count": len(holdings),
                            "nav_usd": nav,
                        })
                except Exception as e:
                    log.error(f"CEX portfolio {pid} sync error: {e}")

        except Exception as e:
            log.error(f"CEX sync worker error: {e}")

        await asyncio.sleep(300)
