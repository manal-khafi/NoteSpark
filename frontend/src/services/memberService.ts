import { api } from "./api";
import type { ApiError } from "./api";
import type { Member } from "../types/memberTypes";
import type { WorkspaceRole } from "../types/workspaceTypes";

// The acting user always comes from the session cookie; only the target's id is sent.
const base = (workspaceId: number) => `/workspaces/${workspaceId}`;

export async function listMembers(workspaceId: number): Promise<Member[]> {
  const { data } = await api.get<{ members: Member[] }>(`${base(workspaceId)}/members`);
  return data.members;
}

export async function changeMemberRole(workspaceId: number, userId: number, role: WorkspaceRole): Promise<void> {
  await api.patch(`${base(workspaceId)}/members/${userId}`, { role });
}

export async function removeMember(workspaceId: number, userId: number): Promise<void> {
  await api.delete(`${base(workspaceId)}/members/${userId}`);
}

export async function leaveWorkspace(workspaceId: number): Promise<void> {
  await api.post(`${base(workspaceId)}/leave`);
}

// password is left out for Google-only accounts, which have none.
export async function transferOwnership(workspaceId: number, userId: number, password?: string): Promise<void> {
  await api.post(`${base(workspaceId)}/transfer-ownership`, password === undefined ? { userId } : { userId, password });
}

// The caller is no longer a member (removed, or the workspace was deleted).
export function lostAccess(error: unknown): boolean {
  const { status, message } = (error ?? {}) as Partial<ApiError>;
  return status === 404 && message === "Workspace not found.";
}

// Turns an API error into a translation key for the member and team screens.
export function peopleErrorMessage(error: unknown): string {
  const { status, message } = (error ?? {}) as Partial<ApiError>;
  if (!status) return "We couldn’t reach the server. Check your connection and try again.";
  if (status === 429) return "Too many attempts. Please wait a few minutes and try again.";
  if (status >= 500 || !message) return "Something went wrong. Please try again.";
  return message;
}
