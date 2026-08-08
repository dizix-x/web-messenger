import type { User } from "@prisma/client";
import type { AuthUser, PublicUser, UserStatus } from "@messenger/shared";

export function toPublicUser(u: User): PublicUser {
  return {
    id: u.id,
    handle: u.handle,
    displayName: u.displayName,
    status: u.status as UserStatus,
    publicKey: u.publicKey,
    avatarUrl: u.avatarUrl,
    createdAt: u.createdAt.toISOString(),
  };
}

export function toAuthUser(u: User): AuthUser {
  return {
    ...toPublicUser(u),
    isAdmin: u.isAdmin,
    login: u.login,
    mustChangePassword: u.mustChangePassword,
  };
}

export function clientIp(req: { headers: Record<string, unknown>; socket?: { remoteAddress?: string } }): string {
  const xf = req.headers["x-forwarded-for"];
  if (typeof xf === "string" && xf.length) return xf.split(",")[0]!.trim();
  return req.socket?.remoteAddress?.replace("::ffff:", "") || "127.0.0.1";
}
