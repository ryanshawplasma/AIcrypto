import logging
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine, async_sessionmaker
from sqlalchemy.orm import DeclarativeBase
from config import get_settings

log = logging.getLogger(__name__)
settings = get_settings()

engine = create_async_engine(settings.database_url, echo=False, future=True)
AsyncSessionLocal = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)


class Base(DeclarativeBase):
    pass


async def init_db():
    from models import signal, portfolio, influencer, hype, strategy  # noqa: F401 – register all models
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    # Additive column migration — safe to run repeatedly
    async with engine.begin() as conn:
        result = await conn.execute(text("PRAGMA table_info(positions)"))
        cols = {row[1] for row in result.fetchall()}
        for col, sql in [
            ("portfolio_id",      "ALTER TABLE positions ADD COLUMN portfolio_id INTEGER"),
            ("take_profit_price", "ALTER TABLE positions ADD COLUMN take_profit_price REAL"),
            ("is_manual",         "ALTER TABLE positions ADD COLUMN is_manual INTEGER DEFAULT 0"),
        ]:
            if col not in cols:
                await conn.execute(text(sql))
                log.info(f"Migration: added {col} to positions")

    async with engine.begin() as conn:
        result = await conn.execute(text("PRAGMA table_info(portfolios)"))
        cols = {row[1] for row in result.fetchall()}
        for col, sql in [
            ("ai_trading_enabled",   "ALTER TABLE portfolios ADD COLUMN ai_trading_enabled INTEGER DEFAULT 0"),
            ("is_locked_out",        "ALTER TABLE portfolios ADD COLUMN is_locked_out INTEGER DEFAULT 0"),
            ("lockout_until",        "ALTER TABLE portfolios ADD COLUMN lockout_until TEXT"),
            ("daily_starting_balance","ALTER TABLE portfolios ADD COLUMN daily_starting_balance REAL"),
            ("daily_start_date",     "ALTER TABLE portfolios ADD COLUMN daily_start_date TEXT"),
        ]:
            if col not in cols:
                await conn.execute(text(sql))
                log.info("Migration: added %s to portfolios", col)


async def get_db():
    async with AsyncSessionLocal() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise
