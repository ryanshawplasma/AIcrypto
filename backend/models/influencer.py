from sqlalchemy import Column, Integer, String, Float, DateTime, Text
from sqlalchemy.sql import func
from database import Base


class InfluencerRecord(Base):
    __tablename__ = "influencers"

    id = Column(Integer, primary_key=True, index=True)
    handle = Column(String(100), unique=True, index=True, nullable=False)
    platform = Column(String(30), default="twitter")
    total_calls = Column(Integer, default=0)
    correct_calls = Column(Integer, default=0)
    # correct_calls / total_calls — recomputed on each update
    accuracy_score = Column(Float, default=0.0)
    avg_price_change_pct = Column(Float, default=0.0)  # avg % move after their call
    last_ticker_called = Column(String(20), nullable=True)
    last_called_at = Column(DateTime(timezone=True), nullable=True)
    bio_snippet = Column(Text, nullable=True)
    updated_at = Column(DateTime(timezone=True), onupdate=func.now(), server_default=func.now())
