"""
Multi-entity portfolio manager.
Handles paper, CEX, and on-chain portfolio entities, NAV calculation, and DB sync.
"""
import json
import logging
from datetime import datetime, timezone

from sqlalchemy import select, delete
from database import AsyncSessionLocal
from models.portfolio import Portfolio, Holding, Position

log = logging.getLogger(__name__)

# Module-level default paper portfolio ID — set once at startup
_default_paper_id: int | None = None


# ─── Startup / Migration ──────────────────────────────────────────────────────

async def ensure_default_paper_portfolio() -> int:
    """Create the default paper portfolio if none exists. Returns its ID."""
    global _default_paper_id
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            select(Portfolio).where(Portfolio.type == "paper").order_by(Portfolio.id)
        )
        existing = result.scalars().first()
        if existing:
            _default_paper_id = existing.id
            return existing.id

        portfolio = Portfolio(name="Paper Portfolio", type="paper", current_value_usd=10_000.0)
        session.add(portfolio)
        await session.commit()
        await session.refresh(portfolio)
        _default_paper_id = portfolio.id
        log.info(f"Created default paper portfolio (id={portfolio.id})")
        return portfolio.id


async def migrate_existing_positions(paper_portfolio_id: int) -> int:
    """Assign unlinked positions to the default paper portfolio."""
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            select(Position).where(Position.portfolio_id == None)  # noqa: E711
        )
        positions = result.scalars().all()
        for pos in positions:
            pos.portfolio_id = paper_portfolio_id
        await session.commit()
        return len(positions)


# ─── Serializers ──────────────────────────────────────────────────────────────

def _serialize_portfolio(p: Portfolio) -> dict:
    creds = json.loads(p.credentials_json or "{}")
    safe_creds: dict = {}
    if p.type == "cex_api":
        key = creds.get("api_key", "")
        safe_creds = {
            "exchange_id": creds.get("exchange_id", ""),
            "api_key_hint": (key[:6] + "..." if len(key) > 6 else key),
        }
    elif p.type == "on_chain_address":
        safe_creds = {"chain": creds.get("chain", ""), "address": creds.get("address", "")}

    return {
        "id": p.id,
        "name": p.name,
        "type": p.type,
        "credentials": safe_creds,
        "current_value_usd": p.current_value_usd,
        "ai_trading_enabled": bool(p.ai_trading_enabled),
        "created_at": p.created_at.isoformat() if p.created_at else None,
        "updated_at": p.updated_at.isoformat() if p.updated_at else None,
    }


def _serialize_holding(h: Holding, price_cache: dict | None = None) -> dict:
    cp = (price_cache or {}).get(h.ticker, h.current_price)
    qty = h.quantity
    usd_val = (qty * cp) if (cp and qty) else h.usd_value
    cost = (qty * h.avg_entry_price) if h.avg_entry_price else None
    upnl = round(usd_val - cost, 4) if (usd_val is not None and cost) else None
    roi = round((usd_val - cost) / cost * 100, 2) if (cost and cost > 0 and usd_val is not None) else None

    return {
        "id": h.id,
        "portfolio_id": h.portfolio_id,
        "ticker": h.ticker,
        "quantity": qty,
        "avg_entry_price": h.avg_entry_price,
        "current_price": round(cp, 6) if cp else None,
        "usd_value": round(usd_val, 2) if usd_val else None,
        "cost_basis_usd": round(cost, 2) if cost else None,
        "unrealized_pnl": upnl,
        "roi_pct": roi,
        "last_synced_at": h.last_synced_at.isoformat() if h.last_synced_at else None,
    }


# ─── CRUD ─────────────────────────────────────────────────────────────────────

async def get_all_portfolios() -> list[dict]:
    async with AsyncSessionLocal() as session:
        result = await session.execute(select(Portfolio).order_by(Portfolio.id))
        return [_serialize_portfolio(p) for p in result.scalars().all()]


