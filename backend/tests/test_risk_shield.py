"""
Risk Shield Enforcement Engine — Unit & Integration Tests

Tests cover three enforcement scenarios:
  1. Normal order passes all gates
  2. Order blocked by the 5% daily drawdown gate
  3. User triggers anti-tilt frequency gate → cognitive lockout for 60 min
"""
import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import pytest
from datetime import datetime, timezone, timedelta

from services.risk_shield import (
    # Pure gate functions (sync, no DB needed)
    check_lockout_state,
    check_drawdown_state,
    check_tilt_state,
    # Exceptions
    EmotionalTiltException,
    DailyDrawdownException,
    # Constants
    DAILY_DRAWDOWN_LIMIT,
    TILT_WINDOW_MINUTES,
    TILT_TRADE_THRESHOLD,
    TILT_LOSS_STREAK,
    LOCKOUT_MINUTES,
)


# ─── Helpers ─────────────────────────────────────────────────────────────────

def _future(minutes: int) -> datetime:
    return datetime.now(timezone.utc) + timedelta(minutes=minutes)

def _past(minutes: int) -> datetime:
    return datetime.now(timezone.utc) - timedelta(minutes=minutes)

def _losses(n: int) -> list[float]:
    return [-50.0] * n

def _wins(n: int) -> list[float]:
    return [50.0] * n


# ═══════════════════════════════════════════════════════════════════════════════
# SCENARIO 1 — Normal order passes all gates
# ═══════════════════════════════════════════════════════════════════════════════

class TestNormalOrderPasses:
    """An order under healthy trading conditions should pass every gate silently."""

    def test_no_lockout_passes(self):
        """Not locked out → lockout gate is silent."""
        check_lockout_state(is_locked=False, lockout_until=None)  # must not raise

    def test_expired_lockout_passes(self):
        """A lockout whose timestamp is in the past is treated as expired → passes."""
        expired = _past(90)   # lockout ended 90 min ago
        check_lockout_state(is_locked=True, lockout_until=expired)  # must not raise

    def test_no_drawdown_passes(self):
        """Balance at full starting value → no drawdown → gate is silent."""
        check_drawdown_state(starting_balance=10_000, current_equity=10_000)

    def test_small_drawdown_passes(self):
        """A 2% drawdown is well within the 5% limit → passes."""
        check_drawdown_state(starting_balance=10_000, current_equity=9_800)

    def test_drawdown_exactly_at_limit_passes(self):
        """4.99% loss is strictly below the 5% threshold → passes."""
        check_drawdown_state(starting_balance=10_000, current_equity=10_000 * (1 - 0.0499))

    def test_tilt_below_frequency_threshold_passes(self):
        """Fewer than TILT_TRADE_THRESHOLD buys → tilt gate returns False."""
        result = check_tilt_state(
            recent_buy_count=TILT_TRADE_THRESHOLD,   # exactly at threshold, NOT over
            last_closed_pnls=_losses(TILT_LOSS_STREAK),
        )
        assert result is False, "Exactly at threshold should NOT trigger lockout"

    def test_tilt_no_loss_streak_passes(self):
        """Frequency exceeded but no consecutive losses → gate returns False."""
        result = check_tilt_state(
            recent_buy_count=TILT_TRADE_THRESHOLD + 1,
            last_closed_pnls=_wins(TILT_LOSS_STREAK),
        )
        assert result is False

    def test_tilt_mixed_trades_passes(self):
        """Frequency exceeded but mixed win/loss record → gate returns False."""
        mixed = [-50.0, 30.0, -50.0]   # not all losses
        result = check_tilt_state(
            recent_buy_count=TILT_TRADE_THRESHOLD + 2,
            last_closed_pnls=mixed,
        )
        assert result is False

    def test_tilt_insufficient_history_passes(self):
        """Not enough closed trades to evaluate streak → gate returns False."""
        result = check_tilt_state(
            recent_buy_count=TILT_TRADE_THRESHOLD + 3,
            last_closed_pnls=_losses(TILT_LOSS_STREAK - 1),  # one short
        )
        assert result is False


# ═══════════════════════════════════════════════════════════════════════════════
# SCENARIO 2 — Daily drawdown gate blocks the order
# ═══════════════════════════════════════════════════════════════════════════════

