"""
AI Sentiment Engine — Claude-powered async worker.
Consumes raw_text events from the signal bus, calls Claude to extract
a structured AISignal, then republishes an ai_signal event.
"""
import asyncio
import json
import logging
from datetime import datetime, timezone

import anthropic

from config import get_settings
from database import AsyncSessionLocal
from models.signal import AISignalRecord
from services import signal_bus
from services.hype_decay import record_hype_event
from services.influencer_tracker import record_signal_for_influencer

log = logging.getLogger(__name__)
settings = get_settings()

_SYSTEM_PROMPT = """You are a crypto trading signal extractor.
Given raw social media text or news, extract a JSON object with EXACTLY these fields:
{
  "ticker": "string — the primary crypto ticker symbol (e.g. BTC, ETH). Use UNKNOWN if none found.",
  "isTop100": boolean — true if this ticker is likely a well-known top-100 asset,
  "catalyst": "listing" | "news" | "social_hype",
  "sentiment": "bullish" | "bearish" | "neutral",
  "confidence": float between 0.0 and 1.0,
  "sarcasmDetected": boolean,
  "extractedTextSummary": "string — one-sentence summary of the key signal"
}
Return ONLY valid JSON. No markdown, no explanation."""


async def _call_claude(text: str, ticker_hint: str | None, catalyst_hint: str) -> dict | None:
    client = anthropic.AsyncAnthropic(api_key=settings.anthropic_api_key)
    user_msg = f"catalyst_hint: {catalyst_hint}\nticker_hint: {ticker_hint or 'unknown'}\n\nText:\n{text[:1500]}"

    try:
        msg = await client.messages.create(
            model="claude-haiku-4-5-20251001",
            max_tokens=256,
            system=_SYSTEM_PROMPT,
            messages=[{"role": "user", "content": user_msg}],
        )
        raw = msg.content[0].text.strip()
        return json.loads(raw)
    except json.JSONDecodeError:
        log.warning("Claude returned non-JSON; skipping")
        return None
    except anthropic.APIError as e:
        log.error(f"Claude API error: {e}")
        return None


_BULLISH_TERMS = {
    "bullish", "buy", "long", "accumulate", "accumulating", "moon", "mooning",
    "pump", "breakout", "ath", "surge", "rally", "partnership", "adoption",
    "upgrade", "launch", "listing", "integration", "institutional", "etf",
    "approved", "milestone", "bullrun", "hodl", "diamond hands", "dip buy",
    "undervalued", "gem", "potential", "explode", "🚀", "🟢", "📈", "💎",
}
_BEARISH_TERMS = {
    "bearish", "sell", "short", "dump", "dumping", "crash", "crashing", "drop",
    "fall", "rug", "rugpull", "scam", "exit", "exit scam", "overvalued", "bubble",
    "fake", "dead", "bear", "correction", "warning", "risk", "danger", "avoid",
    "delisted", "hack", "exploit", "vulnerability", "lawsuit", "sec", "ban",
    "🔴", "📉", "💀", "🪦",
}
_SARCASM_PHRASES = {
    "yeah right", "totally legit", "trust me bro", "definitely not a scam",
    "100% safe", "to the moon 🤣", "lmao", "💀", "🤣", "😂",
    "nfa dyor", "obvious", "surprise surprise",
}


def _mock_signal(text: str, ticker_hint: str | None, catalyst_hint: str) -> dict:
    """Keyword-based sentiment fallback (used when no ANTHROPIC_API_KEY is set)."""
    t = text.lower()
    words = set(t.split())

    bull_hits = len(_BULLISH_TERMS & words) + sum(p in t for p in _BULLISH_TERMS if " " in p)
    bear_hits = len(_BEARISH_TERMS & words) + sum(p in t for p in _BEARISH_TERMS if " " in p)
    sarcasm   = any(phrase in t for phrase in _SARCASM_PHRASES)

    if sarcasm:
        # Flip apparent sentiment
        bull_hits, bear_hits = bear_hits, bull_hits + 2

    if bull_hits > bear_hits:
        sentiment = "bullish"
        raw_conf  = 0.52 + min(bull_hits * 0.07, 0.38)
    elif bear_hits > bull_hits:
        sentiment = "bearish"
        raw_conf  = 0.52 + min(bear_hits * 0.07, 0.38)
    else:
        sentiment = "neutral"
        raw_conf  = 0.44 + min((bull_hits + bear_hits) * 0.03, 0.20)

    # News headlines tend to be higher confidence than social chatter
    if catalyst_hint == "news":
        raw_conf = min(raw_conf + 0.08, 0.92)

    confidence = round(raw_conf, 2)
    ticker = ticker_hint or "BTC"
    summary = text[:140] + ("…" if len(text) > 140 else "")

    return {
        "ticker": ticker,
        "isTop100": True,
        "catalyst": catalyst_hint,
        "sentiment": sentiment,
        "confidence": confidence,
        "sarcasmDetected": sarcasm,
        "extractedTextSummary": summary,
    }


async def _persist_signal(signal: dict, source_text: str, handle: str | None) -> int:
    async with AsyncSessionLocal() as session:
        record = AISignalRecord(
            ticker=signal["ticker"],
            is_top100=signal.get("isTop100", False),
            catalyst=signal["catalyst"],
            sentiment=signal["sentiment"],
            confidence=signal["confidence"],
            sarcasm_detected=signal.get("sarcasmDetected", False),
            extracted_text_summary=signal.get("extractedTextSummary", ""),
            source_text=source_text[:2000],
            source_handle=handle,
        )
        session.add(record)
        await session.flush()
        record_id = record.id
        await session.commit()
    return record_id


async def run_forever():
    log.info("Sentiment engine started")
    queue = signal_bus.subscribe("raw_text")

    while True:
        event = await queue.get()
        payload = event["data"]

        text: str = payload.get("text", "")
        handle: str | None = payload.get("handle")
        ticker_hint: str | None = payload.get("ticker_hint")
        catalyst_hint: str = payload.get("catalyst", "social_hype")

        if not text.strip():
            continue

        try:
            if settings.anthropic_api_key:
                signal = await _call_claude(text, ticker_hint, catalyst_hint)
            else:
                signal = None

            if signal is None:
                signal = _mock_signal(text, ticker_hint, catalyst_hint)

            record_id = await _persist_signal(signal, text, handle)

            # Track hype events per ticker
            await record_hype_event(signal["ticker"], handle or "unknown")

            # Update influencer scorecard
            if handle:
                await record_signal_for_influencer(handle, signal)

            enriched = {
                **signal,
                "id": record_id,
                "handle": handle,
                "sourceText": text[:280],
                "timestamp": datetime.now(timezone.utc).isoformat(),
            }

            # Broadcast to UI terminal
            await signal_bus.publish("ai_signal", enriched)

            # Route high-confidence bullish signals to trading engine
            if (
                signal["sentiment"] == "bullish"
                and signal["confidence"] >= settings.confidence_threshold
                and not signal.get("sarcasmDetected", False)
                and signal["ticker"] != "UNKNOWN"
            ):
                await signal_bus.publish("trade_trigger", {**enriched, "signal_id": record_id})

        except Exception:
            log.exception("Sentiment engine processing error")

        await asyncio.sleep(0)   # yield to event loop
