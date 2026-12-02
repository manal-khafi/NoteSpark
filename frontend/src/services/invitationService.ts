import { api } from "./api";
import type { ApiError } from "./api";
import type {
  AcceptedInvitation,
  Invitation,
  InvitationInput,
  InvitationPreview,
  InvitationResult,
} from "../types/invitationTypes";

// Admin routes. The links in these answers are for "Copy invitation link" only: they are
// kept in memory, never stored or logged.
const base = (workspaceId: number) => `/workspaces/${workspaceId}/invitations`;

export async function createInvitations(workspaceId: number, input: InvitationInput): Promise<InvitationResult[]> {
  const { data } = await api.post<{ results: InvitationResult[] }>(base(workspaceId), input);
  return data.results;
}

export async function listInvitations(workspaceId: number): Promise<Invitation[]> {
  const { data } = await api.get<{ invitations: Invitation[] }>(base(workspaceId));
  return data.invitations;
}

export async function resendInvitation(
  workspaceId: number,
  invitationId: number,
): Promise<{ status: "sent" | "failed"; invitation: Invitation; link: string }> {
  const { data } = await api.post(`${base(workspaceId)}/${invitationId}/resend`);
  return data;
}

export async function cancelInvitation(workspaceId: number, invitationId: number): Promise<void> {
  await api.delete(`${base(workspaceId)}/${invitationId}`);
}

// The invitee. The token is sent in the query (preview, no login) or the body.
export async function previewInvitation(token: string): Promise<InvitationPreview> {
  const { data } = await api.get<{ invitation: InvitationPreview }>("/invitations/preview", { params: { token } });
  return data.invitation;
}

export async function acceptInvitation(token: string): Promise<AcceptedInvitation> {
  const { data } = await api.post<AcceptedInvitation>("/invitations/accept", { token });
  return data;
}

export async function declineInvitation(token: string): Promise<void> {
  await api.post("/invitations/decline", { token });
}

// The state an invitee error leads to. Final states mean the token can be forgotten.
export type InvitationErrorState =
  | "invalid"
  | "expired"
  | "cancelled"
  | "accepted"
  | "declined"
  | "wrongAccount"
  | "needsLogin"
  | "network"
  | "error";

export function invitationErrorState(error: unknown): InvitationErrorState {
  const { status, code } = (error ?? {}) as Partial<ApiError>;
  if (!status) return "network";
  if (status === 401) return "needsLogin";
  switch (code) {
    case "TOKEN_INVALID":
      return "invalid";
    case "TOKEN_EXPIRED":
      return "expired";
    case "INVITATION_CANCELLED":
      return "cancelled";
    case "INVITATION_ACCEPTED":
      return "accepted";
    case "INVITATION_DECLINED":
      return "declined";
    case "WRONG_ACCOUNT":
      return "wrongAccount";
    default:
      return status === 429 ? "error" : status >= 500 ? "network" : "error";
  }
}

export const FINAL_STATES: InvitationErrorState[] = ["invalid", "expired", "cancelled", "accepted", "declined"];