async def get_portfolio_holdings(portfolio_id: int) -> list[dict]:
    """Returns holdings with live-price NAV metrics."""
    from services.paper_trading import get_price_cache
    price_cache = get_price_cache()

    async with AsyncSessionLocal() as session:
        h_result = await session.execute(
            select(Holding).where(Holding.portfolio_id == portfolio_id)
        )
        holdings = h_result.scalars().all()

        p_result = await session.execute(select(Portfolio).where(Portfolio.id == portfolio_id))
        portfolio = p_result.scalar_one_or_none()
        if not portfolio:
            return []

        serialized = [_serialize_holding(h, price_cache) for h in holdings]

        # Recompute NAV live and persist
        nav = sum(h["usd_value"] or 0 for h in serialized)
        if nav > 0 and portfolio:
            portfolio.current_value_usd = round(nav, 2)
            portfolio.updated_at = datetime.now(timezone.utc)
            await session.commit()

        return serialized


async def create_portfolio(name: str, ptype: str, credentials: dict) -> dict:
    async with AsyncSessionLocal() as session:
        p = Portfolio(
            name=name,
            type=ptype,
            credentials_json=json.dumps(credentials),
            current_value_usd=10_000.0 if ptype == "paper" else 0.0,
        )
        session.add(p)
        await session.commit()
        await session.refresh(p)
        return _serialize_portfolio(p)


async def set_ai_trading(portfolio_id: int, enabled: bool) -> dict | None:
    """Enable or disable AI auto-trading for a paper portfolio."""
    async with AsyncSessionLocal() as session:
        result = await session.execute(select(Portfolio).where(Portfolio.id == portfolio_id))
        p = result.scalar_one_or_none()
        if not p:
            return None
        if p.type != "paper":
            raise ValueError("AI trading is only available for paper portfolios")
        p.ai_trading_enabled = enabled
        p.updated_at = datetime.now(timezone.utc)
        await session.commit()
        await session.refresh(p)
        return _serialize_portfolio(p)


async def get_ai_enabled_portfolio_id() -> int | None:
    """Return the ID of the first AI-trading-enabled paper portfolio, or None."""
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            select(Portfolio)
            .where(Portfolio.type == "paper", Portfolio.ai_trading_enabled == True)  # noqa: E712
            .order_by(Portfolio.id)
        )
        p = result.scalars().first()
        return p.id if p else None


async def rename_portfolio(portfolio_id: int, new_name: str) -> dict | None:
    async with AsyncSessionLocal() as session:
        result = await session.execute(select(Portfolio).where(Portfolio.id == portfolio_id))
        p = result.scalar_one_or_none()
        if not p:
            return None
        p.name = new_name.strip()
        p.updated_at = datetime.now(timezone.utc)
        await session.commit()
        await session.refresh(p)
        return _serialize_portfolio(p)


async def delete_portfolio(portfolio_id: int) -> bool:
    async with AsyncSessionLocal() as session:
        result = await session.execute(select(Portfolio).where(Portfolio.id == portfolio_id))
        p = result.scalar_one_or_none()
        if not p:
            return False
        await session.delete(p)
        await session.commit()
        return True


# ─── Holdings Sync ────────────────────────────────────────────────────────────

async def upsert_holdings(portfolio_id: int, raw_holdings: list[dict]) -> float:
    """Replace all holdings for a portfolio. Returns new NAV."""
    from services.paper_trading import get_price_cache
    price_cache = get_price_cache()

    async with AsyncSessionLocal() as session:
        await session.execute(delete(Holding).where(Holding.portfolio_id == portfolio_id))

        now = datetime.now(timezone.utc)
        nav = 0.0

        for h in raw_holdings:
            ticker = h.get("ticker", "")
            qty = float(h.get("quantity", 0.0))
            avg_entry = h.get("avg_entry_price")
            cp = price_cache.get(ticker)
            usd_val = qty * cp if (cp and qty) else None
            if usd_val:
                nav += usd_val

            session.add(Holding(
                portfolio_id=portfolio_id,
                ticker=ticker,
                quantity=qty,
                avg_entry_price=avg_entry,
                current_price=cp,
                usd_value=round(usd_val, 2) if usd_val else None,
                last_synced_at=now,
            ))

        result = await session.execute(select(Portfolio).where(Portfolio.id == portfolio_id))
        p = result.scalar_one_or_none()
        if p:
            p.current_value_usd = round(nav, 2)
            p.updated_at = now

        await session.commit()
        return round(nav, 2)
