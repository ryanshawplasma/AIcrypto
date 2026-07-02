"""
API Key management routes.

GET  /api/settings/api-keys  — returns masked key status + category metadata
POST /api/settings/api-keys  — updates one or more keys in memory and .env
"""
import logging
from pathlib import Path

from fastapi import APIRouter
from pydantic import BaseModel

from config import get_settings

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/settings", tags=["settings"])

_ENV_PATH = Path(__file__).parent.parent / ".env"

# ─── Registry of every manageable API key ─────────────────────────────────────

_KEY_META = [
    {
        "env_var":  "ANTHROPIC_API_KEY",
        "field":    "anthropic_api_key",
        "category": "AI / LLM",
        "label":    "Anthropic API Key",
        "usage":    "Claude AI signal engine, sarcasm filter, and chat strategist",
        "get_url":  "https://console.anthropic.com/settings/keys",
        "required": True,
        "secret":   True,
    },
    {
        "env_var":  "COINGECKO_API_KEY",
        "field":    "coingecko_api_key",
        "category": "Market Data",
        "label":    "CoinGecko API Key",
        "usage":    "Price data + top-100 coins (free Demo key removes rate limits)",
        "get_url":  "https://www.coingecko.com/en/api",
        "required": False,
        "secret":   False,
    },
    {
        "env_var":  "CRYPTONEWS_API_KEY",
        "field":    "cryptonews_api_key",
        "category": "Market Data",
        "label":    "CryptoNews API Key",
        "usage":    "Real news headlines — RSS fallback (CoinDesk, Cointelegraph) active without key",
        "get_url":  "https://cryptonews-api.com",
        "required": False,
        "secret":   True,
    },
    {
        "env_var":  "LUNARCRUSH_API_KEY",
        "field":    "lunarcrush_api_key",
        "category": "Market Data",
        "label":    "LunarCrush API Key",
        "usage":    "Real social sentiment volume — synthetic simulation active without key",
        "get_url":  "https://lunarcrush.com/developers",
        "required": False,
        "secret":   True,
    },
    {
        "env_var":  "ETHERSCAN_API_KEY",
        "field":    "etherscan_api_key",
        "category": "On-Chain & Whale",
        "label":    "Etherscan API Key",
        "usage":    "ERC-20 token balances for Ethereum wallet tracking (free: 5 req/sec)",
        "get_url":  "https://etherscan.io/apis",
        "required": False,
        "secret":   True,
    },
    {
        "env_var":  "COINGLASS_API_KEY",
        "field":    "coinglass_api_key",
        "category": "On-Chain & Whale",
        "label":    "CoinGlass API Key",
        "usage":    "Futures OI per exchange for liquidity wall service — order-book-only mode without key",
        "get_url":  "https://coinglass.com/pricing",
        "required": False,
        "secret":   True,
    },
    {
        "env_var":  "WHALE_ALERT_API_KEY",
        "field":    "whale_alert_api_key",
        "category": "On-Chain & Whale",
        "label":    "Whale Alert API Key",
        "usage":    "Live cross-chain whale transactions >$100k — deterministic simulation active without key",
        "get_url":  "https://whale-alert.io/",
        "required": False,
        "secret":   True,
    },
    {
        "env_var":  "BITQUERY_API_KEY",
        "field":    "bitquery_api_key",
        "category": "On-Chain & Whale",
        "label":    "Bitquery GraphQL Key",
        "usage":    "On-chain ETH transfer analytics via GraphQL — skipped without key",
        "get_url":  "https://bitquery.io/",
        "required": False,
        "secret":   True,
    },
    {
        "env_var":  "COINSTATS_API_KEY",
        "field":    "coinstats_api_key",
        "category": "On-Chain & Whale",
        "label":    "CoinStats API Key",
        "usage":    "Normalized asset metadata for the market intelligence engine",
        "get_url":  "https://openapi.coinstats.app/",
        "required": False,
        "secret":   True,
    },
    {
        "env_var":  "EXCHANGE_API_KEY",
        "field":    "exchange_api_key",
        "category": "Exchange (Live Trading)",
        "label":    "Exchange API Key",
        "usage":    "CCXT live order execution — only needed when LIVE_TRADING_ENABLED=true",
        "get_url":  None,
        "required": False,
        "secret":   True,
    },
    {
        "env_var":  "EXCHANGE_SECRET",
        "field":    "exchange_secret",
        "category": "Exchange (Live Trading)",
        "label":    "Exchange Secret",
        "usage":    "CCXT live order signing — pairs with Exchange API Key above",
        "get_url":  None,
        "required": False,
        "secret":   True,
    },
]

_ENVVAR_TO_META = {m["env_var"]: m for m in _KEY_META}


def _mask(value: str) -> str:
    if not value:
        return ""
    if len(value) <= 8:
        return "*" * len(value)
    return "****" + value[-4:]


# ─── Routes ───────────────────────────────────────────────────────────────────

@router.get("/api-keys")
async def get_api_keys():
    s = get_settings()
    result = []
    for meta in _KEY_META:
        val = getattr(s, meta["field"], "") or ""
        result.append({
            **meta,
            "is_set": bool(val),
            "masked": _mask(val),
        })
    return {"keys": result}


class ApiKeyUpdate(BaseModel):
    updates: dict[str, str]


@router.post("/api-keys")
async def update_api_keys(body: ApiKeyUpdate):
    s = get_settings()
    updated: list[str] = []
    errors: list[str] = []

    for env_var, new_val in body.updates.items():
        meta = _ENVVAR_TO_META.get(env_var)
        if meta is None:
            errors.append(f"Unknown key: {env_var}")
            continue
        try:
            setattr(s, meta["field"], new_val)
            updated.append(env_var)
        except Exception as exc:
            errors.append(f"{env_var}: {exc}")

    if updated:
        _write_env({k: v for k, v in body.updates.items() if k in updated})

    return {"updated": updated, "errors": errors}


def _write_env(updates: dict[str, str]) -> None:
    if not _ENV_PATH.exists():
        lines = [f"{k}={v}" for k, v in updates.items()]
        _ENV_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8")
        log.info(f"Created .env with: {list(updates.keys())}")
        return

    text = _ENV_PATH.read_text(encoding="utf-8")
    written: set[str] = set()
    new_lines: list[str] = []

    for line in text.splitlines():
        stripped = line.strip()
        if stripped.startswith("#") or "=" not in stripped:
            new_lines.append(line)
            continue
        env_key = stripped.split("=", 1)[0].strip()
        if env_key in updates:
            new_lines.append(f"{env_key}={updates[env_key]}")
            written.add(env_key)
        else:
            new_lines.append(line)

    for env_var, val in updates.items():
        if env_var not in written:
            new_lines.append(f"{env_var}={val}")

    _ENV_PATH.write_text("\n".join(new_lines) + "\n", encoding="utf-8")
    log.info(f"Updated .env: {list(updates.keys())}")
