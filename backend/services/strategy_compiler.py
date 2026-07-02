"""
Natural Language Strategy Compiler
- Calls Claude to parse plain English trading rules → structured JSON
- strategy_execution_worker() monitors ai_signal bus and fires orders
"""
import asyncio
import json
import logging

import anthropic
from sqlalchemy import select

from config import get_settings
from database import AsyncSessionLocal
from models.strategy import Strategy
from services import signal_bus
from services.hype_decay import get_hype_stats

log = logging.getLogger(__name__)
settings = get_settings()

_COMPILER_SYSTEM = """You are a trading strategy JSON compiler.
Convert a plain English trading strategy into a strict JSON configuration.

Output ONLY valid JSON matching this schema exactly:
{
  "name": "short descriptive name (5 words max)",
  "triggers": {
    "tickers": ["array of ticker symbols like BTC, ETH — or ['ANY'] for all assets"],
    "catalysts": ["array from: listing | news | social_hype | any"],
    "sentiment": "bullish | bearish | neutral | any",
    "min_confidence": 0.0,
    "math_conditions": [
      {
        "indicator": "hype_velocity | confidence",
        "operator": "> | < | >= | <= | ==",
        "value": 0,
        "description": "human-readable explanation"
      }
    ]
  },
  "execution": {
    "action": "BUY",
    "usd_amount": 250,
    "stop_loss_pct": 5.0,
    "take_profit_pct": null
  },
  "risk": {
    "max_simultaneous_positions": 3
  }
}

Rules:
- Map RSI/MACD/volume conditions to hype_velocity or confidence (closest proxy)
- If no take profit mentioned, set take_profit_pct to null
- Default usd_amount 250 if unspecified; default stop_loss_pct 5 if unspecified
- Output ONLY the JSON object, no markdown fences, no explanation"""


async def compile_strategy(raw_text: str) -> dict:
    """Parse plain English → structured strategy JSON via Claude."""
    client = anthropic.AsyncAnthropic(api_key=settings.anthropic_api_key)
    try:
        msg = await client.messages.create(
            model="claude-haiku-4-5-20251001",
            max_tokens=600,
            system=_COMPILER_SYSTEM,
            messages=[{"role": "user", "content": raw_text}],
        )
        raw = msg.content[0].text.strip()
        # Strip markdown fences if Claude added them anyway
        if raw.startswith("```"):
            parts = raw.split("```")
            raw = parts[1]
            if raw.startswith("json"):
                raw = raw[4:]
        return json.loads(raw.strip())
    except json.JSONDecodeError as e:
        raise ValueError(f"Claude returned non-JSON: {e}")
    except Exception as e:
        log.error(f"Strategy compile error: {e}")
        raise


async def save_strategy(raw_text: str, compiled: dict) -> dict:
    async with AsyncSessionLocal() as session:
        strat = Strategy(
            name=compiled.get("name", "Unnamed Strategy"),
            raw_text=raw_text,
            compiled_json=json.dumps(compiled),
            is_active=True,
        )
        session.add(strat)
        await session.commit()
        return _serialize(strat)


async def list_strategies() -> list[dict]:
    async with AsyncSessionLocal() as session:
        result = await session.execute(select(Strategy).order_by(Strategy.created_at.desc()))
        return [_serialize(s) for s in result.scalars().all()]


async def toggle_strategy(strategy_id: int, active: bool) -> dict | None:
    async with AsyncSessionLocal() as session:
        result = await session.execute(select(Strategy).where(Strategy.id == strategy_id))
        s = result.scalar_one_or_none()
        if not s:
            return None
        s.is_active = active
        await session.commit()
        return _serialize(s)


async def delete_strategy(strategy_id: int) -> bool:
    async with AsyncSessionLocal() as session:
        result = await session.execute(select(Strategy).where(Strategy.id == strategy_id))
        s = result.scalar_one_or_none()
        if not s:
            return False
        await session.delete(s)
        await session.commit()
        return True


def _serialize(s: Strategy) -> dict:
    return {
        "id": s.id,
        "name": s.name,
        "raw_text": s.raw_text,
        "compiled_json": s.compiled_json,
        "is_active": bool(s.is_active),
        "created_at": s.created_at.isoformat() if s.created_at else None,
    }


