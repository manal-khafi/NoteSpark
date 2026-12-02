import { Router } from "express";
import {
  deleteMember,
  getMembers,
  leave,
  patchMember,
  postTransferOwnership,
} from "../controllers/memberController";
import { loadWorkspaceContext, requireWorkspaceRole } from "../middlewares/accessMiddleware";
import { requireAuth } from "../middlewares/authMiddleware";
import { transferOwnershipLimiter } from "../middlewares/rateLimitMiddleware";
import { validateBody } from "../middlewares/validateMiddleware";
import { changeMemberRoleSchema, transferOwnershipSchema } from "../validators/memberValidator";

// Mounted at /api/workspaces/:workspaceId. Every route loads the caller's membership first
// (404 for an unknown workspace or a non-member), and checks the role before the body.
export const memberRoutes = Router({ mergeParams: true });
const member = [requireAuth, loadWorkspaceContext];
const admin = [...member, requireWorkspaceRole("admin")];

memberRoutes.get("/members", ...member, getMembers);
memberRoutes.patch("/members/:userId", ...admin, validateBody(changeMemberRoleSchema), patchMember);
memberRoutes.delete("/members/:userId", ...admin, deleteMember);
memberRoutes.post("/leave", ...member, leave);
memberRoutes.post(
  "/transfer-ownership",
  ...member,
  transferOwnershipLimiter,
  validateBody(transferOwnershipSchema),
  postTransferOwnership,
);
