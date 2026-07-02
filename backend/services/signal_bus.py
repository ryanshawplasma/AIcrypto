"""
Central async event bus. Services publish events; WebSocket manager subscribes.
"""
import asyncio
import json
from typing import Any
from collections import defaultdict

_subscribers: dict[str, list[asyncio.Queue]] = defaultdict(list)


def subscribe(topic: str) -> asyncio.Queue:
    q: asyncio.Queue = asyncio.Queue(maxsize=500)
    _subscribers[topic].append(q)
    return q


def unsubscribe(topic: str, q: asyncio.Queue) -> None:
    try:
        _subscribers[topic].remove(q)
    except ValueError:
        pass


async def publish(topic: str, payload: Any) -> None:
    dead = []
    for q in _subscribers[topic]:
        try:
            q.put_nowait({"topic": topic, "data": payload})
        except asyncio.QueueFull:
            dead.append(q)
    for q in dead:
        _subscribers[topic].remove(q)
