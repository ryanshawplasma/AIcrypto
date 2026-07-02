from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, desc
from pydantic import BaseModel

from database import get_db
from models.signal import AISignalRecord
from models.portfolio import Position, TradeLog
from config import get_settings
from services.coingecko import get_top100_snapshot
from services.influencer_tracker import get_leaderboard
from services.hype_decay import get_all_hype_stats
from services.paper_trading import (
    get_portfolio_snapshot, close_position_by_id,
    manual_open_position, update_position_stops, transfer_balance,
)
from services.whale_tracker import get_all_whale_stats, get_whale_stats
from services.portfolio_manager import (
    get_all_portfolios,
    get_portfolio_holdings,
    create_portfolio as _create_portfolio,
    delete_portfolio as _delete_portfolio,
    rename_portfolio as _rename_portfolio,
    set_ai_trading as _set_ai_trading,
)
from services import cex_sync, onchain_sync, signal_bus
from services.strategy_compiler import (
    compile_strategy as _compile_strategy,
    save_strategy as _save_strategy,
    list_strategies as _list_strategies,
    toggle_strategy as _toggle_strategy,
    delete_strategy as _delete_strategy,
)
from services.market_regime import get_current_regime
from services.risk_shield import (
    validate_order_for_execution as _rs_validate,
    get_risk_status as _rs_status,
    manual_unlock as _rs_unlock,
    EmotionalTiltException,
    DailyDrawdownException,
)

router = APIRouter(prefix="/api")
settings = get_settings()


# ─── Config / Kill-Switch ─────────────────────────────────────────────────────

class TradingModeRequest(BaseModel):
    live_enabled: bool


@router.get("/config")
async def get_config():
    return {
        "live_trading_enabled": settings.live_trading_enabled,
        "confidence_threshold": settings.confidence_threshold,
        "max_risk_per_trade_pct": settings.max_risk_per_trade_pct,
        "trailing_stop_pct": settings.trailing_stop_pct,
        "paper_balance_usd": settings.paper_balance_usd,
    }


@router.post("/config/trading-mode")
async def set_trading_mode(req: TradingModeRequest):
    settings.live_trading_enabled = req.live_enabled
    await signal_bus.publish(
        "config_update",
        {"live_trading_enabled": req.live_enabled},
    )
    return {"live_trading_enabled": settings.live_trading_enabled}


# ─── Signals ──────────────────────────────────────────────────────────────────

@router.get("/signals")
async def list_signals(limit: int = 50, db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(AISignalRecord).order_by(desc(AISignalRecord.created_at)).limit(limit)
    )
    rows = result.scalars().all()
    return [
        {
            "id": r.id,
            "ticker": r.ticker,
            "is_top100": r.is_top100,
            "catalyst": r.catalyst,
            "sentiment": r.sentiment,
            "confidence": r.confidence,
            "sarcasm_detected": r.sarcasm_detected,
            "extracted_text_summary": r.extracted_text_summary,
            "source_handle": r.source_handle,
            "created_at": r.created_at.isoformat() if r.created_at else None,
        }
        for r in rows
    ]


# ─── Portfolio ────────────────────────────────────────────────────────────────

@router.get("/portfolio")
async def get_portfolio():
    return await get_portfolio_snapshot()


@router.post("/portfolio/close/{pos_id}")
async def close_position(pos_id: int):
    result = await close_position_by_id(pos_id)
    if not result:
        raise HTTPException(status_code=404, detail=f"No open position with id={pos_id}")
    snapshot = await get_portfolio_snapshot()
    await signal_bus.publish("portfolio_update", snapshot)
    return result


class ManualOrderRequest(BaseModel):
    ticker: str
    usd_amount: float
    stop_loss_price: float
    take_profit_price: float | None = None


class UpdateStopsRequest(BaseModel):
    stop_loss_price: float
    take_profit_price: float | None = None


