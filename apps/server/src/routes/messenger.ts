import { Router } from "express";
import { z } from "zod";
import fs from "node:fs";
import path from "node:path";
import { prisma } from "../db.js";
import { requireAuth, type AuthedRequest } from "../middleware.js";
import { toAuthUser, toPublicUser } from "../utils.js";
import { broadcastChatWiped, broadcastToChat } from "../ws.js";
import type { ChatSummary, MessageDto } from "@messenger/shared";
import {
  MESSAGE_PAGE_SIZE,
  appendCachedMessage,
  getCachedMessages,
  invalidateChatCache,
  setCachedMessages,
  toDto,
} from "../chatCache.js";
import { UPLOAD_DIR } from "./media.js";

export const messengerRouter = Router();
messengerRouter.use(requireAuth);

function mapChat(
  chat: {
    id: string;
    type: string;
    title: string | null;
    avatarUrl: string | null;
    createdById: string | null;
    lastMessageAt: Date | null;
    members: { userId: string; user: Parameters<typeof toPublicUser>[0] }[];
  },
  viewerId: string,
): ChatSummary {
  const peerTitle = chat.members
    .filter((x) => x.userId !== viewerId)
    .map((x) => x.user.displayName || x.user.handle || "User")
    .join(", ");

  const peerAvatar =
    chat.type === "DIRECT"
      ? chat.members.find((x) => x.userId !== viewerId)?.user.avatarUrl ?? null
      : chat.avatarUrl;

  return {
    id: chat.id,
    type: chat.type as ChatSummary["type"],
    title: chat.title ?? peerTitle,
    avatarUrl: peerAvatar,
    createdById: chat.createdById,
    members: chat.members.map((x) => toPublicUser(x.user)),
    lastMessageAt: chat.lastMessageAt?.toISOString() ?? null,
  };
}

const chatInclude = {
  members: { include: { user: true } },
} as const;

messengerRouter.get("/search", async (req: AuthedRequest, res) => {
  const q = String(req.query.q ?? "").replace(/^@/, "").trim();
  if (q.length < 1) return res.json({ users: [] });
  const users = await prisma.user.findMany({
    where: {
      handle: { contains: q },
      status: "ACTIVE",
      NOT: { id: req.auth!.userId },
    },
    take: 20,
  });
  const filtered = users.filter((u) => (u.handle ?? "").toLowerCase().includes(q.toLowerCase()));
  res.json({ users: filtered.map(toPublicUser) });
});

