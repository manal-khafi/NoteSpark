import { personName } from "./personName";
import { t } from "./i18n";
import { AI_LEVEL_LABELS, parseAiLevel } from "./aiLevel";
import type { AuditEntry } from "./types/auditTypes";

// The sentence for one activity entry, in the current language, from its action and metadata.

export type AuditCategoryIcon = "workspace" | "members" | "teams" | "invitations" | "notes" | "tasks" | "account" | "other";

const ACCOUNT_ACTIONS = [
  "USER_REGISTERED",
  "EMAIL_VERIFIED",
  "PASSWORD_CHANGED",
  "PASSWORD_RESET",
  "ACCOUNT_DEACTIVATED",
  "ACCOUNT_REACTIVATED",
  "GOOGLE_LINKED",
];

export function auditCategory(action: string): AuditCategoryIcon {
  if (action.startsWith("WORKSPACE_") || action === "OWNERSHIP_TRANSFERRED") return "workspace";
  if (action.startsWith("MEMBER_")) return "members";
  if (action.startsWith("TEAM_")) return "teams";
  if (action.startsWith("INVITATION_")) return "invitations";
  if (action.startsWith("NOTE_")) return "notes";
  if (action.startsWith("TASK_")) return "tasks";
  return ACCOUNT_ACTIONS.includes(action) ? "account" : "other";
}

const workspaceRole = (role: unknown) => (role === "admin" ? t("Admin") : t("Member"));
const teamRole = (role: unknown) => (role === "lead" ? t("Team Lead") : t("Member"));
const text = (value: unknown) => (typeof value === "string" && value ? value : "");

export function auditSentence(entry: AuditEntry): string {
  const m = entry.metadata;
  const actor = personName(entry.actor.name, t) || t("Someone");
  const target = personName(entry.target.name ?? "", t) || t("someone");
  const team = text(m.teamName);
  switch (entry.action) {
    case "WORKSPACE_CREATED":
      return t("{actor} created the workspace {workspace}", { actor, workspace: text(m.workspaceName) });
    case "WORKSPACE_UPDATED": {
      const aiLevel = parseAiLevel(m.toAiLevel);
      if (aiLevel) {
        return t("{actor} changed the workspace’s AI setting to “{level}”", { actor, level: t(AI_LEVEL_LABELS[aiLevel]) });
      }
      if (m.fromName && m.descriptionChanged) {
        return t("{actor} renamed the workspace to {to} and updated its description", { actor, to: text(m.toName) });
      }
      return m.fromName
        ? t("{actor} renamed the workspace from {from} to {to}", { actor, from: text(m.fromName), to: text(m.toName) })
        : t("{actor} updated the workspace description", { actor });
    }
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
      return m.accountDeleted
        ? t("A member deleted their account and left the workspace")
        : t("{actor} left the workspace", { actor });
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
      return t("{actor} invited {email} as {role}", { actor, email: personName(text(m.email), t), role: workspaceRole(m.role) });
    case "INVITATION_RESENT":
      return t("{actor} resent the invitation to {email}", { actor, email: personName(text(m.email), t) });
    case "INVITATION_CANCELLED":
      return t("{actor} cancelled the invitation to {email}", { actor, email: personName(text(m.email), t) });
    case "INVITATION_ACCEPTED":
      return m.alreadyMember
        ? t("{actor} accepted an invitation (already a member)", { actor })
        : t("{actor} accepted the invitation", { actor });
    case "INVITATION_DECLINED":
      return t("{actor} declined the invitation", { actor });
    // Team notes only (private notes are never recorded). The title is a snapshot.
    case "NOTE_CREATED":
      return t("{actor} created the team note {note} in {team}", { actor, note: text(m.noteTitle), team });
    case "NOTE_DELETED":
      return team
        ? t("{actor} deleted the team note {note} from {team}", { actor, note: text(m.noteTitle), team })
        : t("{actor} deleted the team note {note}", { actor, note: text(m.noteTitle) });
    case "NOTE_VISIBILITY_CHANGED":
      if (m.toVisibility === "private") {
        return t("{actor} made the note {note} private (it was shared with {team})", {
          actor,
          note: text(m.noteTitle),
          team: text(m.fromTeamName) || t("a team"),
        });
      }
      return m.fromVisibility === "team"
        ? t("{actor} moved the note {note} from {from} to {team}", { actor, note: text(m.noteTitle), from: text(m.fromTeamName), team })
        : t("{actor} shared the note {note} with {team}", { actor, note: text(m.noteTitle), team });
    // Tasks of team notes only (others are never recorded). The title is a snapshot.
    case "NOTE_COMMENT_DELETED":
      return t("{actor} deleted a comment by {target} on the note {note}", { actor, target, note: text(m.noteTitle) });
    case "TASK_COMMENT_DELETED":
      return t("{actor} deleted a comment by {target} on the task {task}", { actor, target, task: text(m.taskTitle) });
    case "TASK_CREATED":
      return entry.target.name
        ? t("{actor} created the task {task} for {target}", { actor, task: text(m.taskTitle), target })
        : t("{actor} created the task {task}", { actor, task: text(m.taskTitle) });
    case "TASK_ASSIGNED":
      return entry.target.name
        ? t("{actor} assigned the task {task} to {target}", { actor, task: text(m.taskTitle), target })
        : t("{actor} unassigned the task {task}", { actor, task: text(m.taskTitle) });
    case "TASK_COMPLETED":
      return t("{actor} completed the task {task}", { actor, task: text(m.taskTitle) });
    case "TASK_DELETED":
      return t("{actor} deleted the task {task}", { actor, task: text(m.taskTitle) });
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
    case "TWO_FACTOR_ENABLED":
      return t("You turned on two-factor authentication");
    case "TWO_FACTOR_DISABLED":
      return t("You turned off two-factor authentication");
    case "RECOVERY_CODE_USED":
      return t("A recovery code was used");
    case "RECOVERY_CODES_REPLACED":
      return t("You created new recovery codes");
    case "TWO_FACTOR_RESET_STARTED":
      return t("A two-factor reset was started from an emailed link");
    case "TWO_FACTOR_RESET_CANCELLED":
      return t("A two-factor reset was cancelled");
    case "TWO_FACTOR_RESET":
      return t("Two-factor authentication was turned off by a 7-day reset");
    default:
      return t("{actor} made a change", { actor });
  }
}
