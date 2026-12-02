import { Router } from "express";
import { getWorkspaceAccess } from "../controllers/accessController";
import { loadWorkspaceContext } from "../middlewares/accessMiddleware";
import { requireAuth } from "../middlewares/authMiddleware";

// Mounted at /api/workspaces, after workspaceRoutes (create, list, view, edit, delete).
// Workspace routes of later features can be added here (or in a router created with
// { mergeParams: true }).
export const accessRoutes = Router();

accessRoutes.get("/:workspaceId/access", requireAuth, loadWorkspaceContext, getWorkspaceAccess);
