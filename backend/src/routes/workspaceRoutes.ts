import { Router } from "express";
import type { RequestHandler } from "express";
import {
  createWorkspace,
  getWorkspace,
  listWorkspaces,
  patchWorkspace,
  removeWorkspace,
} from "../controllers/workspaceController";
import {
  loadWorkspaceContext,
  requireWorkspaceRole,
  workspaceAccessOf,
} from "../middlewares/accessMiddleware";
import { requireAuth } from "../middlewares/authMiddleware";
import { createWorkspaceLimiter } from "../middlewares/rateLimitMiddleware";
import { validateBody } from "../middlewares/validateMiddleware";
import { assertCanDeleteWorkspace, assertCanUpdateWorkspace } from "../services/workspaceService";
import {
  createWorkspaceSchema,
  deleteWorkspaceSchema,
  updateWorkspaceSchema,
} from "../validators/workspaceValidator";

// Mounted at /api/workspaces, with the access routes. Permission checks run before the body is
// validated, so a caller without access gets 404 / 403 whatever they send.
export const workspaceRoutes = Router();

const canUpdate: RequestHandler = (req, _res, next) => {
  assertCanUpdateWorkspace(workspaceAccessOf(req));
  next();
};
const canDelete: RequestHandler = (req, _res, next) => {
  assertCanDeleteWorkspace(workspaceAccessOf(req));
  next();
};

workspaceRoutes.get("/", requireAuth, listWorkspaces);
workspaceRoutes.post(
  "/",
  requireAuth,
  createWorkspaceLimiter,
  validateBody(createWorkspaceSchema),
  createWorkspace,
);
workspaceRoutes.get("/:workspaceId", requireAuth, loadWorkspaceContext, getWorkspace);
workspaceRoutes.patch(
  "/:workspaceId",
  requireAuth,
  loadWorkspaceContext,
  requireWorkspaceRole("admin"),
  canUpdate,
  validateBody(updateWorkspaceSchema),
  patchWorkspace,
);
// The owner of a team workspace only (403 with a clear message for a personal workspace).
workspaceRoutes.delete(
  "/:workspaceId",
  requireAuth,
  loadWorkspaceContext,
  canDelete,
  validateBody(deleteWorkspaceSchema),
  removeWorkspace,
);