@router.post("/paper/order")
async def place_manual_order(req: ManualOrderRequest):
    # ── Risk Shield: validate before execution ────────────────────────────────
    from services.paper_trading import _virtual_balance
    snapshot_pre = await get_portfolio_snapshot()
    unrealized   = snapshot_pre.get("unrealized_pnl", 0.0)
    try:
        from services.portfolio_manager import _default_paper_id
        if _default_paper_id:
            await _rs_validate(_default_paper_id, _virtual_balance, unrealized)
    except EmotionalTiltException as exc:
        raise HTTPException(
            status_code=423,
            detail={
                "type": "COGNITIVE_LOCKOUT",
                "message": exc.message,
                "lockout_until": exc.lockout_until.isoformat() if exc.lockout_until else None,
            },
        )
    except DailyDrawdownException as exc:
        raise HTTPException(
            status_code=429,
            detail={
                "type": "DAILY_DRAWDOWN_GATE",
                "message": exc.message,
                "loss_pct": round(exc.current_loss_pct * 100, 2),
            },
        )
    # ─────────────────────────────────────────────────────────────────────────
    try:
        pos = await manual_open_position(
            req.ticker, req.usd_amount, req.stop_loss_price, req.take_profit_price
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    snapshot = await get_portfolio_snapshot()
    await signal_bus.publish("portfolio_update", snapshot)
    return pos


@router.post("/paper/sell/{ticker}")
async def sell_by_ticker(ticker: str):
    """Close an open paper position by ticker symbol."""
    from database import AsyncSessionLocal
    from models.portfolio import Position as Pos
    from sqlalchemy import select as _sel
    ticker = ticker.upper()
    async with AsyncSessionLocal() as sess:
        res = await sess.execute(_sel(Pos).where(Pos.ticker == ticker, Pos.is_open == True))
        pos = res.scalar_one_or_none()
        if not pos:
            raise HTTPException(status_code=404, detail=f"No open position for {ticker}")
        pos_id = pos.id
    result = await close_position_by_id(pos_id)
    if not result:
        raise HTTPException(status_code=404, detail=f"Could not close position for {ticker}")
    snapshot = await get_portfolio_snapshot()
    await signal_bus.publish("portfolio_update", snapshot)
    return result


class TransferRequest(BaseModel):
    amount: float  # positive = deposit, negative = withdraw


@router.post("/paper/transfer")
async def paper_transfer(req: TransferRequest):
    """Deposit or withdraw virtual USD from the paper trading balance."""
    try:
        new_balance = transfer_balance(req.amount)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    snapshot = await get_portfolio_snapshot()
    await signal_bus.publish("portfolio_update", snapshot)
    return {"new_balance": new_balance, "transferred": req.amount}


@router.patch("/paper/positions/{pos_id}")
async def update_stops(pos_id: int, req: UpdateStopsRequest):
    try:
        result = await update_position_stops(pos_id, req.stop_loss_price, req.take_profit_price)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if not result:
        raise HTTPException(status_code=404, detail=f"No open position with id={pos_id}")
    snapshot = await get_portfolio_snapshot()
    await signal_bus.publish("portfolio_update", snapshot)
    return result


@router.get("/trades")
async def list_trades(limit: int = 100, db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(TradeLog).order_by(desc(TradeLog.created_at)).limit(limit)
    )
    rows = result.scalars().all()
    return [
        {
            "id": r.id,
            "position_id": r.position_id,
            "ticker": r.ticker,
            "action": r.action,
            "price": r.price,
            "quantity": r.quantity,
            "usd_value": r.usd_value,
            "is_paper": r.is_paper,
            "note": r.note,
            "created_at": r.created_at.isoformat() if r.created_at else None,
        }
        for r in rows
    ]


# ─── Market Data ──────────────────────────────────────────────────────────────

@router.get("/top100")
async def top100():
    return await get_top100_snapshot()


@router.get("/hype")
async def hype_stats():
    return get_all_hype_stats()


# ─── Influencer Scorecard ─────────────────────────────────────────────────────

@router.get("/influencers")
async def influencers(limit: int = 20):
    return await get_leaderboard(limit)


# ─── Portfolio Entities ───────────────────────────────────────────────────────

class CreatePortfolioRequest(BaseModel):
    name: str
    type: str   # paper | cex_api | on_chain_address
    credentials: dict = {}


@router.get("/portfolios")
async def list_portfolios():
    return await get_all_portfolios()


@router.post("/portfolios")
async def create_new_portfolio(req: CreatePortfolioRequest):
    if req.type not in ("paper", "cex_api", "on_chain_address"):
        raise HTTPException(status_code=400, detail="type must be paper | cex_api | on_chain_address")
    return await _create_portfolio(req.name, req.type, req.credentials)


class RenamePortfolioRequest(BaseModel):
    name: str


@router.patch("/portfolios/{portfolio_id}")
async def rename_portfolio_route(portfolio_id: int, req: RenamePortfolioRequest):
    if not req.name.strip():
        raise HTTPException(status_code=400, detail="Name cannot be empty")
    result = await _rename_portfolio(portfolio_id, req.name.strip())
    if not result:
        raise HTTPException(status_code=404, detail=f"No portfolio with id={portfolio_id}")
    return result


class AiTradingRequest(BaseModel):
    enabled: bool


@router.patch("/portfolios/{portfolio_id}/ai-trading")
async def toggle_ai_trading(portfolio_id: int, req: AiTradingRequest):
    try:
        result = await _set_ai_trading(portfolio_id, req.enabled)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if not result:
        raise HTTPException(status_code=404, detail=f"No portfolio with id={portfolio_id}")
    return result


@router.delete("/portfolios/{portfolio_id}")
async def remove_portfolio(portfolio_id: int):
    ok = await _delete_portfolio(portfolio_id)
    if not ok:
        raise HTTPException(status_code=404, detail=f"No portfolio with id={portfolio_id}")
    return {"deleted": portfolio_id}


@router.get("/portfolios/{portfolio_id}/holdings")
async def portfolio_holdings(portfolio_id: int):
    return await get_portfolio_holdings(portfolio_id)


@router.post("/portfolios/{portfolio_id}/sync")
async def trigger_portfolio_sync(portfolio_id: int):
    """Trigger an immediate sync for a CEX or on-chain portfolio."""
    import json
    from database import AsyncSessionLocal
    from models.portfolio import Portfolio as PortfolioModel
    from sqlalchemy import select as sa_select
    from services.portfolio_manager import upsert_holdings

    async with AsyncSessionLocal() as session:
        result = await session.execute(sa_select(PortfolioModel).where(PortfolioModel.id == portfolio_id))
        p = result.scalar_one_or_none()
        if not p:
            raise HTTPException(status_code=404, detail=f"No portfolio with id={portfolio_id}")
        ptype = p.type
        creds = json.loads(p.credentials_json or "{}")

    if ptype == "cex_api":
        holdings = await cex_sync.sync_cex_portfolio(portfolio_id, creds)
    elif ptype == "on_chain_address":
        holdings = await onchain_sync.sync_onchain_portfolio(portfolio_id, creds)
    else:
        # Paper — compute from open positions
        holdings = []

    nav = 0.0
    if holdings:
        nav = await upsert_holdings(portfolio_id, holdings)

    await signal_bus.publish("portfolio_sync_complete", {
        "portfolio_id": portfolio_id,
        "type": ptype,
        "holding_count": len(holdings),
        "nav_usd": nav,
    })
    return {"portfolio_id": portfolio_id, "synced": len(holdings), "nav_usd": nav}


# ─── Whale Tracker ────────────────────────────────────────────────────────────

@router.get("/whale")
async def whale_stats_all():
    return get_all_whale_stats()


@router.get("/whale/{symbol}")
async def whale_stats_single(symbol: str):
    data = get_whale_stats(symbol.upper())
    if not data:
        raise HTTPException(status_code=404, detail=f"No whale data for {symbol}")
    return data


# ─── Strategy Compiler ────────────────────────────────────────────────────────

class CompileRequest(BaseModel):
    raw_text: str


class ToggleRequest(BaseModel):
    active: bool


@router.post("/strategies/compile")
async def compile_only(req: CompileRequest):
    """Compile plain English → strategy JSON without saving."""
    if not req.raw_text.strip():
        raise HTTPException(status_code=400, detail="raw_text cannot be empty")
    try:
        compiled = await _compile_strategy(req.raw_text)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return compiled


@router.post("/strategies")
async def create_strategy(req: CompileRequest):
    """Compile plain English → JSON and persist as an active strategy."""
    if not req.raw_text.strip():
        raise HTTPException(status_code=400, detail="raw_text cannot be empty")
    try:
        compiled = await _compile_strategy(req.raw_text)
        saved = await _save_strategy(req.raw_text, compiled)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return saved


@router.get("/strategies")
async def list_all_strategies():
    return await _list_strategies()


@router.patch("/strategies/{strategy_id}/toggle")
async def toggle_strategy_route(strategy_id: int, req: ToggleRequest):
    result = await _toggle_strategy(strategy_id, req.active)
    if not result:
        raise HTTPException(status_code=404, detail=f"No strategy with id={strategy_id}")
    return result


@router.delete("/strategies/{strategy_id}")
async def delete_strategy_route(strategy_id: int):
    ok = await _delete_strategy(strategy_id)
    if not ok:
        raise HTTPException(status_code=404, detail=f"No strategy with id={strategy_id}")
    return {"deleted": strategy_id}


# ─── Market Regime ────────────────────────────────────────────────────────────

@router.get("/regime")
async def get_regime():
    """Current market regime (BB Width, ATR, ADX for BTC/ETH)."""
    return get_current_regime()


# ─── Strategist Asset Chat ────────────────────────────────────────────────────

class ChatRequest(BaseModel):
    ticker: str
    message: str


@router.post("/chat/asset")
async def asset_chat(req: ChatRequest):
    """AI strategist chat grounded in live data for the selected asset."""
    import anthropic
    from services.paper_trading import get_price_cache
    from services.hype_decay import get_hype_stats
    from services.whale_tracker import get_whale_stats
    from services.coingecko import get_top100_snapshot

    ticker = req.ticker.upper()
    prices_raw = await get_top100_snapshot()
    price_row = next((p for p in prices_raw if p["symbol"] == ticker), None)

    price      = get_price_cache().get(ticker)
    change_24h = price_row["change_24h"] if price_row else None
    volume_24h = price_row["volume_24h"] if price_row else None
    rank       = price_row["rank"] if price_row else None

    hype  = get_hype_stats(ticker)
    whale = get_whale_stats(ticker) or {}
    regime_data = get_current_regime()

    # Recent AI signals for this ticker
    from database import AsyncSessionLocal as _ASL
    async with _ASL() as sess:
        sig_result = await sess.execute(
            select(AISignalRecord)
            .where(AISignalRecord.ticker == ticker)
            .order_by(desc(AISignalRecord.created_at))
            .limit(8)
        )
        recent_signals = sig_result.scalars().all()

    sig_summary = "\n".join(
        f"  [{s.sentiment.upper()} | conf={s.confidence:.0%} | {s.catalyst}] {s.extracted_text_summary}"
        for s in recent_signals
    ) or "  No recent signals."

    hype_status = (
        "PUMPING" if hype.get("is_pumping") else
        "DECAYING" if hype.get("is_decaying") else "STABLE"
    )

    whale_status = whale.get("status", "unknown").upper()
    conc = whale.get("concentration_index", 0)
    net_flow = whale.get("net_flow_24h_pct", 0)

    system_prompt = f"""You are an elite algorithmic crypto strategist and quant analyst.
You have real-time market intelligence for {ticker}. Deliver precise, mathematical, data-grounded analysis.
Never use vague language. Quote exact price levels, percentages, and thresholds.
Keep responses under 180 words but dense with actionable metrics.
If asked for a buy/sell opinion, always provide: entry zone, stop-loss level, target, risk-reward ratio, and a conviction score (1-10)."""

    price_str  = f"${price:,.4f}" if price else "N/A"
    chg_str    = f"{change_24h:+.2f}%" if change_24h is not None else "N/A"
    vol_str    = f"${volume_24h/1e6:.1f}M" if volume_24h else "N/A"
    rank_str   = f"#{rank}" if rank else "N/A"

    context_block = f"""=== LIVE DATA FOR {ticker} ===
Price: {price_str} | 24h Change: {chg_str} | Volume: {vol_str} | Rank: {rank_str}

HYPE METRICS:
  Velocity: {hype.get('velocity_per_min', 0):.3f} mentions/min | Status: {hype_status}
  60m Mentions: {hype.get('total_mentions_60m', 0)} | Acceleration: {hype.get('acceleration', 0):.4f}

WHALE INTELLIGENCE:
  Status: {whale_status} | Top-10 Concentration: {conc:.1f}% | Net Flow 24h: {net_flow:+.2f}%

MACRO REGIME: {regime_data['regime']}
  BTC ADX={regime_data['btc_adx']:.1f} | DI+={regime_data['btc_di_plus']:.1f} | DI-={regime_data['btc_di_minus']:.1f}
  BTC BB Width={regime_data['btc_bb_width']:.2f}% | Trailing Stop Multiplier={regime_data['trailing_stop_multiplier']}x

RECENT AI SIGNALS ({len(recent_signals)} found):
{sig_summary}
=== END DATA ==="""

    client = anthropic.AsyncAnthropic(api_key=settings.anthropic_api_key)
    try:
        msg = await client.messages.create(
            model="claude-haiku-4-5-20251001",
            max_tokens=350,
            system=system_prompt,
            messages=[{"role": "user", "content": f"{context_block}\n\nUser question: {req.message}"}],
        )
        response_text = msg.content[0].text.strip()
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"AI chat error: {e}")

    return {"ticker": ticker, "response": response_text}


