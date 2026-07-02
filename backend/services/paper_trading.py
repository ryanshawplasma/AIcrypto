"""
Virtual Order Book & Paper Trading Engine
- Subscribes to trade_trigger events
- Checks hype decay before entering
- Allocates max 2% of virtual balance per trade
- Applies 3% trailing stop-loss
- Publishes portfolio_update events
"""
import asyncio
import logging
from datetime import datetime, timezone

from sqlalchemy import select, update
from database import AsyncSessionLocal
from models.portfolio import Position, TradeLog
from services import signal_bus
from services.hype_decay import get_hype_stats
from services.whale_tracker import get_whale_stats
from config import get_settings

log = logging.getLogger(__name__)
settings = get_settings()

# In-memory state (synced from DB on startup)
_virtual_balance: float = settings.paper_balance_usd
_price_cache: dict[str, float] = {}   # ticker -> last known price

# Tickers to never trade (stablecoins, wrapped assets, receipt tokens)
_SKIP_TICKERS: frozenset[str] = frozenset({
    "USDT", "USDC", "BUSD", "DAI", "USDP", "TUSD", "FRAX", "LUSD", "CRVUSD",
    "GHO", "PYUSD", "RLUSD", "USDE", "USD0", "USDS", "USDY", "BFUSD", "USDF",
    "USDTB", "USDG", "USDD", "FDUSD", "USDX", "EURT", "EUROC",
    "STETH", "WBTC", "WETH", "WEETH", "CBBTC", "TBTC",  # wrapped/receipt tokens
    "UNKNOWN",
})


def get_price_cache() -> dict[str, float]:
    """Expose price cache for other services (portfolio_manager, cex_sync)."""
    return _price_cache


def update_price_cache(prices: list[dict]) -> None:
    for p in prices:
        sym = p.get("symbol", "")
        price = p.get("price")
        if sym and price:
            _price_cache[sym] = float(price)


async def _get_open_positions() -> list[Position]:
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            select(Position).where(Position.is_open == True)
        )
        return result.scalars().all()


async def _close_position(pos_id: int, close_price: float, reason: str) -> dict:
    async with AsyncSessionLocal() as session:
        result = await session.execute(select(Position).where(Position.id == pos_id))
        pos = result.scalar_one_or_none()
        if not pos:
            return {}

        pnl = (close_price - pos.entry_price) * pos.quantity
        pos.is_open = False
        pos.closed_at = datetime.now(timezone.utc)
        pos.close_price = close_price
        pos.pnl_usd = round(pnl, 4)
        pos.close_reason = reason

        log_entry = TradeLog(
            position_id=pos.id,
            ticker=pos.ticker,
            action="SELL",
            price=close_price,
            quantity=pos.quantity,
            usd_value=round(close_price * pos.quantity, 4),
            is_paper=pos.is_paper,
            note=f"Closed: {reason}",
        )
        session.add(log_entry)
        await session.commit()

        global _virtual_balance
        if pos.is_paper:
            _virtual_balance += pos.allocated_usd + pnl

        return {
            "ticker": pos.ticker,
            "pnl_usd": pnl,
            "close_price": close_price,
            "reason": reason,
        }


async def _open_position(ticker: str, price: float, signal_id: int, is_paper: bool) -> dict:
    global _virtual_balance
    from services import portfolio_manager

    # Use AI-enabled portfolio if one exists, else fall back to default paper portfolio
    ai_portfolio_id = await portfolio_manager.get_ai_enabled_portfolio_id()
    target_portfolio_id = ai_portfolio_id or portfolio_manager._default_paper_id

    allocation = _virtual_balance * settings.max_risk_per_trade_pct
    quantity = allocation / price
    stop_loss = price * (1 - settings.trailing_stop_pct)

    async with AsyncSessionLocal() as session:
        pos = Position(
            portfolio_id=target_portfolio_id,
            ticker=ticker,
            entry_price=price,
            quantity=quantity,
            allocated_usd=allocation,
            stop_loss_price=stop_loss,
            trailing_stop_pct=settings.trailing_stop_pct,
            highest_price_seen=price,
            is_open=True,
            is_paper=is_paper,
            signal_id=signal_id,
        )
        session.add(pos)

        log_entry = TradeLog(
            position_id=0,   # will be updated after flush
            ticker=ticker,
            action="BUY",
            price=price,
            quantity=quantity,
            usd_value=round(price * quantity, 4),
            is_paper=is_paper,
            note=f"Signal #{signal_id} | conf>={settings.confidence_threshold}",
        )
        session.add(log_entry)
        await session.flush()
        log_entry.position_id = pos.id
        await session.commit()

        if is_paper:
            _virtual_balance -= allocation

        return {
            "id": pos.id,
            "ticker": ticker,
            "entry_price": price,
            "quantity": quantity,
            "allocated_usd": allocation,
            "stop_loss_price": stop_loss,
        }


