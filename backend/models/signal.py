from sqlalchemy import Column, Integer, String, Float, Boolean, DateTime, Text
from sqlalchemy.sql import func
from database import Base


class AISignalRecord(Base):
    __tablename__ = "ai_signals"

    id = Column(Integer, primary_key=True, index=True)
    ticker = Column(String(20), index=True, nullable=False)
    is_top100 = Column(Boolean, default=False)
    catalyst = Column(String(20), nullable=False)      # listing | news | social_hype
    sentiment = Column(String(10), nullable=False)     # bullish | bearish | neutral
    confidence = Column(Float, nullable=False)
    sarcasm_detected = Column(Boolean, default=False)
    extracted_text_summary = Column(Text)
    source_text = Column(Text)
    source_handle = Column(String(100))                # social handle / outlet name
    coin_price_at_signal = Column(Float, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
