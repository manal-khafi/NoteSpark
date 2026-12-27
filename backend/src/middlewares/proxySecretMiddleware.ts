import { createHash, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import { envConfig } from "../config/envConfig";

// The website (frontend/src/proxy.ts) adds this header to every API request it forwards.
export const PROXY_SECRET_HEADER = "x-notespark-proxy-secret";

// Hashed first, so the comparison takes the same time whatever the length.
const digest = (text: string) => createHash("sha256").update(text).digest();

// With PROXY_SECRET set, only requests that came through the website are answered. Called
// directly, the hosting address would let a caller forge X-Forwarded-For and so get around the
// limits per address (DEPLOYMENT.md (h)). Without PROXY_SECRET the check is off.
export const requireProxySecret: RequestHandler = (req, res, next) => {
  const expected = envConfig.proxySecret;
  if (!expected) return next();
  if (timingSafeEqual(digest(req.get(PROXY_SECRET_HEADER) ?? ""), digest(expected))) return next();
  res.status(403).json({ message: "Forbidden.", code: "PROXY_REQUIRED" });
};
