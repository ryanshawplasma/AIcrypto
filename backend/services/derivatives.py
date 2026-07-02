"""
Deribit Live Options Chain & Greeks Worker

Fetches BTC and ETH option contracts from Deribit's public REST API every 5 minutes.
Uses Deribit's pre-computed Greeks (Delta, Gamma, Vega, Theta) directly — no BS model needed.
Calculates Max Pain per currency (nearest expiry) from open interest data.

Max Pain formula:
  For each test strike S: pain(S) = Σ call_OI * max(0, S-K) + Σ put_OI * max(0, K-S)
  Max Pain price = argmin_S pain(S)  → where option buyers lose the most

Publishes `derivatives_update` to signal_bus on every refresh.
"""
import asyncio
import logging
import re
from collections import defaultdict
from datetime import datetime

import httpx

log = logging.getLogger(__name__)

DERIBIT_BASE    = "https://www.deribit.com/api/v2/public"
CURRENCIES      = ["BTC", "ETH"]
REFRESH_SECONDS = 300   # 5 minutes

# In-memory cache (re-populated every REFRESH_SECONDS)
_options_cache:     dict[str, list[dict]] = {}   # currency → contracts
_max_pain_cache:    dict[str, dict]       = {}   # currency → max pain result
_underlying_cache:  dict[str, float]      = {}   # currency → spot price

# BTC-26JUN26-90000-C  →  (BTC, 2026-06-26, 90000.0, call)
_INST_RE = re.compile(r"^([A-Z]+)-(\d{1,2}[A-Z]{3}\d{2})-(\d+(?:\.\d+)?)-([CP])$")


# ─── Public accessors ─────────────────────────────────────────────────────────

def get_options_chain(currency: str) -> list[dict]:
    return _options_cache.get(currency.upper(), [])


def get_max_pain(currency: str) -> dict:
    return _max_pain_cache.get(currency.upper(), {})


def get_underlying_price(currency: str) -> float | None:
    return _underlying_cache.get(currency.upper())


def get_supported_currencies() -> list[str]:
    return CURRENCIES


# ─── Instrument parser ────────────────────────────────────────────────────────

def _parse_instrument(name: str) -> dict | None:
    m = _INST_RE.match(name)
    if not m:
        return None
    currency, expiry_str, strike_str, opt_type = m.groups()
    try:
        dt         = datetime.strptime(expiry_str, "%d%b%y")
        expiry_iso = dt.strftime("%Y-%m-%d")
    except ValueError:
        expiry_iso = expiry_str
    return {
        "currency": currency,
        "expiry":   expiry_iso,
        "strike":   float(strike_str),
        "type":     "call" if opt_type == "C" else "put",
    }


# ─── Max Pain calculation ─────────────────────────────────────────────────────

def _calculate_max_pain(contracts: list[dict]) -> dict:
    """
    Returns max pain info for the nearest expiry with sufficient OI.
    """
    if not contracts:
        return {}

    # Group by expiry, discard zero-OI contracts
    by_expiry: dict[str, list[dict]] = defaultdict(list)
    for c in contracts:
        if c.get("open_interest", 0) > 0:
            by_expiry[c["expiry"]].append(c)

    if not by_expiry:
        return {}

    target = sorted(by_expiry.keys())[0]
    pool   = by_expiry[target]
    strikes = sorted({c["strike"] for c in pool})
    if not strikes:
        return {}

    calls = [c for c in pool if c["type"] == "call"]
    puts  = [c for c in pool if c["type"] == "put"]

    # pain(S) = Σ call losses + Σ put losses for option buyers
    pain: dict[float, float] = {}
    for s in strikes:
        cp = sum(max(0.0, s - c["strike"]) * c["open_interest"] for c in calls)
        pp = sum(max(0.0, c["strike"] - s) * c["open_interest"] for c in puts)
        pain[s] = cp + pp

    max_pain_price = min(pain, key=pain.__getitem__)
    max_val        = max(pain.values()) or 1.0

    # Per-strike OI summary
    c_oi: dict[float, float] = {}
    p_oi: dict[float, float] = {}
    for c in calls:
        c_oi[c["strike"]] = c_oi.get(c["strike"], 0.0) + c["open_interest"]
    for c in puts:
        p_oi[c["strike"]] = p_oi.get(c["strike"], 0.0) + c["open_interest"]

    return {
        "expiry":          target,
        "max_pain_price":  max_pain_price,
        "strikes_data": [
            {
                "strike":     s,
                "total_pain": round(pain[s], 2),
                "normalized": round(pain[s] / max_val * 100, 1),
                "calls_oi":   round(c_oi.get(s, 0.0), 4),
                "puts_oi":    round(p_oi.get(s, 0.0), 4),
            }
            for s in strikes
        ],
    }


