import type { MessageDto } from "@messenger/shared";
import { getRedis } from "./redis.js";

const CACHE_TTL_SEC = 30 * 60; // 30 minutes
export const MESSAGE_PAGE_SIZE = 200;

const keyMsgs = (chatId: string) => `chat:msgs:${chatId}`;
const keyMeta = (chatId: string) => `chat:meta:${chatId}`;

function toDto(m: {
  id: string;
  chatId: string;
  senderId: string;
  ciphertext: string;
  nonce: string;
  keyEnvelope: string | null;
  mediaKey: string | null;
  mediaUrl: string | null;
  mediaMime: string | null;
  createdAt: Date | string;
}): MessageDto {
  return {
    id: m.id,
    chatId: m.chatId,
    senderId: m.senderId,
    ciphertext: m.ciphertext,
    nonce: m.nonce,
    keyEnvelope: m.keyEnvelope,
    mediaKey: m.mediaKey,
    mediaUrl: m.mediaUrl,
    mediaMime: m.mediaMime,
    createdAt: typeof m.createdAt === "string" ? m.createdAt : m.createdAt.toISOString(),
  };
}

/** Read recent messages from Redis/memory cache (both DM and GROUP). */
export async function getCachedMessages(chatId: string): Promise<MessageDto[] | null> {
  const raw = await getRedis().get(keyMsgs(chatId));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as MessageDto[];
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function setCachedMessages(chatId: string, messages: MessageDto[]) {
  const trimmed = messages.slice(-MESSAGE_PAGE_SIZE);
  const r = getRedis();
  await r.set(keyMsgs(chatId), JSON.stringify(trimmed), "EX", CACHE_TTL_SEC);
  await r.set(keyMeta(chatId), String(Date.now()), "EX", CACHE_TTL_SEC);
}

export async function appendCachedMessage(chatId: string, message: MessageDto) {
  const existing = (await getCachedMessages(chatId)) ?? [];
  if (existing.some((m) => m.id === message.id)) return;
  existing.push(message);
  await setCachedMessages(chatId, existing);
}

export async function invalidateChatCache(chatId: string) {
  await getRedis().del(keyMsgs(chatId), keyMeta(chatId));
}

export { toDto };
