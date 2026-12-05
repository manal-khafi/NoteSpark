import type { NoteType, TeamRole, Visibility, WorkspaceRole, WorkspaceType } from "@prisma/client";
import type { AuditLogItem } from "./auditTypes";
import type { MyInvitation } from "./notificationTypes";
import type { NoteTagSummary } from "./tagTypes";
import type { MyTaskSummary, TaskCounts } from "./taskTypes";

// GET /api/workspaces/:workspaceId/dashboard (see DASHBOARD.md).

export const DASHBOARD_DAYS = 14;
export const DASHBOARD_LIST_SIZE = 5;
export const DASHBOARD_ACTIVITY_SIZE = 8;
export const SECTION_ERROR = "This part of the dashboard couldn’t be loaded.";

// Every section stands alone: ok (with data), empty (data with nothing to show) or error (a
// generic message, never details). A section the caller may not see is left out of the response.
export type Section<T> = { status: "ok" | "empty"; data: T } | { status: "error"; message: string };

export type DayCount = { date: string; count: number };

export type Overview = {
  workspace: { id: number; name: string; type: WorkspaceType };
  role: WorkspaceRole;
  isOwner: boolean;
  memberCount: number;
  teamCount: number;
  myTeams: { id: number; name: string; role: TeamRole; memberCount: number }[];
  // Counted with the caller's read rules: never notes or tasks they can't read.
  readableNotes: number;
  readableOpenTasks: number;
};

export type DashboardNote = {
  id: number;
  title: string;
  noteType: NoteType;
  visibility: Visibility;
  team: { id: number; name: string } | null;
  author: { id: number; name: string };
  isPinned: boolean;
  updatedAt: Date;
  // The caller's own tags only.
  tags: NoteTagSummary[];
};

export type Charts = {
  notesByType: Record<NoteType, number>;
  tasksByStatus: Pick<TaskCounts, "open" | "completed">;
  // The last 14 days, oldest first, every day present (zero when nothing happened).
  tasksCompletedPerDay: DayCount[];
};

export type People = {
  admins: number;
  members: number;
  owner: { id: number; name: string } | null;
  deactivated: number;
  teams: { id: number; name: string; memberCount: number }[];
  newest: { id: number; name: string; role: WorkspaceRole; isOwner: boolean; joinedAt: Date }[];
};

export type Invitations = {
  pending: number;
  expiringSoon: number;
  recent: { id: number; email: string; role: WorkspaceRole; team: { id: number; name: string } | null; expiresAt: Date }[];
};

export type Activity = { latest: AuditLogItem[]; perDay: DayCount[] };

export type Dashboard = {
  today: string;
  generatedAt: string;
  sections: {
    overview: Section<Overview>;
    myTasks: Section<MyTaskSummary>;
    recentNotes: Section<{ recent: DashboardNote[]; pinned: DashboardNote[] }>;
    myTags: Section<{ tags: { id: number; name: string; color: string; count: number }[] }>;
    charts: Section<Charts>;
    // Admins of team workspaces only.
    people?: Section<People>;
    invitations?: Section<Invitations>;
    activity?: Section<Activity>;
    // Team workspaces only.
    myInvitations?: Section<{ invitations: MyInvitation[] }>;
  };
};