# ─── Deribit fetch ────────────────────────────────────────────────────────────

async def _fetch_deribit(currency: str) -> list[dict]:
    """Pull all active option book summaries for one currency."""
    try:
        async with httpx.AsyncClient(timeout=20, verify=False) as client:
            resp = await client.get(
                f"{DERIBIT_BASE}/get_book_summary_by_currency",
                params={"currency": currency, "kind": "option"},
            )
            resp.raise_for_status()
            payload = resp.json()

        if "error" in payload:
            log.warning("Deribit error [%s]: %s", currency, payload["error"])
            return []

        summaries  = payload.get("result", [])
        underlying: float | None = None

        for s in summaries:
            up = s.get("underlying_price")
            if up:
                underlying = float(up)
                _underlying_cache[currency] = underlying
                break

        usd_factor = underlying or 1.0
        contracts: list[dict] = []

        for s in summaries:
            parsed = _parse_instrument(s.get("instrument_name", ""))
            if not parsed:
                continue

            greeks   = s.get("greeks") or {}
            bid_raw  = float(s.get("bid_price") or 0)
            ask_raw  = float(s.get("ask_price") or 0)
            mark_raw = float(s.get("mark_price") or 0)

            contracts.append({
                "instrument_name": s.get("instrument_name"),
                "currency":        parsed["currency"],
                "strike":          parsed["strike"],
                "expiry":          parsed["expiry"],
                "type":            parsed["type"],
                "bid":             round(bid_raw  * usd_factor, 2),
                "ask":             round(ask_raw  * usd_factor, 2),
                "mark_price":      round(mark_raw * usd_factor, 2),
                "iv":              round(float(s.get("mark_iv") or 0), 2),
                "open_interest":   round(float(s.get("open_interest") or 0), 4),
                "volume_24h":      round(float(s.get("volume") or 0), 4),
                "delta":           round(float(greeks.get("delta") or 0), 6),
                "gamma":           round(float(greeks.get("gamma") or 0), 8),
                "vega":            round(float(greeks.get("vega")  or 0), 6),
                "theta":           round(float(greeks.get("theta") or 0), 6),
                "underlying_price": underlying,
            })

        return contracts

    except Exception as e:
        log.warning("Deribit fetch failed [%s]: %s", currency, e)
        return []


# ─── Main worker ──────────────────────────────────────────────────────────────

async def derivatives_worker():
    log.info("Derivatives worker started — first fetch in 30 s…")
    await asyncio.sleep(30)

    from services import signal_bus

    while True:
        try:
            summary: dict[str, dict] = {}

            for currency in CURRENCIES:
                contracts = await _fetch_deribit(currency)
                if contracts:
                    _options_cache[currency] = contracts
                    mp = _calculate_max_pain(contracts)
                    _max_pain_cache[currency] = mp
                    log.info(
                        "Derivatives [%s]: %d contracts  max_pain=$%s  expiry=%s",
                        currency, len(contracts),
                        f"{mp.get('max_pain_price', 0):,.0f}",
                        mp.get("expiry", "?"),
                    )
                    summary[currency] = {
                        "contract_count": len(contracts),
                        "max_pain_price": mp.get("max_pain_price"),
                        "expiry":         mp.get("expiry"),
                        "underlying":     _underlying_cache.get(currency),
                    }
                await asyncio.sleep(2)

            if summary:
                await signal_bus.publish("derivatives_update", summary)

        except Exception:
            log.exception("Derivatives worker error")

        await asyncio.sleep(REFRESH_SECONDS)
