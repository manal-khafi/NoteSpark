import type { TeamRole, WorkspaceRole } from "@prisma/client";

// Every in-app notification type. A notification stores its type and a small JSON payload (ids
// and names only: never an email address, a token or a link), not translated text: the app
// translates them. In the database the type is in `title` and the JSON payload in `message`
// (the Notification model has no type or JSON column; see NOTIFICATIONS.md).
export const NOTIFICATION_TYPES = [
  "INVITATION_RECEIVED",
  "INVITATION_ACCEPTED",
  "INVITATION_DECLINED",
  "MEMBER_JOINED",
  "ROLE_CHANGED",
  "TEAM_ROLE_CHANGED",
  "ADDED_TO_TEAM",
  "REMOVED_FROM_TEAM",
  "REMOVED_FROM_WORKSPACE",
  "OWNERSHIP_TRANSFERRED",
  "TEAM_DELETED",
  // Reserved for task notifications (created by the tasks module through createNotification).
  "TASK_ASSIGNED",
  "TASK_DUE_SOON",
  "COMMENT_MENTION",
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const isNotificationType = (value: string): value is NotificationType =>
  (NOTIFICATION_TYPES as readonly string[]).includes(value);

type WorkspaceRef = { workspaceId: number; workspaceName: string };
type TeamRef = { teamId: number; teamName: string };

// The payload of each type. Names are display names as they were at the time of the event.
export type NotificationPayloads = {
  INVITATION_RECEIVED: WorkspaceRef & {
    invitationId: number;
    inviterName: string;
    role: WorkspaceRole;
    teamName: string | null;
    teamRole: TeamRole | null;
  };
  INVITATION_ACCEPTED: WorkspaceRef & { memberName: string };
  INVITATION_DECLINED: WorkspaceRef & { inviteeName: string };
  MEMBER_JOINED: WorkspaceRef & { memberName: string; userId: number };
  ROLE_CHANGED: WorkspaceRef & { role: WorkspaceRole; actorName: string };
  TEAM_ROLE_CHANGED: WorkspaceRef & TeamRef & { role: TeamRole; actorName: string };
  ADDED_TO_TEAM: WorkspaceRef & TeamRef & { role: TeamRole; actorName: string };
  REMOVED_FROM_TEAM: WorkspaceRef & TeamRef & { actorName: string };
  REMOVED_FROM_WORKSPACE: WorkspaceRef & { actorName: string };
  OWNERSHIP_TRANSFERRED: WorkspaceRef & { actorName: string };
  // The team's notes went back to private; notesMadePrivate says how many.
  TEAM_DELETED: WorkspaceRef & { teamName: string; notesMadePrivate: number; actorName: string };
  // Title snapshots, never the note: an assignee may not be allowed to read it.
  TASK_ASSIGNED: { taskId: number; taskTitle: string; workspaceId: number; workspaceName: string; assignerName: string };
  // priority: the one the task had when the reminder was sent, or null.
  TASK_DUE_SOON: { taskId: number; taskTitle: string; workspaceId: number; workspaceName: string; dueDate: string; priority: string | null };
  // Never the comment's text. Only shown while the person can still read the note or task.
  COMMENT_MENTION: WorkspaceRef & { commentId: number; itemTitle: string; actorName: string };
};

export type NotificationPayload = Record<string, string | number | boolean | null>;

// What createNotification takes.
export type NewNotification<T extends NotificationType = NotificationType> = {
  userId: number;
  type: T;
  payload: NotificationPayloads[T];
  // For task notifications: the note and task they are about (deleted with them).
  noteId?: number | null;
  taskId?: number | null;
  commentId?: number | null;
};

// One notification in GET /api/notifications.
export type NotificationItem = {
  id: number;
  type: string;
  payload: NotificationPayload;
  isRead: boolean;
  createdAt: Date;
  noteId: number | null;
  taskId: number | null;
  commentId: number | null;
};

export type NotificationPage = { notifications: NotificationItem[]; nextCursor: number | null };

// One of the caller's pending invitations, from GET /api/invitations/mine.
export type MyInvitation = {
  id: number;
  workspaceId: number;
  workspaceName: string;
  inviterFirstName: string;
  workspaceRole: WorkspaceRole;
  team: { name: string; role: TeamRole } | null;
  expiresAt: Date;
};
