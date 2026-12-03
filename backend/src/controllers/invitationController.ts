import type { Request, Response } from "express";
import { workspaceAccessOf } from "../middlewares/accessMiddleware";
import { parseId } from "../services/accessService";
import {
  INVITATION_NOT_FOUND,
  TOKEN_INVALID,
  acceptInvitation,
  acceptInvitationById,
  cancelInvitation,
  createInvitations,
  declineInvitation,
  declineInvitationById,
  listInvitations,
  listMyInvitations,
  previewInvitation,
  resendInvitation,
} from "../services/invitationService";
import { HttpError } from "../utils/errorUtils";

function invitationId(req: Request): number {
  const id = parseId(req.params.invitationId);
  if (!id) throw new HttpError(404, INVITATION_NOT_FOUND);
  return id;
}

function sessionUser(req: Request) {
  if (!req.user) throw new HttpError(401, "Please log in to continue.");
  return req.user;
}

// Admin routes. The links in these responses go only to the admin who asked.
export async function postInvitations(req: Request, res: Response) {
  res.status(201).json({ results: await createInvitations(workspaceAccessOf(req), req.body) });
}

export async function getInvitations(req: Request, res: Response) {
  res.json({ invitations: await listInvitations(workspaceAccessOf(req)) });
}

export async function postResend(req: Request, res: Response) {
  res.json(await resendInvitation(workspaceAccessOf(req), invitationId(req)));
}

export async function deleteInvitation(req: Request, res: Response) {
  await cancelInvitation(workspaceAccessOf(req), invitationId(req));
  res.status(204).end();
}

// Invitee routes. The acting user is always the session user.
export async function getPreview(req: Request, res: Response) {
  const token = typeof req.query.token === "string" ? req.query.token : "";
  if (!token) throw new HttpError(400, TOKEN_INVALID, "TOKEN_INVALID");
  res.json({ invitation: await previewInvitation(token) });
}

export async function postAccept(req: Request, res: Response) {
  res.json(await acceptInvitation(sessionUser(req), req.body.token));
}

export async function postDecline(req: Request, res: Response) {
  await declineInvitation(sessionUser(req), req.body.token);
  res.status(204).end();
}

// From the bell. Someone else's invitation gets the same 404 as a missing one.
export async function getMyInvitations(req: Request, res: Response) {
  res.json({ invitations: await listMyInvitations(sessionUser(req)) });
}

export async function postAcceptById(req: Request, res: Response) {
  res.json(await acceptInvitationById(sessionUser(req), invitationId(req)));
}

export async function postDeclineById(req: Request, res: Response) {
  await declineInvitationById(sessionUser(req), invitationId(req));
  res.status(204).end();
}

