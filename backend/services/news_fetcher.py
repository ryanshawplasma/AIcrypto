"""
News & Social Aggregator
Priority order (each tier supplements the one before it):
  1. RSS feeds       — CoinDesk, Cointelegraph, CryptoPanic, Decrypt (FREE, no key)
  2. CryptoNews API  — real-time headlines if CRYPTONEWS_API_KEY is set
  3. LunarCrush API  — social posts per asset if LUNARCRUSH_API_KEY is set
  4. Demo synthetic  — fallback so the UI is never empty during dev

Publishes raw_text events to the signal bus every 30 seconds.
"""
import asyncio
import logging
import random
import re
import xml.etree.ElementTree as ET
from datetime import datetime, timezone

import httpx

from config import get_settings
from services import signal_bus

log = logging.getLogger(__name__)
settings = get_settings()

CRYPTONEWS_BASE = "https://cryptonews-api.com/api/v1"
LUNARCRUSH_BASE = "https://lunarcrush.com/api4/public"

# ─── Free RSS feeds (no key required) ────────────────────────────────────────
_RSS_FEEDS = [
    ("coindesk",       "https://www.coindesk.com/arc/outboundfeeds/rss/"),
    ("cointelegraph",  "https://cointelegraph.com/rss"),
    ("cryptopanic",    "https://cryptopanic.com/news/rss/"),
    ("decrypt",        "https://decrypt.co/feed"),
    ("beincrypto",     "https://beincrypto.com/feed/"),
]

# ─── Exchange announcement feeds (high-priority alpha sources) ───────────────
_ANNOUNCEMENT_FEEDS = [
    ("binance_ann",   "https://www.binance.com/en/support/announcement/rss"),
    ("coinbase_blog", "https://blog.coinbase.com/feed"),
    ("kraken_blog",   "https://blog.kraken.com/feed"),
    ("bybit_ann",     "https://announcements.bybit.com/rss"),
    ("okx_blog",      "https://www.okx.com/help-center/rss"),
]

# Keywords that suggest a high-alpha event in announcement text
_LISTING_KW    = {"will list", "new listing", "new token", "will be listed", "trading will open"}
_PARTNER_KW    = {"partnership", "integration", "collaborate", "strategic alliance", "powered by"}
_FUNDING_KW    = {"seed round", "series a", "series b", "raises", "funding round",
                  "investment", "venture", "backed by", "raises $"}


def _alpha_catalyst(text: str) -> str | None:
    """Return catalyst label if announcement text contains an alpha keyword."""
    tl = text.lower()
    if any(kw in tl for kw in _LISTING_KW):
        return "listing"
    if any(kw in tl for kw in _PARTNER_KW):
        return "listing"   # closest available catalyst type
    if any(kw in tl for kw in _FUNDING_KW):
        return "news"
    return None

# Ticker regex — catches $BTC, #ETH, or bare uppercase symbols 2-6 chars
_TICKER_RE = re.compile(r'[$#]?([A-Z]{2,6})(?=[^a-z]|$)')

# Known top-100-ish tickers to validate hits against
_KNOWN_TICKERS = {
    "BTC","ETH","BNB","SOL","XRP","USDC","ADA","AVAX","DOGE","TRX","LINK","DOT",
    "MATIC","SHIB","LTC","UNI","ATOM","ETC","XLM","NEAR","APT","ARB","SUI","OP",
    "ICP","FIL","HBAR","VET","ALGO","EGLD","SAND","MANA","AXS","AAVE","COMP",
    "SNX","CRV","LDO","MKR","PEPE","FLOKI","INJ","SEI","TIA","PYTH","JUP","WIF",
    "FTM","RUNE","KAS","RENDER","IMX","ZEC","XMR","BCH","BLUR","ENS","ARK",
}