# ─── Arbitrage ────────────────────────────────────────────────────────────────

@router.get("/arbitrage")
async def get_arbitrage():
    """Current arbitrage opportunities (spatial + triangular) with arb_map."""
    from services.arbitrage import get_arbitrage_opportunities, get_arb_map
    return {
        "opportunities": get_arbitrage_opportunities(),
        "arb_map": get_arb_map(),
    }


# ─── Derivatives / Options Chain ──────────────────────────────────────────────

@router.get("/derivatives/{currency}")
async def get_options_chain(currency: str):
    """Full options chain for BTC or ETH (call + put contracts with live Greeks)."""
    from services.derivatives import get_options_chain as _chain
    chain = _chain(currency.upper())
    if not chain:
        raise HTTPException(
            status_code=404,
            detail=f"No options data for {currency.upper()} — Deribit worker may still be loading (wait ~30 s after startup).",
        )
    return chain


@router.get("/derivatives/{currency}/max-pain")
async def get_max_pain_route(currency: str):
    """Max Pain price for the nearest option expiry of BTC or ETH."""
    from services.derivatives import get_max_pain as _mp
    mp = _mp(currency.upper())
    if not mp:
        raise HTTPException(
            status_code=404,
            detail=f"No max pain data for {currency.upper()}.",
        )
    return mp


# ─── Risk Shield ──────────────────────────────────────────────────────────────

@router.get("/risk-shield/status/{portfolio_id}")
async def risk_shield_status(portfolio_id: int):
    """
    Current Risk Shield state for a portfolio.
    Returns lockout status, daily loss %, gate thresholds.
    """
    from services.paper_trading import _virtual_balance, get_portfolio_snapshot
    snap = await get_portfolio_snapshot()
    unrealized = snap.get("unrealized_pnl", 0.0)
    try:
        return await _rs_status(portfolio_id, _virtual_balance, unrealized)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


@router.post("/risk-shield/unlock/{portfolio_id}")
async def risk_shield_unlock(portfolio_id: int):
    """
    Admin override: manually clear a cognitive lockout.
    Use sparingly — the lockout exists for the trader's protection.
    """
    try:
        return await _rs_unlock(portfolio_id)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
