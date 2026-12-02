import { Router } from "express";
import {
  deleteInvitation,
  getInvitations,
  getPreview,
  postAccept,
  postDecline,
  postInvitations,
  postResend,
} from "../controllers/invitationController";
import { loadWorkspaceContext, requireWorkspaceRole } from "../middlewares/accessMiddleware";
import { requireAuth } from "../middlewares/authMiddleware";
import {
  invitationEmailLimiter,
  invitationPreviewLimiter,
  invitationResponseLimiter,
  resendInvitationLimiter,
} from "../middlewares/rateLimitMiddleware";
import { validateBody } from "../middlewares/validateMiddleware";
import { createInvitationSchema, invitationTokenSchema } from "../validators/invitationValidator";

// Mounted at /api/workspaces/:workspaceId: workspace admins of a team workspace (the service
// refuses Personal spaces). The role is checked before the body.
export const workspaceInvitationRoutes = Router({ mergeParams: true });
const admin = [requireAuth, loadWorkspaceContext, requireWorkspaceRole("admin")];

workspaceInvitationRoutes.get("/invitations", ...admin, getInvitations);
workspaceInvitationRoutes.post(
  "/invitations",
  ...admin,
  validateBody(createInvitationSchema),
  invitationEmailLimiter,
  postInvitations,
);
workspaceInvitationRoutes.post("/invitations/:invitationId/resend", ...admin, resendInvitationLimiter, postResend);
workspaceInvitationRoutes.delete("/invitations/:invitationId", ...admin, deleteInvitation);

// Mounted at /api/invitations: the person who received the email.
export const invitationRoutes = Router();

invitationRoutes.get("/preview", invitationPreviewLimiter, getPreview);
invitationRoutes.post("/accept", invitationResponseLimiter, requireAuth, validateBody(invitationTokenSchema), postAccept);
invitationRoutes.post("/decline", invitationResponseLimiter, requireAuth, validateBody(invitationTokenSchema), postDecline);
