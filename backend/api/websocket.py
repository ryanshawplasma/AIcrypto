"""
WebSocket connection manager.
Each connected client subscribes to ALL signal bus topics and receives
a unified stream of { topic, data } JSON messages.
"""
import asyncio
import json
import logging
from fastapi import WebSocket, WebSocketDisconnect

from services import signal_bus

log = logging.getLogger(__name__)

TOPICS = [
    "ai_signal",
    "price_update",
    "portfolio_update",
    "hype_update",
    "influencer_update",
    "trade_executed",
    "trade_skipped",
    "stop_loss_triggered",
    "whale_update",
    "config_update",
    "portfolio_sync_complete",
    "regime_update",
    "strategy_executed",
    "arbitrage_update",
    "derivatives_update",
]


async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    log.info(f"WS client connected: {websocket.client}")

    queues = {topic: signal_bus.subscribe(topic) for topic in TOPICS}

    async def reader():
        """Drain all topic queues and forward to client."""
        while True:
            for topic, q in queues.items():
                try:
                    event = q.get_nowait()
                    await websocket.send_text(json.dumps(event))
                except asyncio.QueueEmpty:
                    pass
            await asyncio.sleep(0.05)   # ~20 msgs/sec max per client

    reader_task = asyncio.create_task(reader())

    try:
        while True:
            # Keep connection alive; handle incoming control messages
            data = await websocket.receive_text()
            try:
                msg = json.loads(data)
                if msg.get("type") == "ping":
                    await websocket.send_text(json.dumps({"type": "pong"}))
            except Exception:
                pass
    except WebSocketDisconnect:
        log.info("WS client disconnected")
    finally:
        reader_task.cancel()
        for topic, q in queues.items():
            signal_bus.unsubscribe(topic, q)
