import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import fs from "node:fs";
import path from "node:path";
import { PASSWORD_MAX, PASSWORD_MIN, validatePasswordStrength } from "@messenger/shared";
import { prisma } from "../db.js";
import { requireAdmin, type AuthedRequest } from "../middleware.js";
import { toPublicUser, toAuthUser } from "../utils.js";
import { BCRYPT_ROUNDS, generateTempCredentials } from "./auth.js";
import { unblockIp, listBlockedIpsFromRedis } from "../redis.js";
import { forceLogoutSession } from "../ws.js";
import { UPLOAD_DIR } from "./media.js";
import { invalidateChatCache } from "../chatCache.js";

export const adminRouter = Router();
adminRouter.use(requireAdmin);

/** Wipe user from every chat/group, delete media files, then hard-delete the account. */
async function purgeUserEverywhere(userId: string) {
  const memberships = await prisma.chatMember.findMany({
    where: { userId },
    include: { chat: { select: { id: true, type: true } } },
  });

  const directChatIds = memberships
    .filter((m) => m.chat.type === "DIRECT")
    .map((m) => m.chat.id);
  const groupChatIds = memberships
    .filter((m) => m.chat.type === "GROUP")
    .map((m) => m.chat.id);

  // Collect media paths before deleting messages/chats
  const mediaRows = await prisma.message.findMany({
    where: {
      OR: [
        { senderId: userId },
        ...(directChatIds.length ? [{ chatId: { in: directChatIds } }] : []),
      ],
    },
    select: { mediaUrl: true },
  });

  await prisma.$transaction(async (tx) => {
    // Entire DM threads disappear with the user
    if (directChatIds.length) {
      await tx.message.deleteMany({ where: { chatId: { in: directChatIds } } });
      await tx.chatMember.deleteMany({ where: { chatId: { in: directChatIds } } });
      await tx.chat.deleteMany({ where: { id: { in: directChatIds } } });
    }

    // In groups: remove this user's messages and membership
    await tx.message.deleteMany({ where: { senderId: userId } });
    if (groupChatIds.length) {
      await tx.chatMember.deleteMany({
        where: { userId, chatId: { in: groupChatIds } },
      });
    } else {
      await tx.chatMember.deleteMany({ where: { userId } });
    }

    await tx.chat.updateMany({
      where: { createdById: userId },
      data: { createdById: null },
    });

    await tx.userSession.deleteMany({ where: { userId } });
    await tx.user.delete({ where: { id: userId } });
  });

  for (const id of [...directChatIds, ...groupChatIds]) {
    await invalidateChatCache(id);
  }

  // Best-effort filesystem cleanup (uploads/<userId>/…)
  const userUploadDir = path.join(UPLOAD_DIR, userId);
  if (fs.existsSync(userUploadDir)) {
    fs.rmSync(userUploadDir, { recursive: true, force: true });
  }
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
}

adminRouter.post("/provision", async (_req, res) => {
  const { tempLogin, tempPassword } = generateTempCredentials();
  const passwordHash = await bcrypt.hash(tempPassword, BCRYPT_ROUNDS);
  const user = await prisma.user.create({
    data: {
      login: tempLogin,
      passwordHash,
      status: "PENDING",
    },
  });
  res.json({
    user: toPublicUser(user),
    credentials: { login: tempLogin, password: tempPassword },
  });
});

adminRouter.get("/users", async (_req, res) => {
  const users = await prisma.user.findMany({
    orderBy: { createdAt: "desc" },
    where: { isAdmin: false },
  });
  res.json({
    users: users.map((u) => ({
      ...toPublicUser(u),
      login: u.login,
      mustChangePassword: u.mustChangePassword,
    })),
  });
});

adminRouter.patch("/users/:id/status", async (req: AuthedRequest, res) => {
  const schema = z.object({
    status: z.enum(["ACTIVE", "BLOCKED", "TERMINATED", "PENDING"]),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid status" });

  const user = await prisma.user.findUnique({ where: { id: req.params.id } });
  if (!user || user.isAdmin) return res.status(404).json({ error: "User not found" });

  if (parsed.data.status === "BLOCKED" || parsed.data.status === "TERMINATED") {
    const sessions = await prisma.userSession.findMany({ where: { userId: user.id } });
    for (const s of sessions) forceLogoutSession(s.id, "Account blocked by admin");
    await prisma.userSession.deleteMany({ where: { userId: user.id } });
  }

  if (parsed.data.status === "TERMINATED") {
    await purgeUserEverywhere(user.id);
    return res.json({ deleted: true, userId: user.id });
  }

  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { status: parsed.data.status },
  });
  res.json({ user: toPublicUser(updated) });
});

