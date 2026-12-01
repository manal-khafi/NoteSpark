import type { Note } from "./App";

export function canViewNote(
  note: Note,
  email: string,
  personal: boolean,
  team?: { id: string; members: string[] },
) {
  if (!note.shared) return note.author === email;
  return !personal && !!team && note.teamId === team.id && team.members.includes(email);
}

export function resolveRole(workspaceRole: string, teamLead: string | undefined, email: string) {
  return workspaceRole === "Admin" ? "Admin" : teamLead === email ? "Team Lead" : "Member";
}

export function invitationStatus(
  invitation?: { status: string; expires: number },
  now = Date.now(),
) {
  if (!invitation) return "invalid";
  if (invitation.status !== "pending") return invitation.status;
  return invitation.expires <= now ? "expired" : "pending";
}

export function validateInvitations({
  entries,
  members,
  invitations,
  workspaceId,
  teamId,
  teamRole,
  now = Date.now(),
}: {
  entries: string[];
  members: { email: string }[];
  invitations: { email: string; workspaceId: string; status: string; expires: number }[];
  workspaceId: string;
  teamId: string;
  teamRole: string;
  now?: number;
}) {
  if (!entries.length || entries.some((email) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return "Enter valid email addresses, separated by commas.";
  }
  if (new Set(entries).size !== entries.length) return "Each email may only appear once.";
  const existing = entries.find((email) => members.some((m) => m.email === email));
  if (existing) return `${existing} is already a member. Manage their access above.`;
  const duplicate = entries.find((email) =>
    invitations.some(
      (i) =>
        i.workspaceId === workspaceId &&
        i.email === email &&
        invitationStatus(i, now) === "pending",
    ),
  );
  if (duplicate) return `${duplicate} already has a pending invitation. Resend it below.`;
  if (teamRole === "Team Lead" && !teamId) return "Choose a team before inviting a Team Lead.";
  if (teamRole === "Team Lead" && entries.length > 1)
    return "Invite one Team Lead at a time. A team has one lead.";
  return "";
}