messengerRouter.patch("/profile", async (req: AuthedRequest, res) => {
  const schema = z.object({
    displayName: z.string().min(1).max(64).optional(),
    avatarUrl: z.string().min(1).max(2_000_000).nullable().optional(),
    publicKey: z.string().min(32).max(2048).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid body" });
  if (
    parsed.data.displayName === undefined &&
    parsed.data.avatarUrl === undefined &&
    parsed.data.publicKey === undefined
  ) {
    return res.status(400).json({ error: "Nothing to update" });
  }

  const user = await prisma.user.update({
    where: { id: req.auth!.userId },
    data: {
      ...(parsed.data.displayName !== undefined ? { displayName: parsed.data.displayName } : {}),
      ...(parsed.data.avatarUrl !== undefined ? { avatarUrl: parsed.data.avatarUrl } : {}),
      ...(parsed.data.publicKey !== undefined ? { publicKey: parsed.data.publicKey } : {}),
    },
  });
  res.json({ user: toAuthUser(user) });
});

messengerRouter.patch("/profile/avatar", async (req: AuthedRequest, res) => {
  const schema = z.object({ avatarUrl: z.string().min(1).max(2_000_000).nullable() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid body" });
  const user = await prisma.user.update({
    where: { id: req.auth!.userId },
    data: { avatarUrl: parsed.data.avatarUrl },
  });
  res.json({ user: toAuthUser(user) });
});

messengerRouter.get("/chats", async (req: AuthedRequest, res) => {
  const memberships = await prisma.chatMember.findMany({
    where: { userId: req.auth!.userId },
    include: { chat: { include: chatInclude } },
    orderBy: { chat: { lastMessageAt: "desc" } },
  });

  res.json({
    chats: memberships.map((m) => mapChat(m.chat, req.auth!.userId)),
  });
});

messengerRouter.post("/chats/direct", async (req: AuthedRequest, res) => {
  const schema = z.object({ userId: z.string().uuid() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid body" });

  const peer = await prisma.user.findFirst({
    where: { id: parsed.data.userId, status: "ACTIVE" },
  });
  if (!peer) return res.status(404).json({ error: "User not found" });

  const existing = await prisma.chat.findFirst({
    where: {
      type: "DIRECT",
      AND: [
        { members: { some: { userId: req.auth!.userId } } },
        { members: { some: { userId: peer.id } } },
      ],
    },
    include: chatInclude,
  });
  if (existing) {
    return res.json({ chat: mapChat(existing, req.auth!.userId) });
  }

  const chat = await prisma.chat.create({
    data: {
      type: "DIRECT",
      createdById: req.auth!.userId,
      members: {
        create: [{ userId: req.auth!.userId }, { userId: peer.id }],
      },
    },
    include: chatInclude,
  });

  res.status(201).json({ chat: mapChat(chat, req.auth!.userId) });
});

/** Create empty group (members added later). */
messengerRouter.post("/chats/group", async (req: AuthedRequest, res) => {
  const schema = z.object({
    title: z.string().min(1).max(64),
    avatarUrl: z.string().max(2_000_000).optional().nullable(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid body" });

  const chat = await prisma.chat.create({
    data: {
      type: "GROUP",
      title: parsed.data.title,
      avatarUrl: parsed.data.avatarUrl ?? null,
      createdById: req.auth!.userId,
      members: { create: [{ userId: req.auth!.userId }] },
    },
    include: chatInclude,
  });

  res.status(201).json({ chat: mapChat(chat, req.auth!.userId) });
});

messengerRouter.patch("/chats/:id", async (req: AuthedRequest, res) => {
  const schema = z.object({
    title: z.string().min(1).max(64).optional(),
    avatarUrl: z.string().max(2_000_000).nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid body" });

  const chat = await prisma.chat.findUnique({ where: { id: req.params.id } });
  if (!chat || chat.type !== "GROUP") return res.status(404).json({ error: "Not found" });
  if (chat.createdById !== req.auth!.userId) {
    return res.status(403).json({ error: "Only creator can edit group" });
  }

  const updated = await prisma.chat.update({
    where: { id: chat.id },
    data: {
      ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
      ...(parsed.data.avatarUrl !== undefined ? { avatarUrl: parsed.data.avatarUrl } : {}),
    },
    include: chatInclude,
  });
  res.json({ chat: mapChat(updated, req.auth!.userId) });
});

messengerRouter.post("/chats/:id/members", async (req: AuthedRequest, res) => {
  const schema = z.object({
    handle: z.string().min(1).optional(),
    userId: z.string().uuid().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || (!parsed.data.handle && !parsed.data.userId)) {
    return res.status(400).json({ error: "handle or userId required" });
  }

  const chat = await prisma.chat.findUnique({ where: { id: req.params.id } });
  if (!chat || chat.type !== "GROUP") return res.status(404).json({ error: "Not found" });

  const me = await prisma.chatMember.findFirst({
    where: { chatId: chat.id, userId: req.auth!.userId },
  });
  if (!me) return res.status(403).json({ error: "Forbidden" });
  if (chat.createdById !== req.auth!.userId) {
    return res.status(403).json({ error: "Only creator can add members" });
  }

  const handle = parsed.data.handle?.replace(/^@/, "");
  const target = parsed.data.userId
    ? await prisma.user.findFirst({ where: { id: parsed.data.userId, status: "ACTIVE" } })
    : await prisma.user.findFirst({
        where: { handle, status: "ACTIVE" },
      });
  if (!target) return res.status(404).json({ error: "User not found" });
  if (target.id === req.auth!.userId) {
    return res.status(400).json({ error: "Already a member" });
  }

  await prisma.chatMember.upsert({
    where: { chatId_userId: { chatId: chat.id, userId: target.id } },
    create: { chatId: chat.id, userId: target.id },
    update: {},
  });

  const updated = await prisma.chat.findUniqueOrThrow({
    where: { id: chat.id },
    include: chatInclude,
  });
  res.json({ chat: mapChat(updated, req.auth!.userId), added: toPublicUser(target) });
});

messengerRouter.get("/chats/:id/messages", async (req: AuthedRequest, res) => {
  const member = await prisma.chatMember.findFirst({
    where: { chatId: req.params.id, userId: req.auth!.userId },
  });
  if (!member) return res.status(403).json({ error: "Forbidden" });

  const cached = await getCachedMessages(req.params.id);
  if (cached) {
    return res.json({ messages: cached, cached: true });
  }

  const rows = await prisma.message.findMany({
    where: { chatId: req.params.id },
    orderBy: { createdAt: "desc" },
    take: MESSAGE_PAGE_SIZE,
  });
  const messages = rows.reverse().map(toDto);
  await setCachedMessages(req.params.id, messages);
  res.json({ messages, cached: false });
});

messengerRouter.post("/chats/:id/messages", async (req: AuthedRequest, res) => {
  const schema = z.object({
    ciphertext: z.string().min(1),
    nonce: z.string().min(1),
    keyEnvelope: z.string().optional(),
    mediaKey: z.string().optional(),
    mediaUrl: z.string().optional(),
    mediaMime: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid body" });

  const member = await prisma.chatMember.findFirst({
    where: { chatId: req.params.id, userId: req.auth!.userId },
  });
  if (!member) return res.status(403).json({ error: "Forbidden" });

  const message = await prisma.message.create({
    data: {
      chatId: req.params.id,
      senderId: req.auth!.userId,
      ...parsed.data,
    },
  });
  await prisma.chat.update({
    where: { id: req.params.id },
    data: { lastMessageAt: message.createdAt },
  });

  const dto = toDto(message);
  await appendCachedMessage(req.params.id, dto);

  broadcastToChat(req.params.id, { type: "MESSAGE", message: dto }, req.auth!.userId);
  res.status(201).json({ message: dto });
});

/** Full wipe: messages, media files, memberships, chat row, and message cache. */
messengerRouter.delete("/chats/:id", async (req: AuthedRequest, res) => {
  const chatId = req.params.id;
  const chat = await prisma.chat.findUnique({
    where: { id: chatId },
    include: { members: true },
  });
  if (!chat) return res.status(404).json({ error: "Not found" });

  const isMember = chat.members.some((m) => m.userId === req.auth!.userId);
  if (!isMember) return res.status(403).json({ error: "Forbidden" });

  if (chat.type === "GROUP" && chat.createdById !== req.auth!.userId) {
    return res.status(403).json({ error: "Only creator can wipe group" });
  }

  const memberIds = chat.members.map((m) => m.userId);
  const mediaRows = await prisma.message.findMany({
    where: { chatId },
    select: { mediaUrl: true },
  });

  await prisma.$transaction(async (tx) => {
    await tx.message.deleteMany({ where: { chatId } });
    await tx.chatMember.deleteMany({ where: { chatId } });
    await tx.chat.delete({ where: { id: chatId } });
  });

  await invalidateChatCache(chatId);

  for (const row of mediaRows) {
    if (!row.mediaUrl?.startsWith("/uploads/")) continue;
    const rel = row.mediaUrl.replace(/^\/uploads\//, "");
    const full = path.join(UPLOAD_DIR, rel);
    if (full.startsWith(UPLOAD_DIR) && fs.existsSync(full)) {
      try {
        fs.unlinkSync(full);
      } catch {
        /* ignore */
      }
    }
  }

  broadcastChatWiped(chatId, memberIds);
  res.json({ ok: true, wiped: true, chatId });
});