/** Issue temporary password; user must set a new one after login. */
adminRouter.post("/users/:id/reset-password", async (req: AuthedRequest, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.params.id } });
  if (!user || user.isAdmin) return res.status(404).json({ error: "User not found" });
  if (user.status === "TERMINATED") {
    return res.status(400).json({ error: "Account terminated" });
  }

  const { tempPassword } = generateTempCredentials();
  const passwordHash = await bcrypt.hash(tempPassword, BCRYPT_ROUNDS);

  const sessions = await prisma.userSession.findMany({ where: { userId: user.id } });
  for (const s of sessions) forceLogoutSession(s.id, "Password reset by admin");
  await prisma.userSession.deleteMany({ where: { userId: user.id } });

  const updated = await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordHash,
      mustChangePassword: true,
      // keep ACTIVE users active so they only change password, not full setup
      status: user.status === "PENDING" ? "PENDING" : "ACTIVE",
    },
  });

  res.json({
    user: toPublicUser(updated),
    credentials: { login: updated.login, password: tempPassword },
  });
});

adminRouter.get("/blocked-ips", async (_req, res) => {
  const rows = await prisma.blockedIp.findMany({ orderBy: { blockedAt: "desc" } });
  // Ensure Redis set is reflected
  const redisIps = await listBlockedIpsFromRedis();
  for (const ip of redisIps) {
    if (!rows.find((r) => r.ipAddress === ip)) {
      rows.unshift({
        ipAddress: ip,
        blockedAt: new Date(),
        reason: "Redis blacklist",
      });
    }
  }
  res.json({
    ips: rows.map((r) => ({
      ipAddress: r.ipAddress,
      blockedAt: r.blockedAt.toISOString(),
      reason: r.reason,
    })),
  });
});

adminRouter.post("/blocked-ips/:ip/unblock", async (req, res) => {
  const ip = decodeURIComponent(req.params.ip);
  await unblockIp(ip);
  await prisma.blockedIp.deleteMany({ where: { ipAddress: ip } });
  res.json({ ok: true, ip });
});

/** Change the signed-in admin's own login and/or password. */
adminRouter.patch("/account", async (req: AuthedRequest, res) => {
  const schema = z
    .object({
      currentPassword: z.string().min(1),
      login: z
        .string()
        .min(3)
        .max(32)
        .regex(/^[a-zA-Z0-9._-]+$/)
        .optional(),
      password: z.string().min(PASSWORD_MIN).max(PASSWORD_MAX).optional(),
    })
    .superRefine((val, ctx) => {
      if (!val.login && !val.password) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Укажите новый логин и/или пароль",
        });
      }
      if (val.password) {
        const err = validatePasswordStrength(val.password);
        if (err) ctx.addIssue({ code: z.ZodIssueCode.custom, message: err });
      }
    });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    const msg =
      parsed.error.issues.map((i) => i.message).find(Boolean) ?? "Invalid body";
    return res.status(400).json({ error: msg });
  }

  const me = await prisma.user.findUnique({ where: { id: req.auth!.userId } });
  if (!me || !me.isAdmin) return res.status(403).json({ error: "Admin only" });

  const ok = await bcrypt.compare(parsed.data.currentPassword, me.passwordHash);
  if (!ok) return res.status(401).json({ error: "Неверный текущий пароль" });

  if (parsed.data.login && parsed.data.login !== me.login) {
    const taken = await prisma.user.findFirst({
      where: { login: parsed.data.login, NOT: { id: me.id } },
    });
    if (taken) return res.status(409).json({ error: "Логин уже занят" });
  }

  const data: { login?: string; passwordHash?: string } = {};
  if (parsed.data.login && parsed.data.login !== me.login) data.login = parsed.data.login;
  if (parsed.data.password) {
    data.passwordHash = await bcrypt.hash(parsed.data.password, BCRYPT_ROUNDS);
  }
  if (!data.login && !data.passwordHash) {
    return res.status(400).json({ error: "Нечего менять" });
  }

  const updated = await prisma.user.update({
    where: { id: me.id },
    data,
  });

  res.json({ user: toAuthUser(updated) });
});
