import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { env } from "./config.js";
import { prisma } from "./db.js";
import { isIpBlocked } from "./redis.js";
import { clientIp } from "./utils.js";
import type { SessionPayload } from "@messenger/shared";

export type AuthedRequest = Request & {
  auth?: SessionPayload;
  userIp?: string;
};

export async function ipGuard(req: AuthedRequest, res: Response, next: NextFunction) {
  const ip = clientIp(req);
  req.userIp = ip;
  if (await isIpBlocked(ip)) {
    return res.status(403).json({ error: "IP blocked", ip });
  }
  next();
}

export function signSession(payload: SessionPayload) {
  return jwt.sign(payload, env.jwtSecret, { expiresIn: "7d" });
}

export function verifyToken(token: string): SessionPayload {
  return jwt.verify(token, env.jwtSecret) as SessionPayload;
}

export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  try {
    const payload = verifyToken(header.slice(7));
    const session = await prisma.userSession.findUnique({
      where: { id: payload.sessionId },
    });
    if (!session || session.sessionToken !== header.slice(7)) {
      return res.status(401).json({ error: "Session invalidated" });
    }
    req.auth = payload;
    next();
  } catch {
    return res.status(401).json({ error: "Invalid token" });
  }
}

export async function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  await requireAuth(req, res, async () => {
    if (!req.auth?.isAdmin) return res.status(403).json({ error: "Admin only" });
    next();
  });
}