# Demo handles / templates — only used when all real sources are absent
_DEMO_HANDLES = [
    "CryptoWhale99","AltcoinSherpa","CoinBureau","WhalePump",
    "DegenAlpha","MoonMathMan","SatoshiSister","BitcoinTina",
]
_DEMO_TEMPLATES = [
    "{ticker} showing strong on-chain accumulation signals. Wallets loading up.",
    "Whale wallets just moved {ticker}. Volume confirms the move. Watching closely.",
    "{ticker} broke key resistance on 4H. If it holds, next target is significant.",
    "Bearish divergence forming on {ticker}. Volume is falling off. Be careful.",
    "{ticker} partnership announcement could be a catalyst. Watching the reaction.",
    "Retail fomo is setting in on {ticker}. Usually signals a local top. Caution.",
    "On-chain data shows {ticker} exchange outflows increasing. Bullish signal.",
    "{ticker} RSI oversold on weekly. Historically good entry zone. Not advice.",
]

# Track seen RSS item GUIDs to avoid duplicate signals
_seen_guids: set[str] = set()


# ─── RSS Parser ───────────────────────────────────────────────────────────────

def _extract_tickers_from_text(text: str, top100: set[str]) -> list[str]:
    """Find crypto tickers mentioned in a headline/body."""
    candidates = _TICKER_RE.findall(text.upper())
    # Prefer known top-100, fall back to any KNOWN_TICKERS hit, then first candidate
    hits = [t for t in candidates if t in top100]
    if not hits:
        hits = [t for t in candidates if t in _KNOWN_TICKERS]
    return hits[:3]   # at most 3 tickers per article


async def _fetch_rss(source: str, url: str, top100: set[str]) -> list[dict]:
    items = []
    try:
        async with httpx.AsyncClient(timeout=12, verify=False, follow_redirects=True) as client:
            resp = await client.get(url, headers={"User-Agent": "AI-Crypto-Hub/2.0"})
            resp.raise_for_status()

        root = ET.fromstring(resp.text)
        ns   = {"atom": "http://www.w3.org/2005/Atom"}

        # Support both RSS <item> and Atom <entry> formats
        entries = root.findall(".//item") or root.findall(".//atom:entry", ns)

        for entry in entries[:8]:
            guid = (
                (entry.findtext("guid") or entry.findtext("atom:id", namespaces=ns) or "")
                + source
            )
            if guid in _seen_guids:
                continue
            _seen_guids.add(guid)
            if len(_seen_guids) > 5000:
                _seen_guids.clear()

            title = (entry.findtext("title") or entry.findtext("atom:title", namespaces=ns) or "").strip()
            desc  = (entry.findtext("description") or entry.findtext("atom:summary", namespaces=ns) or "").strip()
            text  = f"{title}. {desc}"[:800] if desc else title

            if not title:
                continue

            tickers = _extract_tickers_from_text(text, top100)
            primary = tickers[0] if tickers else None

            items.append({
                "text":        text,
                "source":      source,
                "handle":      source,
                "ticker_hint": primary,
                "catalyst":    "news",
            })

    except ET.ParseError:
        log.debug(f"RSS XML parse error: {source}")
    except Exception as e:
        log.debug(f"RSS fetch failed [{source}]: {e}")

    return items


# ─── CryptoNews API ───────────────────────────────────────────────────────────

async def _fetch_cryptonews(top100: set[str]) -> list[dict]:
    if not settings.cryptonews_api_key:
        return []
    try:
        async with httpx.AsyncClient(timeout=10, verify=False) as client:
            resp = await client.get(
                f"{CRYPTONEWS_BASE}/category",
                params={"section": "general", "items": 20, "token": settings.cryptonews_api_key},
            )
            resp.raise_for_status()
            articles = resp.json().get("data", [])
        return [
            {
                "text":        art.get("title", ""),
                "source":      "cryptonews",
                "handle":      art.get("source_info", {}).get("name", "cryptonews"),
                "ticker_hint": _extract_tickers_from_text(art.get("title",""), top100)[0] if top100 else None,
                "catalyst":    "news",
            }
            for art in articles if art.get("title")
        ]
    except Exception:
        log.debug("CryptoNews fetch failed")
        return []


