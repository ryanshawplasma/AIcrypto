"""
Market Regime Diagnostic Worker
- Fetches BTC & ETH daily OHLC from CoinGecko
- Computes Bollinger Band Width, ATR-14, ADX-14
- Classifies global macro regime: BULL_TREND | BEAR_TREND | SIDEWAYS_ACCUMULATION
- Publishes regime_update to signal bus every 30 minutes
- Provides get_regime_stop_multiplier() for paper_trading trailing-stop scaling
"""
import asyncio
import logging
import math
from datetime import datetime, timezone

import httpx

from config import get_settings
from services import signal_bus

log = logging.getLogger(__name__)
settings = get_settings()

BASE_URL = "https://api.coingecko.com/api/v3"

# ─── In-memory state ──────────────────────────────────────────────────────────

_regime_state: dict = {
    "regime": "SIDEWAYS_ACCUMULATION",
    "btc_adx": 0.0,
    "btc_di_plus": 0.0,
    "btc_di_minus": 0.0,
    "btc_bb_width": 0.0,
    "btc_atr": 0.0,
    "eth_adx": 0.0,
    "eth_di_plus": 0.0,
    "eth_di_minus": 0.0,
    "trailing_stop_multiplier": 1.0,
    "updated_at": None,
}


def get_current_regime() -> dict:
    return dict(_regime_state)


def get_regime_stop_multiplier() -> float:
    """
    Returns a multiplier applied to the base trailing_stop_pct:
      BULL_TREND          → 1.5x  (wider: let winners run longer)
      BEAR_TREND          → 0.6x  (tighter: cut losses fast)
      SIDEWAYS_ACCUMULATION → 1.0x (standard)
    """
    return _regime_state["trailing_stop_multiplier"]


# ─── Technical Indicator Math ─────────────────────────────────────────────────

def _bb_width(closes: list[float], period: int = 20) -> tuple[float, float, float]:
    """Returns (bb_width_pct, upper, lower). Width is (upper-lower)/mid."""
    if len(closes) < period:
        return 0.0, 0.0, 0.0
    data = closes[-period:]
    mid = sum(data) / period
    variance = sum((x - mid) ** 2 for x in data) / period
    std = math.sqrt(variance)
    upper = mid + 2 * std
    lower = mid - 2 * std
    width = (upper - lower) / mid if mid > 0 else 0.0
    return width, upper, lower


def _atr(ohlc: list[list], period: int = 14) -> float:
    """Average True Range over `period` bars. ohlc rows: [ts, o, h, l, c]"""
    if len(ohlc) < 2:
        return 0.0
    trs = []
    for i in range(1, len(ohlc)):
        h, l, pc = ohlc[i][2], ohlc[i][3], ohlc[i - 1][4]
        tr = max(h - l, abs(h - pc), abs(l - pc))
        trs.append(tr)
    data = trs[-period:]
    return sum(data) / len(data) if data else 0.0


def _wilder_smooth(data: list[float], period: int) -> list[float]:
    """Wilder's moving average (used in DI/ADX calculation)."""
    if len(data) < period:
        return [sum(data) / len(data)] if data else [0.0]
    result = [sum(data[:period])]
    for i in range(period, len(data)):
        result.append(result[-1] - result[-1] / period + data[i])
    return result


def _adx(ohlc: list[list], period: int = 14) -> tuple[float, float, float]:
    """
    Returns (adx, di_plus, di_minus).
    ohlc rows: [timestamp_ms, open, high, low, close]
    """
    if len(ohlc) < period + 2:
        return 20.0, 50.0, 50.0  # neutral defaults if not enough data

    dm_plus_list, dm_minus_list, tr_list = [], [], []

    for i in range(1, len(ohlc)):
        h,  l,  c  = ohlc[i][2],     ohlc[i][3],     ohlc[i][4]
        ph, pl, pc = ohlc[i-1][2],   ohlc[i-1][3],   ohlc[i-1][4]

        up_move   = h - ph
        down_move = pl - l

        dm_plus  = up_move   if (up_move   > down_move and up_move   > 0) else 0.0
        dm_minus = down_move if (down_move > up_move   and down_move > 0) else 0.0
        tr       = max(h - l, abs(h - pc), abs(l - pc))

        dm_plus_list.append(dm_plus)
        dm_minus_list.append(dm_minus)
        tr_list.append(tr)

    sm_tr  = _wilder_smooth(tr_list,       period)
    sm_dmp = _wilder_smooth(dm_plus_list,  period)
    sm_dmm = _wilder_smooth(dm_minus_list, period)

    n = min(len(sm_tr), len(sm_dmp), len(sm_dmm))
    di_plus_list  = [100 * sm_dmp[i] / sm_tr[i] if sm_tr[i] > 0 else 0.0 for i in range(n)]
    di_minus_list = [100 * sm_dmm[i] / sm_tr[i] if sm_tr[i] > 0 else 0.0 for i in range(n)]

    dx_list = []
    for i in range(n):
        dsum = di_plus_list[i] + di_minus_list[i]
        dx_list.append(100 * abs(di_plus_list[i] - di_minus_list[i]) / dsum if dsum > 0 else 0.0)

    adx_smoothed = _wilder_smooth(dx_list, period)

    return (
        round(adx_smoothed[-1], 2),
        round(di_plus_list[-1], 2),
        round(di_minus_list[-1], 2),
    )


