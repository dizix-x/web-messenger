import { Router } from "express";
import bcrypt from "bcryptjs";
import { customAlphabet } from "nanoid";
import { z } from "zod";
import { validatePasswordStrength, PASSWORD_MAX, PASSWORD_MIN } from "@messenger/shared";
import { prisma } from "../db.js";
import { env } from "../config.js";
import {
  requireAuth,
  signSession,
  type AuthedRequest,
} from "../middleware.js";
import { recordAuthFailure } from "../redis.js";
import { toAuthUser, clientIp } from "../utils.js";
import { broadcastToAdmins, forceLogoutSession } from "../ws.js";

const nano = customAlphabet("abcdefghijkmnopqrstuvwxyz23456789", 10);
/** Higher cost slows brute-force if hashes leak. */
const BCRYPT_ROUNDS = 13;

function passwordSchema() {
  return z
    .string()
    .min(PASSWORD_MIN)
    .max(PASSWORD_MAX)
    .superRefine((val, ctx) => {
      const err = validatePasswordStrength(val);
      if (err) ctx.addIssue({ code: z.ZodIssueCode.custom, message: err });
    });
}

export const authRouter = Router();

authRouter.post("/login", async (req: AuthedRequest, res) => {
  const schema = z.object({
    login: z.string().min(1),
    password: z.string().min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid body" });

  const ip = req.userIp ?? clientIp(req);
  const { login, password } = parsed.data;

  const user = await prisma.user.findUnique({ where: { login } });
  if (!user) {
    await blockAndAlert(ip, "Unknown account");
    return res.status(401).json({ error: "Invalid credentials" });
  }

  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) {
    await blockAndAlert(ip, "Invalid password");
    return res.status(401).json({ error: "Invalid credentials" });
  }

  if (user.status === "BLOCKED" || user.status === "TERMINATED") {
    return res.status(403).json({ error: "Account locked", status: user.status });
  }

  // Single-device: invalidate previous sessions
  const oldSessions = await prisma.userSession.findMany({ where: { userId: user.id } });
  for (const s of oldSessions) {
    forceLogoutSession(s.id, "Logged in from another device");
  }
  await prisma.userSession.deleteMany({ where: { userId: user.id } });

  const session = await prisma.userSession.create({
    data: {
      userId: user.id,
      sessionToken: "pending",
      ipAddress: ip,
    },
  });

  const token = signSession({
    userId: user.id,
    sessionId: session.id,
    isAdmin: user.isAdmin,
  });

  await prisma.userSession.update({
    where: { id: session.id },
    data: { sessionToken: token },
  });

  return res.json({
    token,
    user: toAuthUser(user),
    needsSetup: user.status === "PENDING",
    needsPasswordChange: user.mustChangePassword === true,
  });
});

authRouter.get("/me", requireAuth, async (req: AuthedRequest, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.auth!.userId } });
  if (!user) return res.status(404).json({ error: "Not found" });
  res.json({
    user: toAuthUser(user),
    needsSetup: user.status === "PENDING",
    needsPasswordChange: user.mustChangePassword === true,
  });
});

authRouter.post("/setup-profile", requireAuth, async (req: AuthedRequest, res) => {
  const schema = z.object({
    login: z.string().min(3).max(32).regex(/^[a-zA-Z0-9._-]+$/),
    password: passwordSchema(),
    handle: z.string().min(2).max(31).regex(/^[a-zA-Z0-9_]+$/),
    displayName: z.string().min(1).max(64),
    publicKey: z.string().min(32).max(2048),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    const msg =
      parsed.error.issues.map((i) => i.message).find(Boolean) ?? "Invalid body";
    return res.status(400).json({ error: msg });
  }

  const user = await prisma.user.findUnique({ where: { id: req.auth!.userId } });
  if (!user) return res.status(404).json({ error: "Not found" });
  if (user.status !== "PENDING") {
    return res.status(400).json({ error: "Profile already activated" });
  }

  const handle = parsed.data.handle.startsWith("@")
    ? parsed.data.handle.slice(1)
    : parsed.data.handle;

  const loginTaken = await prisma.user.findFirst({
    where: { login: parsed.data.login, NOT: { id: user.id } },
  });
  if (loginTaken) return res.status(409).json({ error: "Login taken" });

  const handleTaken = await prisma.user.findUnique({ where: { handle } });
  if (handleTaken) return res.status(409).json({ error: "Handle taken" });

  const passwordHash = await bcrypt.hash(parsed.data.password, BCRYPT_ROUNDS);
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: {
      login: parsed.data.login,
      passwordHash,
      handle,
      displayName: parsed.data.displayName,
      publicKey: parsed.data.publicKey,
      status: "ACTIVE",
      mustChangePassword: false,
    },
  });

  res.json({ user: toAuthUser(updated) });
});

authRouter.post("/change-password", requireAuth, async (req: AuthedRequest, res) => {
  const schema = z.object({
    password: passwordSchema(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    const msg =
      parsed.error.issues.map((i) => i.message).find(Boolean) ?? "Invalid body";
    return res.status(400).json({ error: msg });
  }

  const user = await prisma.user.findUnique({ where: { id: req.auth!.userId } });
  if (!user) return res.status(404).json({ error: "Not found" });
  if (user.status === "PENDING") {
    return res.status(400).json({ error: "Complete profile setup first" });
  }

  const passwordHash = await bcrypt.hash(parsed.data.password, BCRYPT_ROUNDS);
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash, mustChangePassword: false },
  });
  res.json({ user: toAuthUser(updated) });
});

authRouter.post("/logout", requireAuth, async (req: AuthedRequest, res) => {
  await prisma.userSession.deleteMany({ where: { id: req.auth!.sessionId } });
  res.json({ ok: true });
});

async function blockAndAlert(ip: string, reason: string) {
  // Avoid locking yourself out during local development
  if (ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1") {
    console.warn(`[security] would block loopback ${ip}: ${reason}`);
    return;
  }
  await recordAuthFailure(ip, reason);
  await prisma.blockedIp.upsert({
    where: { ipAddress: ip },
    create: { ipAddress: ip, reason },
    update: { reason, blockedAt: new Date() },
  });
  broadcastToAdmins({
    type: "SECURITY_ALERT",
    message: `[SECURITY] IP ${ip} blocked`,
    ip,
  });
}

export async function bootstrapAdmin() {
  const existing = await prisma.user.findFirst({ where: { isAdmin: true } });
  if (existing) return;
  const passwordHash = await bcrypt.hash(env.adminPassword, BCRYPT_ROUNDS);
  await prisma.user.create({
    data: {
      login: env.adminLogin,
      passwordHash,
      displayName: "Administrator",
      handle: "admin",
      status: "ACTIVE",
      isAdmin: true,
    },
  });
  console.log(`[seed] admin created: ${env.adminLogin}`);
}

export function generateTempCredentials() {
  // Long random invite password; user must replace with a strong one on first login.
  const raw = nano() + nano() + nano();
  return {
    tempLogin: `tmp_${nano()}`,
    tempPassword: `${raw.slice(0, 8)}A1!${raw.slice(8, 16)}`,
  };
}

export { BCRYPT_ROUNDS, nano };
