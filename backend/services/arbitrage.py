"""
Cross-Exchange Spatial Arbitrage + Triangular Arbitrage Engine

Spatial  : compare best bid/ask across 5 major exchanges per pair.
           Net profit = gross spread - taker fees (both sides) - network transfer cost.
Triangular: USDT → A → B → USDT cycle on Binance only (no transfer risk).
           Uses ccxt sync REST wrapped in thread executors (avoids aiohttp dep).

Threshold: MIN_NET_PROFIT_PCT = 0.4 %
Worker runs every 10 s; spatial scans every 90 s, triangular every 60 s.
Publishes `arbitrage_update` to signal_bus.
"""
import asyncio
import logging
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

log = logging.getLogger(__name__)

# ─── Fee tables ───────────────────────────────────────────────────────────────

_EXCHANGE_FEES: dict[str, float] = {
    "binance":  0.001,    # 0.10 % taker
    "bybit":    0.001,    # 0.10 %
    "kraken":   0.0026,   # 0.26 %
    "coinbase": 0.006,    # 0.60 %
    "kucoin":   0.001,    # 0.10 %
}

# Approximate network transfer cost as % of $10k trade
_NETWORK_COST: dict[str, float] = {
    "BTC":  0.0005,   # ~$5 on-chain tx
    "ETH":  0.0020,   # ~$20 gas
    "SOL":  0.0001,
    "XRP":  0.0001,
    "BNB":  0.0001,
    "DOGE": 0.0002,
}

# ─── Pairs & routes ───────────────────────────────────────────────────────────

SPATIAL_PAIRS: list[tuple[str, str]] = [
    ("BTC",  "BTC/USDT"),
    ("ETH",  "ETH/USDT"),
    ("SOL",  "SOL/USDT"),
    ("XRP",  "XRP/USDT"),
    ("BNB",  "BNB/USDT"),
    ("DOGE", "DOGE/USDT"),
]

# Triangular routes on Binance: (A, B, cross_pair)
# Path: USDT → A (ask A/USDT) → B (ask cross) → USDT (bid B/USDT)
_TRI_ROUTES: list[tuple[str, str, str]] = [
    ("BTC", "ETH",  "ETH/BTC"),
    ("BTC", "BNB",  "BNB/BTC"),
    ("BTC", "SOL",  "SOL/BTC"),
    ("ETH", "BNB",  "BNB/ETH"),
    ("ETH", "SOL",  "SOL/ETH"),
    ("BTC", "XRP",  "XRP/BTC"),
]

MIN_NET_PROFIT_PCT    = 0.004    # 0.4 %
SPATIAL_SCAN_INTERVAL = 90       # seconds
TRI_SCAN_INTERVAL     = 60

_executor = ThreadPoolExecutor(max_workers=6, thread_name_prefix="arb_ccxt")

# ─── Global state ─────────────────────────────────────────────────────────────

_opportunities: list[dict] = []
_arb_map: dict[str, float] = {}   # ticker → max net profit %


def get_arbitrage_opportunities() -> list[dict]:
    return list(_opportunities)


def get_arb_map() -> dict[str, float]:
    return dict(_arb_map)


# ─── ccxt helpers ─────────────────────────────────────────────────────────────

def _sync_fetch_tickers(exchange_id: str, symbols: list[str]) -> dict[str, dict]:
    """Run in thread executor: fetch bid/ask for each symbol from one exchange."""
    try:
        import ccxt  # sync version; no aiohttp needed
        cls = getattr(ccxt, exchange_id, None)
        if cls is None:
            return {}
        ex = cls({"enableRateLimit": True, "timeout": 12_000})
        results: dict[str, dict] = {}
        for sym in symbols:
            try:
                t = ex.fetch_ticker(sym)
                bid, ask = t.get("bid"), t.get("ask")
                if bid and ask:
                    results[sym] = {"bid": float(bid), "ask": float(ask)}
            except Exception:
                pass
        return results
    except Exception as e:
        log.debug(f"ccxt [{exchange_id}]: {e}")
        return {}


async def _afetch(exchange_id: str, symbols: list[str]) -> dict[str, dict]:
    loop = asyncio.get_event_loop()
    return await loop.run_in_executor(_executor, _sync_fetch_tickers, exchange_id, symbols)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


# ─── Spatial arbitrage ────────────────────────────────────────────────────────

