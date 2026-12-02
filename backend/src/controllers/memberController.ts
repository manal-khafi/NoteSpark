import type { Request, Response } from "express";
import { workspaceAccessOf } from "../middlewares/accessMiddleware";
import { parseId } from "../services/accessService";
import {
  MEMBER_NOT_FOUND,
  changeMemberRole,
  leaveWorkspace,
  listMembers,
  removeMember,
  transferOwnership,
} from "../services/memberService";
import { HttpError } from "../utils/errorUtils";

// The acting user is always the session user (in the workspace access); only the target's
// id comes from the route or the body.
function targetUserId(req: Request): number {
  const id = parseId(req.params.userId);
  if (!id) throw new HttpError(404, MEMBER_NOT_FOUND);
  return id;
}

export async function getMembers(req: Request, res: Response) {
  res.json({ members: await listMembers(workspaceAccessOf(req)) });
}

export async function patchMember(req: Request, res: Response) {
  res.json({ member: await changeMemberRole(workspaceAccessOf(req), targetUserId(req), req.body.role) });
}

export async function deleteMember(req: Request, res: Response) {
  await removeMember(workspaceAccessOf(req), targetUserId(req));
  res.status(204).end();
}

export async function leave(req: Request, res: Response) {
  await leaveWorkspace(workspaceAccessOf(req));
  res.status(204).end();
}

export async function postTransferOwnership(req: Request, res: Response) {
  await transferOwnership(workspaceAccessOf(req), req.body.userId, req.body.password);
  res.status(204).end();
}