def _classify_regime(
    adx: float, di_plus: float, di_minus: float,
    bb_width: float, last_close: float, bb_upper: float, bb_lower: float,
) -> str:
    trend_strong = adx > 25
    if trend_strong and di_plus > di_minus and last_close >= bb_upper * 0.97:
        return "BULL_TREND"
    if trend_strong and di_minus > di_plus and last_close <= bb_lower * 1.03:
        return "BEAR_TREND"
    return "SIDEWAYS_ACCUMULATION"


_MULTIPLIER_MAP = {
    "BULL_TREND":            1.5,   # wider trailing stop — let winners run
    "BEAR_TREND":            0.6,   # tighter — cut losses fast
    "SIDEWAYS_ACCUMULATION": 1.0,   # standard
}


# ─── CoinGecko OHLC fetch ─────────────────────────────────────────────────────

async def _fetch_ohlc(coin_id: str, days: int = 30) -> list[list]:
    """Fetch daily OHLC candles. Returns list of [ts_ms, o, h, l, c]."""
    headers = {}
    if settings.coingecko_api_key:
        headers["x-cg-demo-api-key"] = settings.coingecko_api_key
    url = f"{BASE_URL}/coins/{coin_id}/ohlc"
    params = {"vs_currency": "usd", "days": days}
    async with httpx.AsyncClient(timeout=15, verify=False) as client:
        resp = await client.get(url, params=params, headers=headers)
        resp.raise_for_status()
        return resp.json()  # [[ts_ms, open, high, low, close], ...]


# ─── Main update logic ────────────────────────────────────────────────────────

async def _update_regime():
    global _regime_state
    try:
        btc_ohlc = await _fetch_ohlc("bitcoin", days=30)
        eth_ohlc = await _fetch_ohlc("ethereum", days=30)
    except Exception as e:
        log.warning(f"Market regime OHLC fetch failed: {e}")
        return

    if len(btc_ohlc) < 22:
        log.warning("Not enough BTC OHLC data for regime calculation")
        return

    btc_closes = [row[4] for row in btc_ohlc]
    btc_bb_width, btc_upper, btc_lower = _bb_width(btc_closes, 20)
    btc_atr   = _atr(btc_ohlc, 14)
    btc_adx, btc_di_plus, btc_di_minus = _adx(btc_ohlc, 14)
    btc_last  = btc_closes[-1]

    eth_closes = [row[4] for row in eth_ohlc] if len(eth_ohlc) >= 22 else []
    if eth_closes:
        eth_adx, eth_di_plus, eth_di_minus = _adx(eth_ohlc, 14)
    else:
        eth_adx, eth_di_plus, eth_di_minus = 20.0, 50.0, 50.0

    regime = _classify_regime(
        btc_adx, btc_di_plus, btc_di_minus,
        btc_bb_width, btc_last, btc_upper, btc_lower,
    )
    multiplier = _MULTIPLIER_MAP[regime]

    prev_regime = _regime_state["regime"]
    _regime_state = {
        "regime": regime,
        "btc_adx": btc_adx,
        "btc_di_plus": btc_di_plus,
        "btc_di_minus": btc_di_minus,
        "btc_bb_width": round(btc_bb_width * 100, 2),   # as percentage
        "btc_atr": round(btc_atr, 2),
        "eth_adx": round(eth_adx, 2),
        "eth_di_plus": round(eth_di_plus, 2),
        "eth_di_minus": round(eth_di_minus, 2),
        "trailing_stop_multiplier": multiplier,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }

    if prev_regime != regime:
        log.info(f"Market regime FLIPPED: {prev_regime} → {regime} (ADX={btc_adx:.1f}, DI+={btc_di_plus:.1f}, DI-={btc_di_minus:.1f})")
    else:
        log.info(f"Market regime confirmed: {regime} (ADX={btc_adx:.1f}, BB_W={btc_bb_width*100:.1f}%)")

    await signal_bus.publish("regime_update", _regime_state)


async def market_regime_worker():
    """Background worker: computes and publishes market regime every 30 minutes."""
    log.info("Market regime worker started")
    # Initial update after a short delay (let CoinGecko worker start first)
    await asyncio.sleep(15)
    while True:
        await _update_regime()
        await asyncio.sleep(1800)  # refresh every 30 minutes
