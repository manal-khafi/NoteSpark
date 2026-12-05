import { Router } from "express";
import { getWorkspaceDashboard } from "../controllers/dashboardController";
import { loadWorkspaceContext } from "../middlewares/accessMiddleware";
import { requireAuth } from "../middlewares/authMiddleware";
import { dashboardReadLimiter } from "../middlewares/rateLimitMiddleware";

// Mounted at /api/workspaces/:workspaceId. Any member (Personal workspaces too). Every section
// follows the caller's read rules; the admin sections are left out for everyone else
// (ACCESS_RULES.md, Dashboard; DASHBOARD.md).
export const dashboardRoutes = Router({ mergeParams: true });

dashboardRoutes.get("/dashboard", requireAuth, loadWorkspaceContext, dashboardReadLimiter, getWorkspaceDashboard);
