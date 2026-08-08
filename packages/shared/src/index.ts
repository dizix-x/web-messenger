export type UserStatus = "PENDING" | "ACTIVE" | "BLOCKED" | "TERMINATED";

export type ChatType = "DIRECT" | "GROUP";

export interface PublicUser {
  id: string;
  handle: string | null;
  displayName: string | null;
  status: UserStatus;
  publicKey: string | null;
  avatarUrl: string | null;
  createdAt: string;
}

export interface AuthUser extends PublicUser {
  isAdmin: boolean;
  login: string;
  mustChangePassword?: boolean;
}

export interface SessionPayload {
  userId: string;
  sessionId: string;
  isAdmin: boolean;
}

export interface ChatSummary {
  id: string;
  type: ChatType;
  title: string | null;
  avatarUrl: string | null;
  createdById: string | null;
  members: PublicUser[];
  lastMessageAt: string | null;
}

export interface MessageDto {
  id: string;
  chatId: string;
  senderId: string;
  ciphertext: string;
  nonce: string;
  /**
   * DM: ECDH-wrapped AES key JSON (forRecipient + forSender) — server cannot decrypt.
   * Group: "GROUP" (static passphrase only on clients).
   */
  keyEnvelope?: string | null;
  /** DM: ECDH-wrapped media AES key JSON; Group: raw key:nonce with group passphrase holders. */
  mediaKey?: string | null;
  mediaUrl?: string | null;
  mediaMime?: string | null;
  createdAt: string;
}

export interface BlockedIpDto {
  ipAddress: string;
  blockedAt: string;
  reason: string | null;
}

export type WsClientEvent =
  | { type: "SUBSCRIBE"; chatId: string }
  | { type: "UNSUBSCRIBE"; chatId: string }
  | { type: "PING" };

export type WsServerEvent =
  | { type: "LOGOUT"; reason: string }
  | { type: "SECURITY_ALERT"; message: string; ip: string }
  | { type: "MESSAGE"; message: MessageDto }
  | { type: "CHAT_WIPED"; chatId: string }
  | { type: "PONG" };

export {
  PASSWORD_MAX,
  PASSWORD_MIN,
  validatePasswordStrength,
} from "./password.js";
