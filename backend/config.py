from pydantic_settings import BaseSettings
from pydantic import Field
from functools import lru_cache


class Settings(BaseSettings):
    anthropic_api_key: str = Field(default="", env="ANTHROPIC_API_KEY")
    coingecko_api_key: str = Field(default="", env="COINGECKO_API_KEY")
    lunarcrush_api_key: str = Field(default="", env="LUNARCRUSH_API_KEY")
    cryptonews_api_key: str = Field(default="", env="CRYPTONEWS_API_KEY")
    etherscan_api_key:    str = Field(default="", env="ETHERSCAN_API_KEY")
    whale_alert_api_key:  str = Field(default="", env="WHALE_ALERT_API_KEY")
    bitquery_api_key:     str = Field(default="", env="BITQUERY_API_KEY")
    coinstats_api_key:    str = Field(default="", env="COINSTATS_API_KEY")
    coinglass_api_key:    str = Field(default="", env="COINGLASS_API_KEY")

    # ─── Liquidity wall service ───────────────────────────────────────────────
    liquidity_bin_size:              float = Field(default=100.0,       env="LIQUIDITY_BIN_SIZE")
    liquidity_mega_whale_usd:        float = Field(default=1_000_000.0, env="MEGA_WHALE_THRESHOLD_USD")
    liquidity_poll_interval_s:       int   = Field(default=15,          env="LIQUIDITY_POLL_INTERVAL")
    liquidity_top_walls:             int   = Field(default=20,          env="LIQUIDITY_TOP_WALLS")
    liquidity_depth_limit:           int   = Field(default=1000,        env="LIQUIDITY_DEPTH_LIMIT")
    liquidity_timeout_s:             float = Field(default=10.0,        env="LIQUIDITY_TIMEOUT_S")

    exchange_id: str = Field(default="binance", env="EXCHANGE_ID")
    exchange_api_key: str = Field(default="", env="EXCHANGE_API_KEY")
    exchange_secret: str = Field(default="", env="EXCHANGE_SECRET")

    live_trading_enabled: bool = Field(default=False, env="LIVE_TRADING_ENABLED")

    database_url: str = Field(
        default="sqlite+aiosqlite:///./crypto_hub.db", env="DATABASE_URL"
    )
    backend_host: str = Field(default="0.0.0.0", env="BACKEND_HOST")
    backend_port: int = Field(default=8080, env="BACKEND_PORT")
    cors_origins: str = Field(default="http://localhost:5173", env="CORS_ORIGINS")

    # Trading risk params
    confidence_threshold: float = 0.88
    max_risk_per_trade_pct: float = 0.02   # 2% of balance
    trailing_stop_pct: float = 0.03        # 3%
    paper_balance_usd: float = 10_000.0

    # Hype decay window (minutes)
    hype_decay_window_minutes: int = 60

    # NVIDIA Omniverse
    omniverse_nucleus_url:  str = Field(default="omniverse://localhost", env="OMNIVERSE_NUCLEUS_URL")
    omniverse_scene_path:   str = Field(default="/AI_Crypto/market_viz.usd", env="OMNIVERSE_SCENE_PATH")
    omniverse_local_export: str = Field(default="market_viz.usd", env="OMNIVERSE_LOCAL_EXPORT")

    class Config:
        env_file = ".env"
        env_file_encoding = "utf-8"
        extra = "ignore"   # allow unknown env vars — required for custom liquidity config


@lru_cache
def get_settings() -> Settings:
    return Settings()
