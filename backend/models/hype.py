from sqlalchemy import Column, Integer, String, Float, DateTime
from sqlalchemy.sql import func
from database import Base


class HypeEvent(Base):
    """One row per incoming text mention of a ticker — used for velocity calculation."""

    __tablename__ = "hype_events"

    id = Column(Integer, primary_key=True, index=True)
    ticker = Column(String(20), index=True, nullable=False)
    source = Column(String(50), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), index=True)


class Top100Coin(Base):
    """Snapshot of CoinGecko top-100, refreshed every 5 minutes."""

    __tablename__ = "top100_coins"

    id = Column(Integer, primary_key=True, index=True)
    coin_id = Column(String(100), unique=True, index=True)
    symbol = Column(String(20), index=True)
    name = Column(String(100))
    current_price = Column(Float, nullable=True)
    market_cap_rank = Column(Integer, nullable=True)
    price_change_24h = Column(Float, nullable=True)
    volume_24h = Column(Float, nullable=True)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
