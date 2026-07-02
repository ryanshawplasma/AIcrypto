"""
Risk Shield Enforcement Engine
Sits between order requests and exchange execution.
Enforces daily drawdown gate, anti-tilt frequency gate, and cognitive lockout.
"""
import logging
from datetime import datetime, timezone, timedelta
from sqlalchemy import select

from database import AsyncSessionLocal
from models.portfolio import Portfolio, Position, TradeLog

log = logging.getLogger(__name__)

# ── Constants ─────────────────────────────────────────────────────────────────

DAILY_DRAWDOWN_LIMIT  = 0.05   # 5% of daily starting balance
TILT_WINDOW_MINUTES   = 3      # rolling window for trade-frequency check
TILT_TRADE_THRESHOLD  = 5      # max trades allowed inside that window
TILT_LOSS_STREAK      = 3      # consecutive losses needed (on top of frequency) to lockout
LOCKOUT_MINUTES       = 60     # cognitive lockout duration


# ── Exceptions ────────────────────────────────────────────────────────────────

class EmotionalTiltException(Exception):
    """Raised when the anti-tilt / active-lockout gate rejects an order."""
    def __init__(self, message: str, lockout_until: datetime | None = None):
        super().__init__(message)
        self.message = message
        self.lockout_until = lockout_until


class DailyDrawdownException(Exception):
    """Raised when the rolling 24-hour drawdown gate is breached."""
    def __init__(self, message: str, current_loss_pct: float):
        super().__init__(message)
        self.message = message
        self.current_loss_pct = current_loss_pct


# ── Pure gate checks (stateless — trivially testable) ─────────────────────────

def check_lockout_state(
    is_locked: bool,
    lockout_until: datetime | None,
    now: datetime | None = None,
) -> None:
    """
    Raises EmotionalTiltException if the portfolio is currently in cognitive lockout.
    Auto-expires: if lockout_until is in the past the gate passes.
    """
    if not is_locked or lockout_until is None:
        return
    if now is None:
        now = datetime.now(timezone.utc)
    # Ensure tz-aware comparison
    if lockout_until.tzinfo is None:
        lockout_until = lockout_until.replace(tzinfo=timezone.utc)
    if now < lockout_until:
        remaining_min = int((lockout_until - now).total_seconds() / 60)
        raise EmotionalTiltException(
            f"COGNITIVE LOCKOUT ACTIVE — {remaining_min} min remaining. "
            "Take a break. Revenge trading never ends well.",
            lockout_until=lockout_until,
        )


def check_drawdown_state(
    starting_balance: float,
    current_equity: float,
) -> None:
    """
    Raises DailyDrawdownException if current_equity has fallen more than
    DAILY_DRAWDOWN_LIMIT (5%) below starting_balance.
    """
    if starting_balance <= 0:
        return
    loss = starting_balance - current_equity
    loss_pct = loss / starting_balance
    if loss_pct >= DAILY_DRAWDOWN_LIMIT:
        raise DailyDrawdownException(
            f"DAILY DRAWDOWN GATE: Portfolio is down {loss_pct * 100:.2f}% today "
            f"(${loss:,.2f} from starting balance ${starting_balance:,.2f}). "
            f"Hard limit is {DAILY_DRAWDOWN_LIMIT * 100:.0f}%. Resets at midnight UTC.",
            current_loss_pct=loss_pct,
        )


def check_tilt_state(
    recent_buy_count: int,
    last_closed_pnls: list[float],
) -> bool:
    """
    Returns True if the anti-tilt gate should trigger a cognitive lockout.
    Condition: recent_buy_count > TILT_TRADE_THRESHOLD AND
               the last TILT_LOSS_STREAK closed trades are all losses.
    Callers are responsible for applying the lockout; this function is pure logic.
    """
    if recent_buy_count <= TILT_TRADE_THRESHOLD:
        return False
    if len(last_closed_pnls) < TILT_LOSS_STREAK:
        return False
    return all(pnl < 0 for pnl in last_closed_pnls[:TILT_LOSS_STREAK])


# ── DB helpers ────────────────────────────────────────────────────────────────

async def _load_or_init_portfolio(
    portfolio_id: int,
    virtual_balance: float,
    session,
) -> Portfolio:
    """Fetch portfolio row; initialise daily_starting_balance when the UTC day rolls over."""
    result = await session.execute(
        select(Portfolio).where(Portfolio.id == portfolio_id)
    )
    portfolio = result.scalar_one_or_none()
    if not portfolio:
        raise ValueError(f"Portfolio {portfolio_id} not found")

    today = datetime.now(timezone.utc).date().isoformat()
    if portfolio.daily_start_date != today or portfolio.daily_starting_balance is None:
        portfolio.daily_starting_balance = virtual_balance
        portfolio.daily_start_date = today
        await session.flush()

    return portfolio


async def _apply_lockout(portfolio_id: int, session) -> datetime:
    """Write cognitive lockout into the DB and return the lockout_until timestamp."""
    result = await session.execute(
        select(Portfolio).where(Portfolio.id == portfolio_id)
    )
    portfolio = result.scalar_one_or_none()
    lockout_until = datetime.now(timezone.utc) + timedelta(minutes=LOCKOUT_MINUTES)
    if portfolio:
        portfolio.is_locked_out = True
        portfolio.lockout_until = lockout_until
        await session.flush()
    return lockout_until