class TestDailyDrawdownGateBlocks:
    """Orders must be rejected once the 5% daily loss limit is reached."""

    def test_exact_5pct_drawdown_raises(self):
        """Exactly 5% drawdown should trigger the gate."""
        with pytest.raises(DailyDrawdownException) as exc_info:
            check_drawdown_state(
                starting_balance=10_000,
                current_equity=9_500,   # exactly -5%
            )
        err = exc_info.value
        assert err.current_loss_pct == pytest.approx(0.05, rel=1e-4)
        assert "5%" in err.message or "5.00%" in err.message

    def test_beyond_5pct_drawdown_raises(self):
        """A 7% drawdown is well past the gate — must raise."""
        with pytest.raises(DailyDrawdownException) as exc_info:
            check_drawdown_state(
                starting_balance=10_000,
                current_equity=9_300,   # -7%
            )
        err = exc_info.value
        assert err.current_loss_pct >= 0.07

    def test_large_loss_raises(self):
        """Catastrophic 20% loss should still raise the same exception."""
        with pytest.raises(DailyDrawdownException):
            check_drawdown_state(starting_balance=50_000, current_equity=40_000)

    def test_unrealized_losses_count(self):
        """
        Unrealized PnL must be included in the equity calc.
        Balance $9,600 + unrealized -$200 = equity $9,400 → -6% → blocked.
        """
        balance   = 9_600.0
        unrealized = -200.0
        current_equity = balance + unrealized   # $9,400 → -6%
        with pytest.raises(DailyDrawdownException):
            check_drawdown_state(starting_balance=10_000, current_equity=current_equity)

    def test_exception_carries_loss_pct(self):
        """DailyDrawdownException.current_loss_pct should be the fractional loss."""
        with pytest.raises(DailyDrawdownException) as exc_info:
            check_drawdown_state(starting_balance=10_000, current_equity=9_000)
        assert exc_info.value.current_loss_pct == pytest.approx(0.10, rel=1e-4)

    def test_zero_starting_balance_is_safe(self):
        """Zero starting balance must not raise (division guard)."""
        check_drawdown_state(starting_balance=0, current_equity=0)  # must not raise


# ═══════════════════════════════════════════════════════════════════════════════
# SCENARIO 3 — Anti-tilt frequency gate triggers 60-min cognitive lockout
# ═══════════════════════════════════════════════════════════════════════════════

class TestAntiTiltGateTriggersLockout:
    """Rapid trading + consecutive losses should trip the anti-tilt gate."""

    def test_tilt_gate_triggers_returns_true(self):
        """
        More than TILT_TRADE_THRESHOLD buys in window
        AND TILT_LOSS_STREAK consecutive losses → gate returns True (lockout needed).
        """
        result = check_tilt_state(
            recent_buy_count=TILT_TRADE_THRESHOLD + 1,
            last_closed_pnls=_losses(TILT_LOSS_STREAK),
        )
        assert result is True

    def test_tilt_gate_with_many_buys(self):
        """10 rapid buys + 3 losses → definitely triggered."""
        result = check_tilt_state(
            recent_buy_count=10,
            last_closed_pnls=_losses(TILT_LOSS_STREAK),
        )
        assert result is True

    def test_tilt_gate_with_extra_losses(self):
        """5 losses (more than the required streak) should still trigger."""
        result = check_tilt_state(
            recent_buy_count=TILT_TRADE_THRESHOLD + 1,
            last_closed_pnls=_losses(5),
        )
        assert result is True

    def test_lockout_gate_blocks_when_active(self):
        """An active lockout (future timestamp) must raise EmotionalTiltException."""
        with pytest.raises(EmotionalTiltException) as exc_info:
            check_lockout_state(
                is_locked=True,
                lockout_until=_future(LOCKOUT_MINUTES),
            )
        err = exc_info.value
        assert "LOCKOUT" in err.message.upper()
        assert err.lockout_until is not None

    def test_lockout_carries_remaining_time(self):
        """The exception should reference the lockout_until datetime."""
        lockout_until = _future(45)
        with pytest.raises(EmotionalTiltException) as exc_info:
            check_lockout_state(is_locked=True, lockout_until=lockout_until)
        assert exc_info.value.lockout_until == lockout_until

    def test_lockout_gate_passes_when_not_locked(self):
        """When is_locked=False the lockout gate must not fire."""
        check_lockout_state(is_locked=False, lockout_until=_future(30))  # must not raise

    def test_lockout_constants(self):
        """Sanity-check that the declared constants match the spec."""
        assert DAILY_DRAWDOWN_LIMIT  == pytest.approx(0.05)
        assert TILT_WINDOW_MINUTES   == 3
        assert TILT_TRADE_THRESHOLD  == 5
        assert TILT_LOSS_STREAK      == 3
        assert LOCKOUT_MINUTES       == 60

    def test_tilt_exactly_at_loss_streak_boundary(self):
        """Exactly TILT_LOSS_STREAK losses, all negative → should trigger."""
        result = check_tilt_state(
            recent_buy_count=TILT_TRADE_THRESHOLD + 1,
            last_closed_pnls=[-1.0, -0.5, -2.0],
        )
        assert result is True

    def test_tilt_one_profitable_trade_prevents_lockout(self):
        """A single profitable trade in the last N breaks the loss streak → no lockout."""
        result = check_tilt_state(
            recent_buy_count=TILT_TRADE_THRESHOLD + 2,
            last_closed_pnls=[-50.0, 1.0, -50.0],   # second is a win
        )
        assert result is False
