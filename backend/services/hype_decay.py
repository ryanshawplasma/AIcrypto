"""
Hype Decay Tracker — Surprise Feature #2
Tracks velocity of social mentions per ticker in a rolling 60-minute window.
Calculates acceleration vs decay to detect dead pumps before entry.
"""
import asyncio
import logging
from collections import defaultdict, deque
from datetime import datetime, timezone, timedelta

from database import AsyncSessionLocal
from models.hype import HypeEvent
from config import get_settings

log = logging.getLogger(__name__)
settings = get_settings()

# In-memory ring buffer: ticker -> deque of UTC timestamps
_mention_buffer: dict[str, deque] = defaultdict(lambda: deque(maxlen=5000))
WINDOW_MINUTES = settings.hype_decay_window_minutes
HALF_WINDOW = WINDOW_MINUTES // 2


async def record_hype_event(ticker: str, source: str) -> None:
    now = datetime.now(timezone.utc)
    _mention_buffer[ticker].append(now)

    async with AsyncSessionLocal() as session:
        session.add(HypeEvent(ticker=ticker, source=source))
        await session.commit()


def _count_in_window(ticker: str, minutes_back: int) -> int:
    cutoff = datetime.now(timezone.utc) - timedelta(minutes=minutes_back)
    return sum(1 for ts in _mention_buffer[ticker] if ts >= cutoff)


def get_hype_stats(ticker: str) -> dict:
    """
    Returns velocity, acceleration, and decay state for a ticker.
    - velocity: mentions per minute over the last WINDOW_MINUTES
    - first_half_count / second_half_count split the window in two
    - acceleration > 0 means hype is building; < 0 means decaying (pump dead)
    """
    total = _count_in_window(ticker, WINDOW_MINUTES)
    first_half = _count_in_window(ticker, HALF_WINDOW)   # newer half
    second_half = total - first_half                      # older half

    velocity = total / WINDOW_MINUTES  # mentions per minute

    # Positive => accelerating, Negative => decaying
    acceleration = (first_half - second_half) / max(HALF_WINDOW, 1)

    return {
        "ticker": ticker,
        "total_mentions_60m": total,
        "velocity_per_min": round(velocity, 3),
        "acceleration": round(acceleration, 3),
        "is_decaying": acceleration < 0 and total > 5,
        "is_pumping": acceleration > 0 and total > 5,
    }


def get_all_hype_stats() -> list[dict]:
    tickers = [t for t, buf in _mention_buffer.items() if len(buf) > 0]
    stats = [get_hype_stats(t) for t in tickers]
    return sorted(stats, key=lambda s: s["velocity_per_min"], reverse=True)


async def broadcast_hype_stats_forever():
    """Publishes hype stats to the signal bus every 10 seconds."""
    from services import signal_bus

    while True:
        await asyncio.sleep(10)
        try:
            stats = get_all_hype_stats()
            if stats:
                await signal_bus.publish("hype_update", stats)
        except Exception:
            log.exception("Hype stats broadcast error")
