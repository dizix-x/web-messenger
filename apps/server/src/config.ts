import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
dotenv.config({ path: path.join(root, ".env") });
dotenv.config();

function required(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (!v) throw new Error(`Missing env ${name}`);
  return v;
}

const isProd = process.env.NODE_ENV === "production";

export const env = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  isProd,
  port: Number(process.env.PORT ?? 4000),
  host: process.env.HOST ?? "0.0.0.0",
  databaseUrl: required("DATABASE_URL"),
  redisUrl: process.env.REDIS_URL ?? "redis://localhost:6379",
  jwtSecret: required("JWT_SECRET", isProd ? undefined : "dev-secret-change-me"),
  adminLogin: process.env.ADMIN_BOOTSTRAP_LOGIN ?? "admin",
  adminPassword: process.env.ADMIN_BOOTSTRAP_PASSWORD ?? "admin-change-me",
  /** Comma-separated allowed origins; use * for same-origin static serve */
  clientOrigin: process.env.CLIENT_ORIGIN ?? (isProd ? "same" : "http://localhost:5173"),
  webDist: process.env.WEB_DIST ?? path.resolve(root, "apps/web/dist"),
  uploadsDir:
    process.env.UPLOADS_DIR ??
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../uploads"),
};
