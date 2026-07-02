import { useEffect, useRef, useCallback, useState } from "react";
import type { WSEvent } from "../lib/types";

type Handler = (data: unknown) => void;

export function useWebSocket(url: string) {
  const ws = useRef<WebSocket | null>(null);
  const handlers = useRef<Map<string, Handler[]>>(new Map());
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [connected, setConnected] = useState(false);

  const connect = useCallback(() => {
    if (ws.current?.readyState === WebSocket.OPEN) return;

    const socket = new WebSocket(url);
    ws.current = socket;

    socket.onopen = () => {
      setConnected(true);
      if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
    };

    socket.onmessage = (ev) => {
      try {
        const event: WSEvent = JSON.parse(ev.data);
        const topicHandlers = handlers.current.get(event.topic) ?? [];
        topicHandlers.forEach((h) => h(event.data));
      } catch {
        // ignore parse errors
      }
    };

    socket.onclose = () => {
      setConnected(false);
      reconnectTimer.current = setTimeout(connect, 2000);
    };

    socket.onerror = () => {
      socket.close();
    };
  }, [url]);

  useEffect(() => {
    connect();
    const ping = setInterval(() => {
      if (ws.current?.readyState === WebSocket.OPEN) {
        ws.current.send(JSON.stringify({ type: "ping" }));
      }
    }, 20000);
    return () => {
      clearInterval(ping);
      ws.current?.close();
    };
  }, [connect]);

  const on = useCallback((topic: string, handler: Handler) => {
    if (!handlers.current.has(topic)) handlers.current.set(topic, []);
    handlers.current.get(topic)!.push(handler);
    return () => {
      const list = handlers.current.get(topic) ?? [];
      handlers.current.set(topic, list.filter((h) => h !== handler));
    };
  }, []);

  return { connected, on };
}
