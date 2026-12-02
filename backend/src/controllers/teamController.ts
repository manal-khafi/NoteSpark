import type { Request, Response } from "express";
import { workspaceAccessOf } from "../middlewares/accessMiddleware";
import { TEAM_NOT_FOUND, parseId } from "../services/accessService";
import {
  TEAM_MEMBER_NOT_FOUND,
  addTeamMember,
  changeTeamMemberRole,
  createTeam,
  deleteTeam,
  listTeamMembers,
  listTeams,
  removeTeamMember,
  renameTeam,
} from "../services/teamService";
import { HttpError } from "../utils/errorUtils";

function teamId(req: Request): number {
  const id = parseId(req.params.teamId);
  if (!id) throw new HttpError(404, TEAM_NOT_FOUND);
  return id;
}

function memberId(req: Request): number {
  const id = parseId(req.params.userId);
  if (!id) throw new HttpError(404, TEAM_MEMBER_NOT_FOUND);
  return id;
}

export async function getTeams(req: Request, res: Response) {
  res.json({ teams: await listTeams(workspaceAccessOf(req)) });
}

export async function postTeam(req: Request, res: Response) {
  res.status(201).json({ team: await createTeam(workspaceAccessOf(req), req.body.name) });
}

export async function patchTeam(req: Request, res: Response) {
  res.json({ team: await renameTeam(workspaceAccessOf(req), teamId(req), req.body.name) });
}

export async function removeTeam(req: Request, res: Response) {
  res.json(await deleteTeam(workspaceAccessOf(req), teamId(req)));
}

export async function getTeamMembers(req: Request, res: Response) {
  res.json({ members: await listTeamMembers(workspaceAccessOf(req), teamId(req)) });
}

export async function postTeamMember(req: Request, res: Response) {
  const { userId, role } = req.body;
  res.status(201).json({ member: await addTeamMember(workspaceAccessOf(req), teamId(req), userId, role) });
}

export async function patchTeamMember(req: Request, res: Response) {
  res.json({
    member: await changeTeamMemberRole(workspaceAccessOf(req), teamId(req), memberId(req), req.body.role),
  });
}

export async function deleteTeamMember(req: Request, res: Response) {
  await removeTeamMember(workspaceAccessOf(req), teamId(req), memberId(req));
  res.status(204).end();
}
