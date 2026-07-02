"""
Live Trading Bridge — CCXT integration.
Only activated when LIVE_TRADING_ENABLED=true.
Wraps CCXT so the paper trading engine can call the same interface.
"""
import logging

log = logging.getLogger(__name__)


async def execute_market_buy(ticker: str, usd_amount: float, exchange_id: str, api_key: str, secret: str) -> dict:
    try:
        import ccxt.async_support as ccxt

        ExchangeClass = getattr(ccxt, exchange_id)
        exchange = ExchangeClass({"apiKey": api_key, "secret": secret, "enableRateLimit": True})

        symbol = f"{ticker}/USDT"
        try:
            ticker_data = await exchange.fetch_ticker(symbol)
            price = ticker_data["last"]
            qty = usd_amount / price

            order = await exchange.create_market_buy_order(symbol, qty)
            log.info(f"LIVE BUY executed: {symbol} qty={qty:.6f} ~${usd_amount:.2f}")
            return {"status": "filled", "order": order, "price": price, "qty": qty}
        finally:
            await exchange.close()

    except ImportError:
        log.error("ccxt not installed")
        return {"status": "error", "reason": "ccxt not installed"}
    except Exception as e:
        log.error(f"Live trade error: {e}")
        return {"status": "error", "reason": str(e)}


async def execute_market_sell(ticker: str, quantity: float, exchange_id: str, api_key: str, secret: str) -> dict:
    try:
        import ccxt.async_support as ccxt

        ExchangeClass = getattr(ccxt, exchange_id)
        exchange = ExchangeClass({"apiKey": api_key, "secret": secret, "enableRateLimit": True})

        symbol = f"{ticker}/USDT"
        try:
            order = await exchange.create_market_sell_order(symbol, quantity)
            log.info(f"LIVE SELL executed: {symbol} qty={quantity:.6f}")
            return {"status": "filled", "order": order}
        finally:
            await exchange.close()

    except Exception as e:
        log.error(f"Live sell error: {e}")
        return {"status": "error", "reason": str(e)}
