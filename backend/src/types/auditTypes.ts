// The audit log: an append-only record of who did what. See AUDIT_LOG.md.

// Every action name, by category. Workspace actions are shown to the workspace's admins; account
// actions (no workspace) only to the user themselves. Task and tag actions are not recorded.
export const AUDIT_ACTIONS = {
  workspace: ["WORKSPACE_CREATED", "WORKSPACE_UPDATED", "WORKSPACE_DELETED", "OWNERSHIP_TRANSFERRED"],
  members: ["MEMBER_JOINED", "MEMBER_REMOVED", "MEMBER_LEFT", "MEMBER_ROLE_CHANGED"],
  teams: [
    "TEAM_CREATED",
    "TEAM_UPDATED",
    "TEAM_DELETED",
    "TEAM_MEMBER_ADDED",
    "TEAM_MEMBER_REMOVED",
    "TEAM_ROLE_CHANGED",
  ],
  invitations: [
    "INVITATION_CREATED",
    "INVITATION_RESENT",
    "INVITATION_CANCELLED",
    "INVITATION_ACCEPTED",
    "INVITATION_DECLINED",
  ],
  account: [
    "USER_REGISTERED",
    "EMAIL_VERIFIED",
    "PASSWORD_CHANGED",
    "PASSWORD_RESET",
    "ACCOUNT_DEACTIVATED",
    "ACCOUNT_REACTIVATED",
    "GOOGLE_LINKED",
    "TWO_FACTOR_ENABLED",
    "TWO_FACTOR_DISABLED",
    "RECOVERY_CODE_USED",
    "RECOVERY_CODES_REPLACED",
    "TWO_FACTOR_RESET_STARTED",
    "TWO_FACTOR_RESET_CANCELLED",
    "TWO_FACTOR_RESET",
    // Nameless: shown to nobody, kept as proof that the deletion happened.
    "ACCOUNT_DELETED",
  ],
  // Notes: only team notes are recorded, and only NOTE_RECORDED_ACTIONS (see AUDIT_LOG.md); the
  // other note names stay reserved. Tasks: only tasks of team notes, and only TASK_CREATED,
  // TASK_ASSIGNED, TASK_COMPLETED and TASK_DELETED (taskService.ts). TAG_* stay unused:
  // tags are personal and are never recorded (admins must not see them).
  notes: [
    "NOTE_CREATED",
    "NOTE_DELETED",
    "NOTE_VISIBILITY_CHANGED",
    "NOTE_UPDATED",
    "NOTE_SHARED",
    "NOTE_ARCHIVED",
    "NOTE_RESTORED",
    // Someone else's comment, on a team note.
    "NOTE_COMMENT_DELETED",
  ],
  tasks: ["TASK_CREATED", "TASK_UPDATED", "TASK_DELETED", "TASK_ASSIGNED", "TASK_COMPLETED", "TASK_REOPENED", "TASK_COMMENT_DELETED"],
  tags: ["TAG_CREATED", "TAG_UPDATED", "TAG_DELETED"],
} as const;

export type AuditCategory = keyof typeof AUDIT_ACTIONS;
export type AuditAction = (typeof AUDIT_ACTIONS)[AuditCategory][number];
export type AccountAuditAction = (typeof AUDIT_ACTIONS)["account"][number];

// The note actions that are recorded (team notes only; private notes are never recorded).
export const NOTE_RECORDED_ACTIONS = ["NOTE_CREATED", "NOTE_DELETED", "NOTE_VISIBILITY_CHANGED"] as const;

export const AUDIT_CATEGORIES = Object.keys(AUDIT_ACTIONS) as AuditCategory[];
export const ALL_AUDIT_ACTIONS = AUDIT_CATEGORIES.flatMap((c) => AUDIT_ACTIONS[c]) as AuditAction[];
export const ACCOUNT_AUDIT_ACTIONS: readonly AuditAction[] = AUDIT_ACTIONS.account;
// Shown in a workspace's Activity (everything except account events).
export const WORKSPACE_AUDIT_CATEGORIES = AUDIT_CATEGORIES.filter((c) => c !== "account");
export const WORKSPACE_AUDIT_ACTIONS = WORKSPACE_AUDIT_CATEGORIES.flatMap((c) => AUDIT_ACTIONS[c]) as AuditAction[];

export function auditCategoryOf(action: string): AuditCategory | null {
  return AUDIT_CATEGORIES.find((c) => (AUDIT_ACTIONS[c] as readonly string[]).includes(action)) ?? null;
}

export type AuditEntityType = "workspace" | "member" | "team" | "invitation" | "user" | "note" | "task" | "tag";

// Small JSON: ids, names, roles, counts and flags only.
export type AuditMetadata = Record<string, string | number | boolean | null>;

export type AuditEntry = {
  // Omitted (null) for account events.
  workspaceId?: number | null;
  actorId: number;
  action: AuditAction;
  entityType: AuditEntityType;
  entityId?: number | null;
  // The person the action was about, if any: their display name is kept as a snapshot.
  targetUserId?: number | null;
  metadata?: AuditMetadata;
};

// What the API returns for one entry, nothing more.
export type AuditLogItem = {
  id: number;
  action: string;
  actor: { id: number; name: string };
  target: { type: string; id: number | null; name: string | null };
  metadata: AuditMetadata;
  createdAt: Date;
};

export type AuditLogPage = { entries: AuditLogItem[]; nextCursor: number | null };
