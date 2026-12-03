import { t } from "./i18n";
import type { AuditEntry } from "./types/auditTypes";

// The sentence for one activity entry, in the current language, from its action and metadata.

export type AuditCategoryIcon = "workspace" | "members" | "teams" | "invitations" | "account" | "other";

export const auditCategory = (action: string): AuditCategoryIcon =>
  action.startsWith("WORKSPACE_") || action === "OWNERSHIP_TRANSFERRED"
    ? "workspace"
    : action.startsWith("MEMBER_")
      ? "members"
      : action.startsWith("TEAM_")
        ? "teams"
        : action.startsWith("INVITATION_")
          ? "invitations"
          : [
                "USER_REGISTERED",
                "EMAIL_VERIFIED",
                "PASSWORD_CHANGED",
                "PASSWORD_RESET",
                "ACCOUNT_DEACTIVATED",
                "ACCOUNT_REACTIVATED",
                "GOOGLE_LINKED",
              ].includes(action)
            ? "account"
            : "other";

const workspaceRole = (role: unknown) => (role === "admin" ? t("Admin") : t("Member"));
const teamRole = (role: unknown) => (role === "lead" ? t("Team Lead") : t("Member"));
const text = (value: unknown) => (typeof value === "string" && value ? value : "");

export function auditSentence(entry: AuditEntry): string {
  const m = entry.metadata;
  const actor = entry.actor.name || t("Someone");
  const target = entry.target.name || t("someone");
  const team = text(m.teamName);
  switch (entry.action) {
    case "WORKSPACE_CREATED":
      return t("{actor} created the workspace {workspace}", { actor, workspace: text(m.workspaceName) });
    case "WORKSPACE_UPDATED":
      if (m.fromName && m.descriptionChanged) {
        return t("{actor} renamed the workspace to {to} and updated its description", { actor, to: text(m.toName) });
      }
      return m.fromName
        ? t("{actor} renamed the workspace from {from} to {to}", { actor, from: text(m.fromName), to: text(m.toName) })
        : t("{actor} updated the workspace description", { actor });
    case "WORKSPACE_DELETED":
      return t("{actor} deleted the workspace {workspace}", { actor, workspace: text(m.workspaceName) });
    case "OWNERSHIP_TRANSFERRED":
      return t("{actor} transferred ownership to {target}", { actor, target });
    case "MEMBER_JOINED":
      return team
        ? t("{actor} joined as {role}, in the team {team}", { actor, role: workspaceRole(m.role), team })
        : t("{actor} joined as {role}", { actor, role: workspaceRole(m.role) });
    case "MEMBER_REMOVED":
      return t("{actor} removed {target} from the workspace", { actor, target });
    case "MEMBER_LEFT":
      return t("{actor} left the workspace", { actor });
    case "MEMBER_ROLE_CHANGED":
      return t("{actor} changed {target}’s role to {role}", { actor, target, role: workspaceRole(m.toRole) });
    case "TEAM_CREATED":
      return t("{actor} created the team {team}", { actor, team });
    case "TEAM_UPDATED":
      return t("{actor} renamed the team {from} to {to}", { actor, from: text(m.fromName), to: text(m.toName) });
    case "TEAM_DELETED":
      return t("{actor} deleted the team {team}", { actor, team });
    case "TEAM_MEMBER_ADDED":
      return t("{actor} added {target} to {team} as {role}", { actor, target, team, role: teamRole(m.role) });
    case "TEAM_MEMBER_REMOVED":
      return m.self
        ? t("{actor} left the team {team}", { actor, team })
        : t("{actor} removed {target} from {team}", { actor, target, team });
    case "TEAM_ROLE_CHANGED":
      return t("{actor} made {target} {role} of {team}", { actor, target, role: teamRole(m.toRole), team });
    case "INVITATION_CREATED":
      return t("{actor} invited {email} as {role}", { actor, email: text(m.email), role: workspaceRole(m.role) });
    case "INVITATION_RESENT":
      return t("{actor} resent the invitation to {email}", { actor, email: text(m.email) });
    case "INVITATION_CANCELLED":
      return t("{actor} cancelled the invitation to {email}", { actor, email: text(m.email) });
    case "INVITATION_ACCEPTED":
      return m.alreadyMember
        ? t("{actor} accepted an invitation (already a member)", { actor })
        : t("{actor} accepted the invitation", { actor });
    case "INVITATION_DECLINED":
      return t("{actor} declined the invitation", { actor });
    // Account events, shown to the user themselves.
    case "USER_REGISTERED":
      return m.method === "google" ? t("You created your account with Google") : t("You created your account");
    case "EMAIL_VERIFIED":
      return t("You verified your email address");
    case "PASSWORD_CHANGED":
      return t("You changed your password");
    case "PASSWORD_RESET":
      return t("You reset your password with an emailed link");
    case "ACCOUNT_DEACTIVATED":
      return t("You deactivated your account");
    case "ACCOUNT_REACTIVATED":
      return t("You reactivated your account");
    case "GOOGLE_LINKED":
      return t("You linked your Google account");
    default:
      return t("{actor} made a change", { actor });
  }
}
