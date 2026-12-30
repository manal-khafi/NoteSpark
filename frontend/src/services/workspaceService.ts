import { api } from "./api";
import type { ApiError } from "./api";
import type { AiLevel } from "../types/aiTypes";
import type { Workspace, WorkspaceAccess, WorkspaceInput } from "../types/workspaceTypes";

// The user always comes from the session cookie; only workspace ids are sent.

export async function listWorkspaces(): Promise<Workspace[]> {
  const { data } = await api.get<{ workspaces: Workspace[] }>("/workspaces");
  return data.workspaces;
}

// Always creates a team workspace, owned by the logged-in user.
export async function createWorkspace(input: WorkspaceInput): Promise<Workspace> {
  const { data } = await api.post<{ workspace: Workspace }>("/workspaces", input);
  return data.workspace;
}

export async function getWorkspaceAccess(workspaceId: number): Promise<WorkspaceAccess> {
  const { data } = await api.get<WorkspaceAccess>(`/workspaces/${workspaceId}/access`);
  return data;
}

export async function updateWorkspace(workspaceId: number, input: Partial<WorkspaceInput & { aiLevel: AiLevel }>): Promise<Workspace> {
  const { data } = await api.patch<{ workspace: Workspace }>(`/workspaces/${workspaceId}`, input);
  return data.workspace;
}

// confirmName must be exactly the workspace name.
export async function deleteWorkspace(workspaceId: number, confirmName: string): Promise<void> {
  await api.delete(`/workspaces/${workspaceId}`, { data: { confirmName } });
}

// Turns an API error into a translation key for the workspace dialogs.
export function workspaceErrorMessage(error: unknown): string {
  const { status, message } = (error ?? {}) as Partial<ApiError>;
  if (!status) return "We couldn’t reach the server. Check your connection and try again.";
  if (status === 404) return "This workspace no longer exists.";
  if (status >= 500 || !message) return "Something went wrong. Please try again.";
  return message;
}

// The last workspace chosen in this browser, per user. Cleared on logout. Storage can be
// unavailable (private mode, blocked cookies), so every access is wrapped.
const STORAGE_KEY = "notespark-workspace";

export function rememberWorkspace(userId: number, workspaceId: number): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ userId, workspaceId }));
  } catch {
    /* The choice just isn't remembered. */
  }
}

export function recallWorkspace(userId: number): number | null {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as unknown;
    if (!saved || typeof saved !== "object") return null;
    const { userId: savedUser, workspaceId } = saved as { userId?: unknown; workspaceId?: unknown };
    return savedUser === userId && typeof workspaceId === "number" ? workspaceId : null;
  } catch {
    return null;
  }
}

export function forgetWorkspace(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* Nothing to clear. */
  }
}