async def _update_trailing_stops() -> list[dict]:
    """Called whenever prices update. Adjusts trailing stops and closes breached ones."""
    closed = []
    async with AsyncSessionLocal() as session:
        result = await session.execute(select(Position).where(Position.is_open == True))
        positions = result.scalars().all()

        for pos in positions:
            current_price = _price_cache.get(pos.ticker)
            if not current_price:
                continue

            # Take profit hit
            if pos.take_profit_price and current_price >= pos.take_profit_price:
                await session.commit()
                result = await _close_position(pos.id, current_price, "take_profit")
                closed.append(result)
                continue

            # Ratchet trailing stop upward (scaled by current market regime)
            if current_price > pos.highest_price_seen:
                pos.highest_price_seen = current_price
                from services.market_regime import get_regime_stop_multiplier
                effective_pct = pos.trailing_stop_pct * get_regime_stop_multiplier()
                new_stop = current_price * (1 - effective_pct)
                if new_stop > pos.stop_loss_price:
                    pos.stop_loss_price = new_stop

            # Check stop breach
            if current_price <= pos.stop_loss_price:
                await session.commit()
                result = await _close_position(pos.id, current_price, "stop_loss")
                closed.append(result)

        await session.commit()
    return closed


async def get_portfolio_snapshot() -> dict:
    async with AsyncSessionLocal() as session:
        open_result = await session.execute(
            select(Position).where(Position.is_open == True)
        )
        open_positions = open_result.scalars().all()

        closed_result = await session.execute(
            select(Position).where(Position.is_open == False).order_by(Position.closed_at.desc()).limit(50)
        )
        closed_positions = closed_result.scalars().all()

    total_unrealized = sum(
        (_price_cache.get(p.ticker, p.entry_price) - p.entry_price) * p.quantity
        for p in open_positions
    )
    total_realized = sum((p.pnl_usd or 0) for p in closed_positions)

    return {
        "virtual_balance": round(_virtual_balance, 2),
        "unrealized_pnl": round(total_unrealized, 2),
        "realized_pnl": round(total_realized, 2),
        "net_pnl": round(total_unrealized + total_realized, 2),
        "open_positions": [
            {
                "id": p.id,
                "ticker": p.ticker,
                "entry_price": p.entry_price,
                "current_price": _price_cache.get(p.ticker, p.entry_price),
                "quantity": round(p.quantity, 6),
                "allocated_usd": round(p.allocated_usd, 2),
                "stop_loss_price": round(p.stop_loss_price, 4),
                "take_profit_price": round(p.take_profit_price, 4) if p.take_profit_price else None,
                "is_manual": bool(p.is_manual),
                "unrealized_pnl": round(
                    (_price_cache.get(p.ticker, p.entry_price) - p.entry_price) * p.quantity, 4
                ),
                "opened_at": p.opened_at.isoformat() if p.opened_at else None,
            }
            for p in open_positions
        ],
        "closed_trades": [
            {
                "id": p.id,
                "ticker": p.ticker,
                "entry_price": p.entry_price,
                "close_price": p.close_price,
                "pnl_usd": round(p.pnl_usd or 0, 4),
                "close_reason": p.close_reason,
                "closed_at": p.closed_at.isoformat() if p.closed_at else None,
            }
            for p in closed_positions
        ],
    }


# ─── Background workers ────────────────────────────────────────────────────────

