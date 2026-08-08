import { Router } from "express";
import multer from "multer";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { requireAuth, type AuthedRequest } from "../middleware.js";
import { env } from "../config.js";

export const UPLOAD_DIR = env.uploadsDir;

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

export const mediaRouter = Router();
mediaRouter.use(requireAuth);

mediaRouter.post("/upload", upload.single("file"), async (req: AuthedRequest, res) => {
  if (!req.file) return res.status(400).json({ error: "file required" });

  const userDir = path.join(UPLOAD_DIR, req.auth!.userId);
  fs.mkdirSync(userDir, { recursive: true });
  const filename = `${randomUUID()}.bin`;
  const full = path.join(userDir, filename);
  fs.writeFileSync(full, req.file.buffer);

  const url = `/uploads/${req.auth!.userId}/${filename}`;
  res.json({ url, key: `${req.auth!.userId}/${filename}` });
});
