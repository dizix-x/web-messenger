import { useCallback, useEffect, useRef, useState } from "react";
import type { WsServerEvent } from "@messenger/shared";
import { getToken } from "./api";

export function useMessengerSocket(handlers: {
  onLogout?: (reason: string) => void;
  onSecurityAlert?: (message: string, ip: string) => void;
  onMessage?: (event: Extract<WsServerEvent, { type: "MESSAGE" }>) => void;
  onChatWiped?: (chatId: string) => void;
}) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const [connected, setConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    const token = getToken();
    if (!token) return;

    const proto = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${proto}://${location.host}/ws?token=${encodeURIComponent(token)}`);
    wsRef.current = ws;

    ws.onopen = () => setConnected(true);
    ws.onclose = () => setConnected(false);
    ws.onmessage = (ev) => {
      try {
        const data = JSON.parse(String(ev.data)) as WsServerEvent;
        if (data.type === "LOGOUT") handlersRef.current.onLogout?.(data.reason);
        if (data.type === "SECURITY_ALERT")
          handlersRef.current.onSecurityAlert?.(data.message, data.ip);
        if (data.type === "MESSAGE") handlersRef.current.onMessage?.(data);
        if (data.type === "CHAT_WIPED") handlersRef.current.onChatWiped?.(data.chatId);
      } catch {
        /* ignore */
      }
    };

    const ping = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "PING" }));
    }, 25000);

    return () => {
      clearInterval(ping);
      ws.close();
    };
  }, []);

  const subscribe = useCallback((chatId: string) => {
    wsRef.current?.send(JSON.stringify({ type: "SUBSCRIBE", chatId }));
  }, []);

  const unsubscribe = useCallback((chatId: string) => {
    wsRef.current?.send(JSON.stringify({ type: "UNSUBSCRIBE", chatId }));
  }, []);

  return { connected, subscribe, unsubscribe };
}
