import { personName } from "./personName";
import { t, getLocale } from "./i18n";
import type { AppNotification, NotificationPayload } from "./types/notificationTypes";

// Turns a notification's type and payload into text in the current language. The server stores
// no text: only a type and ids and names. Unknown types (a newer server) get a generic text.

export type NotificationTarget =
  | { kind: "workspace"; workspaceId: number }
  | { kind: "invitation"; invitationId: number }
  // Opens the Tasks page of that workspace with the task's panel.
  | { kind: "task"; workspaceId: number; taskId: number; commentId?: number }
  | { kind: "note"; workspaceId: number; noteId: number; commentId?: number }
  | { kind: "none" };

export type NotificationText = {
  title: string;
  body: string;
  icon: "invite" | "people" | "team" | "role" | "leave" | "task" | "comment";
  target: NotificationTarget;
};

const str = (payload: NotificationPayload, key: string) => {
  const value = payload[key];
  return typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
};
const num = (payload: NotificationPayload, key: string) => {
  const value = payload[key];
  return typeof value === "number" ? value : null;
};
const workspaceRole = (role: string) => (role === "admin" ? t("Admin") : t("Member"));
const teamRole = (role: string) => (role === "lead" ? t("Team Lead") : t("Member"));

export function notificationText(notification: AppNotification): NotificationText {
  const p = notification.payload;
  const workspace = str(p, "workspaceName");
  const workspaceId = num(p, "workspaceId");
  const toWorkspace: NotificationTarget = workspaceId ? { kind: "workspace", workspaceId } : { kind: "none" };
  const actor = personName(str(p, "actorName"), t);
  const team = str(p, "teamName");

  switch (notification.type) {
    case "INVITATION_RECEIVED": {
      const invitationId = num(p, "invitationId");
      return {
        title: t("Invitation to {workspace}", { workspace }),
        body: team
          ? t("{inviter} invited you to join as {role}, in the team {team} ({teamRole}).", {
              inviter: personName(str(p, "inviterName"), t),
              role: workspaceRole(str(p, "role")),
              team,
              teamRole: teamRole(str(p, "teamRole")),
            })
          : t("{inviter} invited you to join as {role}.", {
              inviter: personName(str(p, "inviterName"), t),
              role: workspaceRole(str(p, "role")),
            }),
        icon: "invite",
        target: invitationId ? { kind: "invitation", invitationId } : { kind: "none" },
      };
    }
    case "INVITATION_ACCEPTED":
      return {
        title: t("Invitation accepted"),
        body: t("{member} accepted your invitation and joined {workspace}.", { member: personName(str(p, "memberName"), t), workspace }),
        icon: "people",
        target: toWorkspace,
      };
    case "INVITATION_DECLINED":
      return {
        title: t("Invitation declined"),
        body: t("{name} declined your invitation to {workspace}.", { name: personName(str(p, "inviteeName"), t), workspace }),
        icon: "people",
        target: toWorkspace,
      };
    case "MEMBER_JOINED":
      return {
        title: t("New member"),
        body: t("{member} joined {workspace}.", { member: personName(str(p, "memberName"), t), workspace }),
        icon: "people",
        target: toWorkspace,
      };
    case "ROLE_CHANGED":
      return {
        title: t("Your role changed"),
        body: t("{actor} made you {role} in {workspace}.", { actor, role: workspaceRole(str(p, "role")), workspace }),
        icon: "role",
        target: toWorkspace,
      };
    case "TEAM_ROLE_CHANGED":
      return {
        title: t("Your team role changed"),
        body: t("{actor} made you {role} of {team} in {workspace}.", {
          actor,
          role: teamRole(str(p, "role")),
          team,
          workspace,
        }),
        icon: "team",
        target: toWorkspace,
      };
    case "ADDED_TO_TEAM":
      return {
        title: t("Added to a team"),
        body: t("{actor} added you to {team} in {workspace} as {role}.", {
          actor,
          team,
          workspace,
          role: teamRole(str(p, "role")),
        }),
        icon: "team",
        target: toWorkspace,
      };
    case "REMOVED_FROM_TEAM":
      return {
        title: t("Removed from a team"),
        body: t("{actor} removed you from {team} in {workspace}.", { actor, team, workspace }),
        icon: "leave",
        target: toWorkspace,
      };
    case "REMOVED_FROM_WORKSPACE":
      return {
        title: t("Removed from a workspace"),
        body: t("{actor} removed you from {workspace}.", { actor, workspace }),
        icon: "leave",
        target: { kind: "none" },
      };
    case "OWNERSHIP_TRANSFERRED":
      return {
        title: t("You’re the owner now"),
        body: t("{actor} made you the owner of {workspace}.", { actor, workspace }),
        icon: "role",
        target: toWorkspace,
      };
    case "TEAM_DELETED": {
      const notes = num(p, "notesMadePrivate") ?? 0;
      const deleted = t("{actor} deleted the team {team} in {workspace}.", { actor, team, workspace });
      const private_ =
        notes === 0
          ? ""
          : notes === 1
            ? t("1 note of this team is now private.")
            : t("{count} notes of this team are now private.", { count: new Intl.NumberFormat(getLocale()).format(notes) });
      return {
        title: t("Team deleted"),
        body: private_ ? `${deleted} ${private_}` : deleted,
        icon: "team",
        target: toWorkspace,
      };
    }
    case "TASK_ASSIGNED":
    case "TASK_DUE_SOON": {
      const taskId = num(p, "taskId") ?? notification.taskId;
      const task = str(p, "taskTitle");
      const due = str(p, "dueDate");
      return notification.type === "TASK_ASSIGNED"
        ? {
            title: t("New task for you"),
            body: t("{assigner} assigned you “{task}” in {workspace}.", { assigner: personName(str(p, "assignerName"), t), task, workspace }),
            icon: "task",
            target: workspaceId && taskId ? { kind: "task", workspaceId, taskId } : toWorkspace,
          }
        : {
            title: t(str(p, "priority") === "high" ? "High priority task due soon" : "Task due soon"),
            body: t("“{task}” is due {date} in {workspace}.", { task, date: dueLabel(due), workspace }),
            icon: "task",
            target: workspaceId && taskId ? { kind: "task", workspaceId, taskId } : toWorkspace,
          };
    }
    case "COMMENT_MENTION": {
      const commentId = notification.commentId ?? undefined;
      return {
        title: t("You were mentioned"),
        body: t("{actor} mentioned you in a comment on “{item}” in {workspace}.", { actor, item: str(p, "itemTitle"), workspace }),
        icon: "comment",
        target:
          workspaceId && notification.noteId
            ? { kind: "note", workspaceId, noteId: notification.noteId, commentId }
            : workspaceId && notification.taskId
              ? { kind: "task", workspaceId, taskId: notification.taskId, commentId }
              : toWorkspace,
      };
    }
    default:
      return { title: t("New notification"), body: "", icon: "people", target: toWorkspace };
  }
}

// "today", "tomorrow" or the date, for a YYYY-MM-DD due date.
function dueLabel(day: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
  const [y, m, d] = day.split("-").map(Number);
  const due = Date.UTC(y, m - 1, d);
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((due - today) / 86_400_000);
  if (days >= -1 && days <= 1) return new Intl.RelativeTimeFormat(getLocale(), { numeric: "auto" }).format(days, "day");
  return new Intl.DateTimeFormat(getLocale(), { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(due));
}

// "5 minutes ago", "il y a 2 heures", "قبل يومين"...
export function relativeTime(iso: string, now = Date.now()): string {
  const seconds = Math.round((new Date(iso).getTime() - now) / 1000);
  const format = new Intl.RelativeTimeFormat(getLocale(), { numeric: "auto" });
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [
    ["second", 60],
    ["minute", 60],
    ["hour", 24],
    ["day", 7],
    ["week", 4.35],
    ["month", 12],
  ];
  let value = seconds;
  for (const [unit, size] of steps) {
    if (Math.abs(value) < size) return unit === "second" ? format.format(0, "second") : format.format(value, unit);
    value = Math.round(value / size);
  }
  return format.format(value, "year");
}