async def close_all_stablecoin_positions() -> int:
    """Called at startup to clean up any stablecoin positions opened before the filter."""
    closed = 0
    async with AsyncSessionLocal() as session:
        result = await session.execute(select(Position).where(Position.is_open == True))
        positions = result.scalars().all()
        for pos in positions:
            current = _price_cache.get(pos.ticker, pos.entry_price)
            if pos.ticker.upper() in _SKIP_TICKERS or (0.90 <= (pos.entry_price) <= 1.10):
                await _close_position(pos.id, current, "stablecoin_filter")
                log.info(f"Closed stale stablecoin position: {pos.ticker}")
                closed += 1
    return closed


async def manual_open_position(
    ticker: str,
    usd_amount: float,
    stop_loss_price: float,
    take_profit_price: float | None = None,
) -> dict:
    """Place a manual paper BUY order from the trading desk UI."""
    global _virtual_balance
    from services import portfolio_manager

    ticker = ticker.upper()
    if ticker in _SKIP_TICKERS:
        raise ValueError(f"{ticker} is excluded (stablecoin / wrapped asset)")

    price = _price_cache.get(ticker)
    if not price:
        raise ValueError(f"No live price cached for {ticker} — wait for the next price tick")

    if usd_amount <= 0:
        raise ValueError("Order size must be positive")
    if usd_amount > _virtual_balance:
        raise ValueError(f"Insufficient balance: ${_virtual_balance:,.2f} available, ${usd_amount:,.2f} requested")
    if stop_loss_price >= price:
        raise ValueError(f"Stop loss ${stop_loss_price:,.4f} must be below entry ${price:,.4f}")
    if take_profit_price is not None and take_profit_price <= price:
        raise ValueError(f"Take profit ${take_profit_price:,.4f} must be above entry ${price:,.4f}")

    quantity = usd_amount / price
    trailing_stop_pct = (price - stop_loss_price) / price  # preserved as the floor distance

    async with AsyncSessionLocal() as session:
        existing = await session.execute(
            select(Position).where(Position.ticker == ticker, Position.is_open == True)
        )
        if existing.scalar_one_or_none():
            raise ValueError(f"Already have an open position for {ticker} — close it first")

        pos = Position(
            portfolio_id=portfolio_manager._default_paper_id,
            ticker=ticker,
            entry_price=price,
            quantity=quantity,
            allocated_usd=usd_amount,
            stop_loss_price=stop_loss_price,
            take_profit_price=take_profit_price,
            trailing_stop_pct=trailing_stop_pct,
            highest_price_seen=price,
            is_open=True,
            is_paper=True,
            is_manual=True,
            signal_id=None,
        )
        session.add(pos)

        log_entry = TradeLog(
            position_id=0,
            ticker=ticker,
            action="BUY",
            price=price,
            quantity=quantity,
            usd_value=round(usd_amount, 4),
            is_paper=True,
            note="Manual order from trading desk",
        )
        session.add(log_entry)
        await session.flush()
        log_entry.position_id = pos.id
        await session.commit()

        _virtual_balance -= usd_amount

        return {
            "id": pos.id,
            "ticker": ticker,
            "entry_price": price,
            "quantity": quantity,
            "allocated_usd": usd_amount,
            "stop_loss_price": stop_loss_price,
            "take_profit_price": take_profit_price,
        }


async def update_position_stops(
    pos_id: int,
    stop_loss_price: float,
    take_profit_price: float | None,
) -> dict:
    """Update SL and TP on an open position."""
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            select(Position).where(Position.id == pos_id, Position.is_open == True)
        )
        pos = result.scalar_one_or_none()
        if not pos:
            return {}
        if stop_loss_price >= pos.entry_price:
            raise ValueError("Stop loss must be below entry price")
        if take_profit_price is not None and take_profit_price <= pos.entry_price:
            raise ValueError("Take profit must be above entry price")
        pos.stop_loss_price = stop_loss_price
        pos.take_profit_price = take_profit_price
        await session.commit()
        return {
            "id": pos_id,
            "stop_loss_price": stop_loss_price,
            "take_profit_price": take_profit_price,
        }


def transfer_balance(amount: float) -> float:
    """Deposit (positive) or withdraw (negative) virtual USD. Returns new balance."""
    global _virtual_balance
    if amount == 0:
        raise ValueError("Transfer amount must be non-zero")
    new_balance = _virtual_balance + amount
    if new_balance < 0:
        raise ValueError(f"Withdrawal of ${abs(amount):,.2f} would make balance negative")
    _virtual_balance = round(new_balance, 2)
    log.info(f"Paper balance transfer: {amount:+,.2f} → new balance ${_virtual_balance:,.2f}")
    return _virtual_balance


