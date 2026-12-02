import { api } from "./api";
import type { TeamRole } from "../types/memberTypes";
import type { Team, TeamMember } from "../types/teamTypes";

const base = (workspaceId: number) => `/workspaces/${workspaceId}/teams`;

export async function listTeams(workspaceId: number): Promise<Team[]> {
  const { data } = await api.get<{ teams: Team[] }>(base(workspaceId));
  return data.teams;
}

export async function createTeam(workspaceId: number, name: string): Promise<Team> {
  const { data } = await api.post<{ team: Team }>(base(workspaceId), { name });
  return data.team;
}

export async function renameTeam(workspaceId: number, teamId: number, name: string): Promise<void> {
  await api.patch(`${base(workspaceId)}/${teamId}`, { name });
}

// Notes shared with the team become private.
export async function deleteTeam(workspaceId: number, teamId: number): Promise<{ notesMadePrivate: number }> {
  const { data } = await api.delete<{ notesMadePrivate: number }>(`${base(workspaceId)}/${teamId}`);
  return data;
}

export async function listTeamMembers(workspaceId: number, teamId: number): Promise<TeamMember[]> {
  const { data } = await api.get<{ members: TeamMember[] }>(`${base(workspaceId)}/${teamId}/members`);
  return data.members;
}

export async function addTeamMember(workspaceId: number, teamId: number, userId: number, role: TeamRole): Promise<void> {
  await api.post(`${base(workspaceId)}/${teamId}/members`, { userId, role });
}

export async function changeTeamMemberRole(
  workspaceId: number,
  teamId: number,
  userId: number,
  role: TeamRole,
): Promise<void> {
  await api.patch(`${base(workspaceId)}/${teamId}/members/${userId}`, { role });
}

export async function removeTeamMember(workspaceId: number, teamId: number, userId: number): Promise<void> {
  await api.delete(`${base(workspaceId)}/${teamId}/members/${userId}`);
}
