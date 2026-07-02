from sqlalchemy import Column, Integer, String, Float, Boolean, DateTime, Text, ForeignKey
from sqlalchemy.sql import func
from database import Base


class Portfolio(Base):
    __tablename__ = "portfolios"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(100), nullable=False)
    type = Column(String(20), nullable=False)          # paper | cex_api | on_chain_address
    credentials_json = Column(Text, nullable=True)     # JSON — local SQLite only, personal use
    current_value_usd = Column(Float, default=0.0)
    ai_trading_enabled = Column(Boolean, default=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now())

    # ── Risk Shield fields ────────────────────────────────────────────────────
    is_locked_out         = Column(Boolean, default=False, nullable=True)
    lockout_until         = Column(DateTime(timezone=True), nullable=True)
    daily_starting_balance = Column(Float, nullable=True)
    daily_start_date      = Column(String(10), nullable=True)  # YYYY-MM-DD (UTC)


class Holding(Base):
    __tablename__ = "holdings"

    id = Column(Integer, primary_key=True, index=True)
    portfolio_id = Column(Integer, ForeignKey("portfolios.id", ondelete="CASCADE"), nullable=False)
    ticker = Column(String(20), nullable=False, index=True)
    quantity = Column(Float, nullable=False, default=0.0)
    avg_entry_price = Column(Float, nullable=True)     # null for on-chain (unknown cost basis)
    current_price = Column(Float, nullable=True)
    usd_value = Column(Float, nullable=True)
    last_synced_at = Column(DateTime(timezone=True), nullable=True)


class Position(Base):
    __tablename__ = "positions"

    id = Column(Integer, primary_key=True, index=True)
    portfolio_id = Column(Integer, ForeignKey("portfolios.id"), nullable=True)
    ticker = Column(String(20), index=True, nullable=False)
    entry_price = Column(Float, nullable=False)
    quantity = Column(Float, nullable=False)
    allocated_usd = Column(Float, nullable=False)
    stop_loss_price = Column(Float, nullable=False)
    trailing_stop_pct = Column(Float, default=0.03)
    highest_price_seen = Column(Float, nullable=False)
    take_profit_price = Column(Float, nullable=True)
    is_manual = Column(Boolean, default=False)
    is_open = Column(Boolean, default=True)
    is_paper = Column(Boolean, default=True)
    signal_id = Column(Integer, nullable=True)
    opened_at = Column(DateTime(timezone=True), server_default=func.now())
    closed_at = Column(DateTime(timezone=True), nullable=True)
    close_price = Column(Float, nullable=True)
    pnl_usd = Column(Float, nullable=True)
    close_reason = Column(String(50), nullable=True)


class TradeLog(Base):
    __tablename__ = "trade_logs"

    id = Column(Integer, primary_key=True, index=True)
    position_id = Column(Integer, nullable=False, index=True)
    ticker = Column(String(20), nullable=False)
    action = Column(String(10), nullable=False)        # BUY | SELL
    price = Column(Float, nullable=False)
    quantity = Column(Float, nullable=False)
    usd_value = Column(Float, nullable=False)
    is_paper = Column(Boolean, default=True)
    note = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