async def close_position_by_id(pos_id: int) -> dict:
    """Manually close any open position by ID."""
    async with AsyncSessionLocal() as session:
        result = await session.execute(select(Position).where(Position.id == pos_id, Position.is_open == True))
        pos = result.scalar_one_or_none()
        if not pos:
            return {}
        price = _price_cache.get(pos.ticker, pos.entry_price)
    return await _close_position(pos_id, price, "manual_close")


async def trade_trigger_worker():
    """Listens for trade_trigger events and opens positions."""
    q = signal_bus.subscribe("trade_trigger")
    log.info("Paper trading engine listening for trade triggers")
    # Clean up any stale stablecoin positions from before the filter was added
    n = await close_all_stablecoin_positions()
    if n:
        log.info(f"Startup cleanup: closed {n} stablecoin position(s)")

    while True:
        event = await q.get()
        signal = event["data"]
        ticker = signal.get("ticker", "UNKNOWN")

        # Skip stablecoins, wrapped assets, unknown tickers
        if ticker.upper() in _SKIP_TICKERS:
            log.debug(f"Skipping {ticker}: excluded ticker")
            continue

        # Skip anything priced between $0.95–$1.05 (likely a stablecoin not in our list)
        spot = _price_cache.get(ticker)
        if spot and 0.90 <= spot <= 1.10:
            log.debug(f"Skipping {ticker}: price ${spot:.4f} in stablecoin range")
            continue

        # Gate 1 — reject if hype is already decaying
        hype = get_hype_stats(ticker)
        if hype.get("is_decaying") and hype.get("total_mentions_60m", 0) > 20:
            log.info(f"Skipping {ticker}: hype is decaying ({hype})")
            await signal_bus.publish(
                "trade_skipped",
                {"ticker": ticker, "reason": "hype_decay", "hype": hype},
            )
            continue

        # Gate 2 — reject if whales are actively distributing into concentrated holders
        whale = get_whale_stats(ticker)
        if whale.get("status") == "distributing" and whale.get("concentration_index", 0) > 55:
            log.info(f"Skipping {ticker}: whale distribution detected (conc={whale.get('concentration_index')})")
            await signal_bus.publish(
                "trade_skipped",
                {"ticker": ticker, "reason": "whale_distribution", "whale": whale},
            )
            continue

        price = _price_cache.get(ticker)
        if not price:
            log.info(f"No price for {ticker} in cache; skipping trade")
            continue

        # Check no existing open position for this ticker
        async with AsyncSessionLocal() as session:
            existing = await session.execute(
                select(Position).where(
                    Position.ticker == ticker, Position.is_open == True
                )
            )
            if existing.scalar_one_or_none():
                log.info(f"Already have open position for {ticker}; skipping")
                continue

        is_live = settings.live_trading_enabled
        position = await _open_position(ticker, price, signal.get("signal_id", 0), is_paper=not is_live)
        log.info(f"{'LIVE' if is_live else 'PAPER'} BUY {ticker} @ ${price:.4f}")

        snapshot = await get_portfolio_snapshot()
        await signal_bus.publish("portfolio_update", snapshot)
        await signal_bus.publish(
            "trade_executed",
            {
                "mode": "LIVE" if is_live else "PAPER",
                "action": "BUY",
                "ticker": ticker,
                "price": price,
                "position": position,
                "signal_confidence": signal.get("confidence"),
            },
        )


async def price_monitor_worker():
    """Subscribes to price_update and maintains trailing stops."""
    q = signal_bus.subscribe("price_update")
    log.info("Price monitor worker started")

    while True:
        event = await q.get()
        prices: list[dict] = event["data"]
        update_price_cache(prices)

        closed = await _update_trailing_stops()
        for c in closed:
            log.info(f"Stop loss triggered: {c}")
            snapshot = await get_portfolio_snapshot()
            await signal_bus.publish("portfolio_update", snapshot)
            await signal_bus.publish("stop_loss_triggered", c)

        # Broadcast portfolio every price update tick
        snapshot = await get_portfolio_snapshot()
        await signal_bus.publish("portfolio_update", snapshot)