async def _spatial_scan() -> list[dict]:
    pairs = [sym for _, sym in SPATIAL_PAIRS]

    raw = await asyncio.gather(
        *[_afetch(ex_id, pairs) for ex_id in _EXCHANGE_FEES],
        return_exceptions=True,
    )
    ex_data: dict[str, dict] = {
        ex_id: result
        for ex_id, result in zip(_EXCHANGE_FEES, raw)
        if isinstance(result, dict)
    }

    opps: list[dict] = []

    for base, pair in SPATIAL_PAIRS:
        bids = {ex: ex_data[ex][pair]["bid"] for ex in ex_data if pair in ex_data[ex]}
        asks = {ex: ex_data[ex][pair]["ask"] for ex in ex_data if pair in ex_data[ex]}

        if len(bids) < 2 or len(asks) < 2:
            continue

        sell_ex  = max(bids, key=bids.__getitem__)
        buy_ex   = min(asks, key=asks.__getitem__)
        if sell_ex == buy_ex:
            continue

        best_bid = bids[sell_ex]
        best_ask = asks[buy_ex]
        gross    = (best_bid - best_ask) / best_ask
        if gross <= 0:
            continue

        fees     = _EXCHANGE_FEES[buy_ex] + _EXCHANGE_FEES[sell_ex]
        transfer = _NETWORK_COST.get(base, 0.001)
        net      = gross - fees - transfer

        if net >= MIN_NET_PROFIT_PCT:
            opps.append({
                "id":                f"spatial_{base}_{buy_ex}_{sell_ex}",
                "type":              "spatial",
                "pair":              pair,
                "ticker":            base,
                "buy_exchange":      buy_ex.upper(),
                "sell_exchange":     sell_ex.upper(),
                "buy_price":         round(best_ask, 6),
                "sell_price":        round(best_bid, 6),
                "gross_profit_pct":  round(gross * 100, 4),
                "net_profit_pct":    round(net * 100, 4),
                "fees_pct":          round(fees * 100, 4),
                "transfer_cost_pct": round(transfer * 100, 4),
                "path": [
                    f"BUY  {base} @ {buy_ex.upper()}  ${best_ask:,.4f}",
                    f"XFER {base} on-chain (est. {transfer*100:.3f}% cost)",
                    f"SELL {base} @ {sell_ex.upper()} ${best_bid:,.4f}",
                ],
                "detected_at": _now_iso(),
            })
            log.info(
                "[ARB·SPATIAL] %s %s→%s  gross=%.3f%% net=%.3f%%",
                pair, buy_ex, sell_ex, gross * 100, net * 100,
            )

    return opps


# ─── Triangular arbitrage ─────────────────────────────────────────────────────

async def _triangular_scan() -> list[dict]:
    """
    Evaluate USDT→A→B→USDT cycles on Binance.

    Maths (fee deducted at each leg):
      qty_A  = (1 / ask[A/USDT]) * (1 - fee)
      qty_B  = (qty_A / ask[B/A]) * (1 - fee)
      final  = (qty_B * bid[B/USDT]) * (1 - fee)
      yield  = final - 1.0
    """
    # Collect all required pairs without duplicates
    needed: set[str] = set()
    for a, b, cross in _TRI_ROUTES:
        needed.add(f"{a}/USDT")
        needed.add(f"{b}/USDT")
        needed.add(cross)

    tickers = await _afetch("binance", list(needed))
    if not tickers:
        return []

    fee  = _EXCHANGE_FEES["binance"]
    opps: list[dict] = []

    for a, b, cross in _TRI_ROUTES:
        p_a = f"{a}/USDT"
        p_b = f"{b}/USDT"
        if p_a not in tickers or p_b not in tickers or cross not in tickers:
            continue

        ask_a_usdt = tickers[p_a]["ask"]
        ask_cross  = tickers[cross]["ask"]
        bid_b_usdt = tickers[p_b]["bid"]

        qty_a  = (1.0 / ask_a_usdt) * (1 - fee)
        qty_b  = (qty_a / ask_cross) * (1 - fee)
        final  = qty_b * bid_b_usdt * (1 - fee)
        net    = (final - 1.0) * 100

        if net >= MIN_NET_PROFIT_PCT * 100:
            opps.append({
                "id":                f"tri_USDT_{a}_{b}_USDT",
                "type":              "triangular",
                "pair":              f"USDT→{a}→{b}→USDT",
                "ticker":            a,
                "buy_exchange":      "BINANCE",
                "sell_exchange":     "BINANCE",
                "buy_price":         round(ask_a_usdt, 6),
                "sell_price":        round(bid_b_usdt, 6),
                "gross_profit_pct":  round(net + fee * 3 * 100, 4),
                "net_profit_pct":    round(net, 4),
                "fees_pct":          round(fee * 3 * 100, 4),
                "transfer_cost_pct": 0.0,
                "path": [
                    f"USDT → {a}  @ ${ask_a_usdt:,.4f}  (BUY {p_a})",
                    f"{a} → {b}  via {cross}  @ ${ask_cross:,.6f}",
                    f"{b} → USDT  @ ${bid_b_usdt:,.4f}  (SELL {p_b})",
                ],
                "detected_at": _now_iso(),
            })
            log.info(
                "[ARB·TRI] USDT→%s→%s→USDT  net=%.3f%%", a, b, net
            )

    return opps


# ─── Main worker ──────────────────────────────────────────────────────────────

async def arbitrage_worker():
    log.info("Arbitrage worker started — first scan in 30 s…")
    await asyncio.sleep(30)

    from services import signal_bus

    spatial_last = 0.0
    tri_last     = 0.0

    while True:
        try:
            now      = time.monotonic()
            new_opps: list[dict] = []

            if now - spatial_last >= SPATIAL_SCAN_INTERVAL:
                s = await _spatial_scan()
                new_opps.extend(s)
                spatial_last = now
                log.info("Spatial scan: %d opportunity(s)", len(s))

            if now - tri_last >= TRI_SCAN_INTERVAL:
                t = await _triangular_scan()
                new_opps.extend(t)
                tri_last = now
                log.info("Triangular scan: %d opportunity(s)", len(t))

            if new_opps:
                existing = {o["id"]: o for o in _opportunities}
                for opp in new_opps:
                    existing[opp["id"]] = opp

                _opportunities.clear()
                _opportunities.extend(
                    sorted(existing.values(), key=lambda o: o["detected_at"], reverse=True)[:20]
                )

                _arb_map.clear()
                for o in _opportunities:
                    t = o["ticker"]
                    if o["net_profit_pct"] > _arb_map.get(t, 0.0):
                        _arb_map[t] = o["net_profit_pct"]

                await signal_bus.publish("arbitrage_update", {
                    "opportunities": _opportunities,
                    "arb_map": _arb_map,
                })

        except Exception:
            log.exception("Arbitrage worker error")

        await asyncio.sleep(10)