def _check_triggers(cfg: dict, signal: dict, hype: dict) -> tuple[bool, str]:
    """Return (matched, reason). All trigger conditions must pass."""
    t = cfg.get("triggers", {})

    tickers = [x.upper() for x in t.get("tickers", ["ANY"])]
    sig_ticker = signal.get("ticker", "").upper()
    if "ANY" not in tickers and sig_ticker not in tickers:
        return False, f"ticker {sig_ticker} not in {tickers}"

    catalysts = [x.lower() for x in t.get("catalysts", ["any"])]
    sig_cat = signal.get("catalyst", "").lower()
    if "any" not in catalysts and sig_cat not in catalysts:
        return False, f"catalyst '{sig_cat}' not in {catalysts}"

    req_sent = t.get("sentiment", "any")
    sig_sent = signal.get("sentiment", "")
    if req_sent != "any" and sig_sent != req_sent:
        return False, f"sentiment '{sig_sent}' != '{req_sent}'"

    min_conf = float(t.get("min_confidence", 0.0))
    sig_conf = float(signal.get("confidence", 0.0))
    if sig_conf < min_conf:
        return False, f"confidence {sig_conf:.2f} < {min_conf:.2f}"

    for cond in t.get("math_conditions", []):
        ind = cond.get("indicator", "")
        op = cond.get("operator", ">")
        threshold = cond.get("value", 0)

        if ind == "hype_velocity":
            actual = float(hype.get("velocity_per_min", 0))
        elif ind == "confidence":
            actual = sig_conf
        else:
            continue

        passed = (
            (op == ">"  and actual >  threshold) or
            (op == ">=" and actual >= threshold) or
            (op == "<"  and actual <  threshold) or
            (op == "<=" and actual <= threshold) or
            (op == "==" and actual == threshold)
        )
        if not passed:
            return False, f"{ind} {op} {threshold} failed (actual={actual:.3f})"

    return True, "all conditions met"


async def strategy_execution_worker():
    """Listens for ai_signal events and executes active compiled strategies."""
    q = signal_bus.subscribe("ai_signal")
    log.info("Strategy execution worker started")

    while True:
        event = await q.get()
        signal = event["data"]

        async with AsyncSessionLocal() as session:
            result = await session.execute(
                select(Strategy).where(Strategy.is_active == True)
            )
            strategies = result.scalars().all()

        if not strategies:
            continue

        ticker = signal.get("ticker", "UNKNOWN")
        hype = get_hype_stats(ticker)

        for strat in strategies:
            try:
                cfg = json.loads(strat.compiled_json)
            except json.JSONDecodeError:
                continue

            matched, reason = _check_triggers(cfg, signal, hype)
            if not matched:
                log.debug(f"Strategy '{strat.name}': skip ({reason})")
                continue

            exec_cfg = cfg.get("execution", {})
            usd = float(exec_cfg.get("usd_amount", 250))
            sl_pct = float(exec_cfg.get("stop_loss_pct", 5)) / 100
            tp_pct_raw = exec_cfg.get("take_profit_pct")

            # Lazy import to avoid circular dependency
            from services.paper_trading import get_price_cache, manual_open_position, get_portfolio_snapshot
            price = get_price_cache().get(ticker)
            if not price:
                continue

            sl_price = price * (1 - sl_pct)
            tp_price = price * (1 + float(tp_pct_raw) / 100) if tp_pct_raw else None

            try:
                pos = await manual_open_position(ticker, usd, sl_price, tp_price)
                log.info(f"Strategy '{strat.name}' executed: BUY {ticker} ${usd:,.0f}")
                await signal_bus.publish("strategy_executed", {
                    "strategy_id": strat.id,
                    "strategy_name": strat.name,
                    "ticker": ticker,
                    "usd_amount": usd,
                    "position": pos,
                })
                snapshot = await get_portfolio_snapshot()
                await signal_bus.publish("portfolio_update", snapshot)
            except ValueError as e:
                log.info(f"Strategy '{strat.name}' blocked: {e}")
