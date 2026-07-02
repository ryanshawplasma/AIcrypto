"""
Influencer Alpha Scorecard — Surprise Feature #1
Tracks which social handles historically precede price pumps.
Accuracy score = correct_calls / total_calls where "correct" means
price rose >= 5% within 24h of the bullish call.
"""
import asyncio
import logging
from datetime import datetime, timezone

from sqlalchemy import select
from database import AsyncSessionLocal
from models.influencer import InfluencerRecord

log = logging.getLogger(__name__)

# Pending verification queue: (handle, ticker, called_at)
_pending_verifications: list[dict] = []


async def record_signal_for_influencer(handle: str, signal: dict) -> None:
    if signal.get("sentiment") not in ("bullish", "bearish"):
        return

    async with AsyncSessionLocal() as session:
        result = await session.execute(
            select(InfluencerRecord).where(InfluencerRecord.handle == handle)
        )
        rec = result.scalar_one_or_none()

        if rec is None:
            rec = InfluencerRecord(
                handle=handle,
                total_calls=0,
                correct_calls=0,
                accuracy_score=0.0,
                avg_price_change_pct=0.0,
            )
            session.add(rec)

        rec.total_calls += 1
        rec.last_ticker_called = signal.get("ticker")
        rec.last_called_at = datetime.now(timezone.utc)

        # Recompute accuracy safely
        if rec.total_calls > 0:
            rec.accuracy_score = round(rec.correct_calls / rec.total_calls, 3)

        await session.commit()

    # Queue verification attempt after 24h (handled by verifier loop)
    if signal.get("sentiment") == "bullish" and signal.get("ticker") != "UNKNOWN":
        _pending_verifications.append(
            {
                "handle": handle,
                "ticker": signal["ticker"],
                "called_at": datetime.now(timezone.utc).isoformat(),
                "entry_price": None,  # filled by verifier
            }
        )


async def mark_call_result(handle: str, was_correct: bool, price_change_pct: float) -> None:
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            select(InfluencerRecord).where(InfluencerRecord.handle == handle)
        )
        rec = result.scalar_one_or_none()
        if rec is None:
            return

        if was_correct:
            rec.correct_calls += 1

        # Rolling average of price change
        n = max(rec.total_calls, 1)
        rec.avg_price_change_pct = round(
            (rec.avg_price_change_pct * (n - 1) + price_change_pct) / n, 3
        )
        rec.accuracy_score = round(rec.correct_calls / max(rec.total_calls, 1), 3)

        await session.commit()


async def get_leaderboard(limit: int = 20) -> list[dict]:
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            select(InfluencerRecord)
            .where(InfluencerRecord.total_calls >= 3)
            .order_by(InfluencerRecord.accuracy_score.desc())
            .limit(limit)
        )
        rows = result.scalars().all()
        return [
            {
                "handle": r.handle,
                "platform": r.platform,
                "total_calls": r.total_calls,
                "correct_calls": r.correct_calls,
                "accuracy_score": r.accuracy_score,
                "avg_price_change_pct": r.avg_price_change_pct,
                "last_ticker": r.last_ticker_called,
                "last_called_at": r.last_called_at.isoformat() if r.last_called_at else None,
            }
            for r in rows
        ]


async def broadcast_leaderboard_forever():
    """Pushes updated leaderboard to UI every 30 seconds."""
    from services import signal_bus

    while True:
        await asyncio.sleep(30)
        try:
            board = await get_leaderboard()
            await signal_bus.publish("influencer_update", board)
        except Exception:
            log.exception("Influencer broadcast error")
