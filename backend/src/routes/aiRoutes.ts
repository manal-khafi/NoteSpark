import { Router } from "express";
import { getStatus } from "../controllers/aiController";
import { requireAuth } from "../middlewares/authMiddleware";
import { aiStatusLimiter } from "../middlewares/rateLimitMiddleware";

// Mounted at /api/ai. GET /status: { mode: "local" | "external" } only (see backend/AI.md).
export const aiRoutes = Router();
aiRoutes.get("/status", requireAuth, aiStatusLimiter, getStatus);
