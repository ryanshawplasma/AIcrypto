"""
AI Crypto Trading Bot & Sentiment Aggregator Hub — Backend Entry Point
"""
import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, WebSocket
from fastapi.middleware.cors import CORSMiddleware
import uvicorn

from config import get_settings
from database import init_db
from api.routes import router
from api.routes_intelligence import router as intelligence_router, set_engine as _set_mi_engine
from api.routes_settings import router as settings_router
from api.routes_liquidity import router as liquidity_router, set_liquidity_service as _set_liquidity_svc
from api.routes_aether import router as aether_router
from api.routes_omniverse import router as omniverse_router
from api.websocket import websocket_endpoint
from services.market_intelligence import DataIngestionEngine, apply_fast_event_loop, WhaleLiquidityService
from services.coingecko import run_forever as coingecko_forever, get_top100_symbols
from services.news_fetcher import run_forever as news_forever
from services.sentiment_engine import run_forever as sentiment_forever
from services.hype_decay import broadcast_hype_stats_forever
from services.influencer_tracker import broadcast_leaderboard_forever
from services.paper_trading import trade_trigger_worker, price_monitor_worker
from services.whale_tracker import run_forever as whale_forever
from services.cex_sync import run_forever as cex_sync_forever
from services.onchain_sync import run_forever as onchain_sync_forever
from services.portfolio_manager import ensure_default_paper_portfolio, migrate_existing_positions
from services.strategy_compiler import strategy_execution_worker
from services.market_regime import market_regime_worker
from services.arbitrage import arbitrage_worker
from services.derivatives import derivatives_worker
from services.omniverse_bridge import run_forever as omniverse_forever

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
log = logging.getLogger(__name__)
settings = get_settings()

# Patch event loop before any loop is created
_loop_impl = apply_fast_event_loop()


@asynccontextmanager
async def lifespan(app: FastAPI):
    log.info("Initializing database…")
    await init_db()
    log.info("Database ready")

    # Ensure the default paper portfolio exists and link legacy positions
    paper_id = await ensure_default_paper_portfolio()
    migrated = await migrate_existing_positions(paper_id)
    if migrated:
        log.info(f"Migrated {migrated} existing position(s) to paper portfolio {paper_id}")

    # Market Intelligence Engine
    mi_engine = DataIngestionEngine(
        whale_alert_key = getattr(settings, "whale_alert_api_key", None) or None,
        bitquery_key    = getattr(settings, "bitquery_api_key",    None) or None,
        coinstats_key   = getattr(settings, "coinstats_api_key",   None) or None,
    )
    await mi_engine.start()
    _set_mi_engine(mi_engine)
    log.info(f"Market Intelligence Engine started (event loop: {_loop_impl})")

    # Whale Liquidity Service — order book walls + CoinGlass OI
    liquidity_svc = WhaleLiquidityService(
        symbols                  = ["BTC", "ETH", "SOL", "BNB", "XRP"],
        coinglass_api_key        = settings.coinglass_api_key or "",
        bin_size                 = settings.liquidity_bin_size,
        mega_whale_threshold_usd = settings.liquidity_mega_whale_usd,
        poll_interval_s          = settings.liquidity_poll_interval_s,
        timeout_s                = settings.liquidity_timeout_s,
        depth_limit              = settings.liquidity_depth_limit,
        top_walls                = settings.liquidity_top_walls,
    )
    await liquidity_svc.start()
    _set_liquidity_svc(liquidity_svc)
    log.info("WhaleLiquidityService started ✓")

    tasks = [
        asyncio.create_task(coingecko_forever(),            name="coingecko"),
        asyncio.create_task(news_forever(get_top100_symbols), name="news_fetcher"),
        asyncio.create_task(sentiment_forever(),            name="sentiment_engine"),
        asyncio.create_task(broadcast_hype_stats_forever(), name="hype_broadcast"),
        asyncio.create_task(broadcast_leaderboard_forever(),name="influencer_broadcast"),
        asyncio.create_task(trade_trigger_worker(),         name="trade_trigger"),
        asyncio.create_task(price_monitor_worker(),         name="price_monitor"),
        asyncio.create_task(whale_forever(),                name="whale_tracker"),
        asyncio.create_task(cex_sync_forever(),             name="cex_sync"),
        asyncio.create_task(onchain_sync_forever(),         name="onchain_sync"),
        asyncio.create_task(strategy_execution_worker(),   name="strategy_executor"),
        asyncio.create_task(market_regime_worker(),        name="market_regime"),
        asyncio.create_task(arbitrage_worker(),             name="arbitrage"),
        asyncio.create_task(derivatives_worker(),           name="derivatives"),
        asyncio.create_task(omniverse_forever(),            name="omniverse_bridge"),
    ]
    log.info("All background workers launched ✓")

    yield  # app runs here

    await mi_engine.stop()
    await liquidity_svc.stop()
    for t in tasks:
        t.cancel()


app = FastAPI(
    title="AI Crypto Hub",
    version="1.0.0",
    description="Event-driven AI Crypto Trading Bot & Sentiment Aggregator",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins.split(","),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(router)
app.include_router(intelligence_router)
app.include_router(settings_router)
app.include_router(liquidity_router)
app.include_router(aether_router)
app.include_router(omniverse_router)


@app.websocket("/ws")
async def ws(websocket: WebSocket):
    await websocket_endpoint(websocket)


@app.get("/health")
async def health():
    return {"status": "ok", "live_trading": settings.live_trading_enabled}


if __name__ == "__main__":
    uvicorn.run(
        "main:app",
        host=settings.backend_host,
        port=settings.backend_port,
        reload=False,
        log_level="info",
    )
