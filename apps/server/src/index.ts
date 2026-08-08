import express from "express";
import cors from "cors";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { env } from "./config.js";
import { initRedis } from "./redis.js";
import { ipGuard } from "./middleware.js";
import { authRouter, bootstrapAdmin } from "./routes/auth.js";
import { adminRouter } from "./routes/admin.js";
import { messengerRouter } from "./routes/messenger.js";
import { mediaRouter } from "./routes/media.js";
import { attachWebSocket } from "./ws.js";

function corsOrigin(): boolean | string | string[] {
  if (env.clientOrigin === "same" || env.clientOrigin === "*") {
    return true;
  }
  const list = env.clientOrigin.split(",").map((s) => s.trim()).filter(Boolean);
  if (list.length === 1) return list[0]!;
  return list;
}

async function main() {
  await initRedis();
  await bootstrapAdmin();

  fs.mkdirSync(env.uploadsDir, { recursive: true });

  const app = express();
  app.set("trust proxy", 1);
  app.use(
    cors({
      origin: corsOrigin(),
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "12mb" }));
  app.use(ipGuard);

  app.get("/health", (_req, res) => res.json({ ok: true, env: env.nodeEnv }));

  app.use("/uploads", express.static(env.uploadsDir));

  app.use("/api/auth", authRouter);
  app.use("/api/admin", adminRouter);
  app.use("/api/messenger", messengerRouter);
  app.use("/api/media", mediaRouter);

  const webDist = env.webDist;
  if (fs.existsSync(path.join(webDist, "index.html"))) {
    app.use(express.static(webDist, { index: false, maxAge: env.isProd ? "1h" : 0 }));
    app.get("*", (req, res, next) => {
      if (
        req.path.startsWith("/api") ||
        req.path.startsWith("/uploads") ||
        req.path.startsWith("/ws") ||
        req.path === "/health"
      ) {
        return next();
      }
      res.sendFile(path.join(webDist, "index.html"));
    });
    console.log(`[server] serving UI from ${webDist}`);
  } else {
    console.warn(`[server] UI dist not found at ${webDist} (API-only mode)`);
  }

  const server = http.createServer(app);
  attachWebSocket(server);

  server.listen(env.port, env.host, () => {
    console.log(`[server] http://${env.host}:${env.port}`);
    console.log(`[server] ws://${env.host}:${env.port}/ws`);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