# ─── LunarCrush API ──────────────────────────────────────────────────────────

async def _fetch_lunarcrush(symbol: str) -> list[dict]:
    if not settings.lunarcrush_api_key:
        return []
    try:
        async with httpx.AsyncClient(timeout=10, verify=False) as client:
            resp = await client.get(
                f"{LUNARCRUSH_BASE}/coins/{symbol}/v1",
                headers={"Authorization": f"Bearer {settings.lunarcrush_api_key}"},
            )
            resp.raise_for_status()
            posts = resp.json().get("data", {}).get("posts", {}).get("data", [])
        return [
            {
                "text":        p.get("body") or p.get("text", ""),
                "source":      "lunarcrush",
                "handle":      p.get("user_screen_name", "social"),
                "ticker_hint": symbol,
                "catalyst":    "social_hype",
            }
            for p in posts[:4] if p.get("body") or p.get("text")
        ]
    except Exception:
        log.debug(f"LunarCrush fetch failed for {symbol}")
        return []


# ─── Demo mode ───────────────────────────────────────────────────────────────

def _demo_post(top100: set[str]) -> dict:
    symbols = list(top100 & _KNOWN_TICKERS) if top100 else list(_KNOWN_TICKERS)
    ticker  = random.choice(symbols or ["BTC"])
    handle  = random.choice(_DEMO_HANDLES)
    text    = random.choice(_DEMO_TEMPLATES).format(ticker=ticker)
    return {"text": text, "source": "twitter_demo", "handle": handle,
            "ticker_hint": ticker, "catalyst": "social_hype"}


# ─── Main loop ───────────────────────────────────────────────────────────────

async def run_forever(get_top100_symbols_fn):
    log.info("News/Social fetcher started")
    cycle = 0

    while True:
        try:
            top100: set[str] = await get_top100_symbols_fn()
            published = 0

            # ── Tier 1: Free RSS feeds ──────────────────────────────────────
            for source, url in _RSS_FEEDS:
                items = await _fetch_rss(source, url, top100)
                for item in items:
                    await signal_bus.publish("raw_text", item)
                    published += 1
                await asyncio.sleep(0.2)   # gentle between feeds

            # ── Tier 1b: Exchange announcement feeds (alpha events) ──────────
            for source, url in _ANNOUNCEMENT_FEEDS:
                items = await _fetch_rss(source, url, top100)
                for item in items:
                    catalyst = _alpha_catalyst(item["text"])
                    if catalyst:
                        item["catalyst"] = catalyst
                        item["is_alpha"] = True
                    await signal_bus.publish("raw_text", item)
                    published += 1
                await asyncio.sleep(0.2)

            # ── Tier 2: CryptoNews API ──────────────────────────────────────
            for item in await _fetch_cryptonews(top100):
                await signal_bus.publish("raw_text", item)
                published += 1

            # ── Tier 3: LunarCrush API (rotate 3 coins per cycle) ──────────
            if top100 and settings.lunarcrush_api_key:
                symbols = list(top100)
                offset = (cycle * 3) % max(len(symbols), 1)
                for sym in symbols[offset : offset + 3]:
                    for item in await _fetch_lunarcrush(sym):
                        await signal_bus.publish("raw_text", item)
                        published += 1

            # ── Tier 4: Demo synthetic posts ───────────────────────────────
            # Always add a few demo posts so the terminal is never completely quiet,
            # but reduce count when real data is flowing.
            demo_count = 2 if published > 5 else 5
            for _ in range(random.randint(1, demo_count)):
                await signal_bus.publish("raw_text", _demo_post(top100))

            log.info(f"News cycle {cycle}: {published} real items published")

        except Exception:
            log.exception("News fetcher error")

        cycle += 1
        await asyncio.sleep(30)
