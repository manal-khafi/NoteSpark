import type { AuditEntry } from "./auditTypes";
import type { NoteType, Visibility } from "./noteTypes";
import type { MyInvitation } from "./notificationTypes";
import type { TagRef } from "./tagTypes";
import type { TaskItem } from "./taskTypes";

// GET /workspaces/:workspaceId/dashboard (backend/DASHBOARD.md). Every number follows the
// caller's read rules; a section the caller may not see is absent.

export type Section<T> = { status: "ok" | "empty"; data: T } | { status: "error"; message: string };
export type DayCount = { date: string; count: number };

export type DashboardNote = {
  id: number;
  title: string;
  noteType: NoteType;
  visibility: Visibility;
  team: { id: number; name: string } | null;
  author: { id: number; name: string };
  isPinned: boolean;
  updatedAt: string;
  tags: TagRef[];
};

export type MyTaskCounts = {
  open: number;
  overdue: number;
  dueToday: number;
  dueNext7Days: number;
  completedLast7Days: number;
  assignedToOthers: number;
};

export type Dashboard = {
  today: string;
  generatedAt: string;
  sections: {
    overview: Section<{
      workspace: { id: number; name: string; type: "personal" | "team" };
      role: "admin" | "member";
      isOwner: boolean;
      memberCount: number;
      teamCount: number;
      myTeams: { id: number; name: string; role: "lead" | "member"; memberCount: number }[];
      readableNotes: number;
      readableOpenTasks: number;
    }>;
    myTasks: Section<{ counts: MyTaskCounts; next: TaskItem[] }>;
    recentNotes: Section<{ recent: DashboardNote[]; pinned: DashboardNote[] }>;
    myTags: Section<{ tags: (TagRef & { count: number })[] }>;
    charts: Section<{
      notesByType: Record<NoteType, number>;
      tasksByStatus: { open: number; completed: number };
      tasksCompletedPerDay: DayCount[];
    }>;
    people?: Section<{
      admins: number;
      members: number;
      owner: { id: number; name: string } | null;
      deactivated: number;
      teams: { id: number; name: string; memberCount: number }[];
      newest: { id: number; name: string; role: "admin" | "member"; isOwner: boolean; joinedAt: string }[];
    }>;
    invitations?: Section<{
      pending: number;
      expiringSoon: number;
      recent: { id: number; email: string; role: "admin" | "member"; team: { id: number; name: string } | null; expiresAt: string }[];
    }>;
    activity?: Section<{ latest: AuditEntry[]; perDay: DayCount[] }>;
    myInvitations?: Section<{ invitations: MyInvitation[] }>;
  };
};
