import { Router } from "express";
import { getWorkspaceAudit } from "../controllers/auditController";
import { loadWorkspaceContext, requireWorkspaceRole } from "../middlewares/accessMiddleware";
import { requireAuth } from "../middlewares/authMiddleware";
import { auditReadLimiter } from "../middlewares/rateLimitMiddleware";

// Mounted at /api/workspaces/:workspaceId. Read only: the log has no update or delete routes.
export const auditRoutes = Router({ mergeParams: true });

auditRoutes.get(
  "/audit-logs",
  requireAuth,
  loadWorkspaceContext,
  requireWorkspaceRole("admin"),
  auditReadLimiter,
  getWorkspaceAudit,
);
