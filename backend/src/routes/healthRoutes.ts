import { Router } from "express";
import { envConfig } from "../config/envConfig";
import { prisma } from "../lib/prismaClient";
import { healthAiLimiter } from "../middlewares/rateLimitMiddleware";
import { diagnoseAiService } from "../services/aiService";

// Mounted at /api/health. No login, no rate limit, and nothing about versions or settings.
export const healthRoutes = Router();

export const READY_TIMEOUT_MS = 2_000;

healthRoutes.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

// Liveness: the process answers. Cheap, never touches the database.
healthRoutes.get("/", (_req, res) => {
  res.json({ status: "ok" });
});

// Readiness: the database answers a trivial query within READY_TIMEOUT_MS. 503 otherwise,
// without any detail.
healthRoutes.get("/ready", async (_req, res) => {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), READY_TIMEOUT_MS);
      }),
    ]);
    res.json({ status: "ok" });
  } catch {
    res.status(503).json({ status: "unavailable" });
  } finally {
    clearTimeout(timer);
  }
});

// Only with ENABLE_IP_DEBUG=true, briefly after a deployment: the caller's own address as the
// API sees it (req.ip, which depends on TRUST_PROXY) and how many addresses X-Forwarded-For
// holds, to choose TRUST_PROXY from two different networks. A 404 otherwise. See DEPLOYMENT.md.
healthRoutes.get("/client-ip", (req, res, next) => {
  if (!envConfig.ipDebug) return next();
  const header = req.get("x-forwarded-for") ?? "";
  const forwardedForEntries = header ? header.split(",").filter((part) => part.trim()).length : 0;
  res.json({ ip: req.ip ?? null, forwardedForEntries });
});

// The AI service, for troubleshooting (not part of /ready: the app works without it, with its
// basic fallback). Only yes/no answers and the mode: never the URL, host, token or model.
healthRoutes.get("/ai", healthAiLimiter, async (_req, res) => {
  res.json(await diagnoseAiService());
});