# ── Public orchestrator ───────────────────────────────────────────────────────

async def validate_order_for_execution(
    portfolio_id: int,
    virtual_balance: float,
    unrealized_pnl: float = 0.0,
) -> None:
    """
    Call before executing any order for this portfolio.

    Raises:
        EmotionalTiltException  — active lockout OR anti-tilt gate triggered
        DailyDrawdownException  — daily 5% loss limit reached
        ValueError              — portfolio not found
    """
    async with AsyncSessionLocal() as session:
        portfolio = await _load_or_init_portfolio(portfolio_id, virtual_balance, session)

        # Gate 1 — active cognitive lockout
        check_lockout_state(portfolio.is_locked_out, portfolio.lockout_until)

        # Auto-clear expired lockout
        if portfolio.is_locked_out and portfolio.lockout_until:
            lu = portfolio.lockout_until
            if lu.tzinfo is None:
                lu = lu.replace(tzinfo=timezone.utc)
            if datetime.now(timezone.utc) >= lu:
                portfolio.is_locked_out = False
                portfolio.lockout_until = None
                await session.flush()

        # Gate 2 — daily drawdown
        current_equity = virtual_balance + unrealized_pnl
        check_drawdown_state(portfolio.daily_starting_balance or virtual_balance, current_equity)

        # Gate 3 — anti-tilt frequency
        window_start = datetime.now(timezone.utc) - timedelta(minutes=TILT_WINDOW_MINUTES)
        buy_result = await session.execute(
            select(TradeLog)
            .where(TradeLog.action == "BUY", TradeLog.created_at >= window_start)
            .order_by(TradeLog.created_at.desc())
        )
        recent_buys = buy_result.scalars().all()

        closed_result = await session.execute(
            select(Position)
            .where(
                Position.portfolio_id == portfolio_id,
                Position.is_open == False,
                Position.pnl_usd.isnot(None),
            )
            .order_by(Position.closed_at.desc())
            .limit(TILT_LOSS_STREAK)
        )
        last_closed = closed_result.scalars().all()
        last_pnls = [p.pnl_usd for p in last_closed]

        if check_tilt_state(len(recent_buys), last_pnls):
            lockout_until = await _apply_lockout(portfolio_id, session)
            await session.commit()
            log.warning(
                "Risk Shield: COGNITIVE LOCKOUT → portfolio=%d  "
                "buys_in_window=%d  consecutive_losses=%d  until=%s",
                portfolio_id, len(recent_buys), TILT_LOSS_STREAK, lockout_until.isoformat(),
            )
            raise EmotionalTiltException(
                f"ANTI-TILT GATE: {len(recent_buys)} trades in {TILT_WINDOW_MINUTES} min "
                f"with {TILT_LOSS_STREAK} consecutive losses. "
                f"Cognitive lockout active for {LOCKOUT_MINUTES} minutes.",
                lockout_until=lockout_until,
            )

        await session.commit()


async def get_risk_status(
    portfolio_id: int,
    virtual_balance: float,
    unrealized_pnl: float = 0.0,
) -> dict:
    """Return the current risk-shield status for a portfolio (non-blocking read)."""
    async with AsyncSessionLocal() as session:
        portfolio = await _load_or_init_portfolio(portfolio_id, virtual_balance, session)
        await session.commit()

    now = datetime.now(timezone.utc)
    locked = False
    lockout_remaining_min = 0
    lockout_until_iso: str | None = None

    if portfolio.is_locked_out and portfolio.lockout_until:
        lu = portfolio.lockout_until
        if lu.tzinfo is None:
            lu = lu.replace(tzinfo=timezone.utc)
        if now < lu:
            locked = True
            lockout_remaining_min = int((lu - now).total_seconds() / 60)
            lockout_until_iso = lu.isoformat()

    starting = portfolio.daily_starting_balance or virtual_balance
    current_equity = virtual_balance + unrealized_pnl
    loss_pct = max(0.0, (starting - current_equity) / starting) if starting > 0 else 0.0

    return {
        "portfolio_id":             portfolio_id,
        "is_locked_out":            locked,
        "lockout_until":            lockout_until_iso,
        "lockout_remaining_minutes": lockout_remaining_min,
        "daily_starting_balance":   round(starting, 2),
        "current_equity":           round(current_equity, 2),
        "daily_loss_pct":           round(loss_pct * 100, 2),
        "drawdown_gate_pct":        DAILY_DRAWDOWN_LIMIT * 100,
        "drawdown_gate_triggered":  loss_pct >= DAILY_DRAWDOWN_LIMIT,
        "tilt_window_minutes":      TILT_WINDOW_MINUTES,
        "tilt_trade_threshold":     TILT_TRADE_THRESHOLD,
        "lockout_duration_minutes": LOCKOUT_MINUTES,
    }


async def manual_unlock(portfolio_id: int) -> dict:
    """Admin override: clear cognitive lockout for a portfolio."""
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            select(Portfolio).where(Portfolio.id == portfolio_id)
        )
        portfolio = result.scalar_one_or_none()
        if not portfolio:
            raise ValueError(f"Portfolio {portfolio_id} not found")
        portfolio.is_locked_out = False
        portfolio.lockout_until = None
        await session.commit()
    log.info("Risk Shield: manual unlock → portfolio=%d", portfolio_id)
    return {"portfolio_id": portfolio_id, "unlocked": True, "message": "Lockout cleared."}
