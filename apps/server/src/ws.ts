import type { Server as HttpServer } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import type { WsServerEvent } from "@messenger/shared";
import { verifyToken } from "./middleware.js";
import { prisma } from "./db.js";

type Client = {
  ws: WebSocket;
  userId: string;
  sessionId: string;
  isAdmin: boolean;
  chats: Set<string>;
};

const clients = new Set<Client>();

export function broadcastToUser(userId: string, event: WsServerEvent) {
  for (const c of clients) {
    if (c.userId === userId && c.ws.readyState === WebSocket.OPEN) {
      c.ws.send(JSON.stringify(event));
    }
  }
}

export function broadcastToAdmins(event: WsServerEvent) {
  for (const c of clients) {
    if (c.isAdmin && c.ws.readyState === WebSocket.OPEN) {
      c.ws.send(JSON.stringify(event));
    }
  }
}

export function broadcastToChat(chatId: string, event: WsServerEvent, exceptUserId?: string) {
  for (const c of clients) {
    if (c.chats.has(chatId) && c.userId !== exceptUserId && c.ws.readyState === WebSocket.OPEN) {
      c.ws.send(JSON.stringify(event));
    }
  }
}

/** Notify every online member (even if not subscribed to the room) and drop local subscription. */
export function broadcastChatWiped(chatId: string, memberIds: string[]) {
  const event: WsServerEvent = { type: "CHAT_WIPED", chatId };
  const idSet = new Set(memberIds);
  for (const c of clients) {
    if (!idSet.has(c.userId) || c.ws.readyState !== WebSocket.OPEN) continue;
    c.ws.send(JSON.stringify(event));
    c.chats.delete(chatId);
  }
}

export function forceLogoutSession(sessionId: string, reason: string) {
  for (const c of clients) {
    if (c.sessionId === sessionId && c.ws.readyState === WebSocket.OPEN) {
      c.ws.send(JSON.stringify({ type: "LOGOUT", reason } satisfies WsServerEvent));
      c.ws.close();
    }
  }
}

export function attachWebSocket(server: HttpServer) {
  const wss = new WebSocketServer({ server, path: "/ws" });

  wss.on("connection", async (ws, req) => {
    try {
      const url = new URL(req.url ?? "", "http://localhost");
      const token = url.searchParams.get("token");
      if (!token) {
        ws.close(4401, "Unauthorized");
        return;
      }
      const payload = verifyToken(token);
      const session = await prisma.userSession.findUnique({ where: { id: payload.sessionId } });
      if (!session || session.sessionToken !== token) {
        ws.close(4401, "Session invalidated");
        return;
      }

      const client: Client = {
        ws,
        userId: payload.userId,
        sessionId: payload.sessionId,
        isAdmin: payload.isAdmin,
        chats: new Set(),
      };
      clients.add(client);

      ws.on("message", async (raw) => {
        try {
          const msg = JSON.parse(String(raw)) as { type: string; chatId?: string };
          if (msg.type === "PING") {
            ws.send(JSON.stringify({ type: "PONG" } satisfies WsServerEvent));
            return;
          }
          if (msg.type === "SUBSCRIBE" && msg.chatId) {
            const member = await prisma.chatMember.findFirst({
              where: { chatId: msg.chatId, userId: client.userId },
            });
            if (member) client.chats.add(msg.chatId);
          }
          if (msg.type === "UNSUBSCRIBE" && msg.chatId) {
            client.chats.delete(msg.chatId);
          }
        } catch {
          /* ignore bad frames */
        }
      });

      ws.on("close", () => clients.delete(client));
    } catch {
      ws.close(4401, "Unauthorized");
    }
  });

  return wss;
}
