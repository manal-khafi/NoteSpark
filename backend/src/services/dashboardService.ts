import { Prisma, type NoteType } from "@prisma/client";
import { prisma } from "../lib/prismaClient";
import { canViewWorkspaceInsights } from "../policies/accessPolicies";
import type { WorkspaceAccess } from "../types/accessTypes";
import type { AuthUser } from "../types/authTypes";
import { WORKSPACE_AUDIT_ACTIONS } from "../types/auditTypes";
import {
  DASHBOARD_ACTIVITY_SIZE,
  DASHBOARD_DAYS,
  DASHBOARD_LIST_SIZE,
  SECTION_ERROR,
  type Activity,
  type Charts,
  type Dashboard,
  type DashboardNote,
  type DayCount,
  type Invitations,
  type Overview,
  type People,
  type Section,
} from "../types/dashboardTypes";
import { NOTE_TYPES } from "../types/noteTypes";
import type { DashboardQuery } from "../validators/dashboardValidator";
import { readableNotesWhere, readableTasksWhere } from "./accessService";
import { listWorkspaceAudit } from "./auditService";
import { listInvitations, listMyInvitations } from "./invitationService";
import { getTagsForNotes } from "./tagService";
import { addDays, dayDate, getMyTaskSummary, resolveToday } from "./taskService";

// The dashboard (see DASHBOARD.md). Every number uses the caller's read rules: a note or task
// the caller can't read is never counted or listed. Each section runs on its own, in parallel;
// one that fails becomes { status: "error" } with a generic message and the others still
// answer. Nothing here logs titles, names or counts, and reading it is not audited.

const name = (user: { firstName: string; lastName: string }) => `${user.firstName} ${user.lastName}`.trim();

// Runs one section. `isEmpty` decides "empty" (the data is still sent, for zero counts).
async function section<T>(key: string, run: () => Promise<T>, isEmpty: (data: T) => boolean): Promise<Section<T>> {
  try {
    const data = await run();
    return { status: isEmpty(data) ? "empty" : "ok", data };
  } catch {
    // The section's name only: never the error (it could hold a query or data).
    console.error(`Dashboard section failed: ${key}`);
    return { status: "error", message: SECTION_ERROR };
  }
}

// ---------------------------------------------------------------------------
// Days: the last DASHBOARD_DAYS days in the caller's time zone, oldest first.

type Clock = { today: string; offset: number };

const lastDays = (today: string) => Array.from({ length: DASHBOARD_DAYS }, (_, i) => addDays(today, i - DASHBOARD_DAYS + 1));
// The first instant of a local day (getTimezoneOffset: UTC = local + offset).
const localMidnight = (day: string, offset: number) => new Date(dayDate(day).getTime() + offset * 60_000);
const localDay = (instant: Date, offset: number) => new Date(instant.getTime() - offset * 60_000).toISOString().slice(0, 10);

function zeroFilled(days: string[], counts: Map<string, number>): DayCount[] {
  return days.map((date) => ({ date, count: counts.get(date) ?? 0 }));
}

// ---------------------------------------------------------------------------
// Sections for everyone

async function overview(access: WorkspaceAccess): Promise<Overview> {
  const [workspace, memberCount, teamCount, myTeams, readableNotes, readableOpenTasks] = await Promise.all([
    prisma.workspace.findUniqueOrThrow({ where: { id: access.workspaceId }, select: { id: true, name: true, type: true } }),
    prisma.workspaceMember.count({ where: { workspaceId: access.workspaceId, user: { isActive: true } } }),
    prisma.team.count({ where: { workspaceId: access.workspaceId } }),
    prisma.team.findMany({
      where: { workspaceId: access.workspaceId, id: { in: access.teams.map((t) => t.teamId) } },
      select: { id: true, name: true, _count: { select: { members: true } } },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
    prisma.note.count({ where: { AND: [readableNotesWhere(access), { isArchived: false }] } }),
    prisma.task.count({ where: { AND: [readableTasksWhere(access), { status: "open" }] } }),
  ]);
  const roles = new Map(access.teams.map((t) => [t.teamId, t.role]));
  return {
    workspace,
    role: access.role,
    isOwner: access.isOwner,
    memberCount,
    teamCount,
    myTeams: myTeams.map((t) => ({ id: t.id, name: t.name, role: roles.get(t.id)!, memberCount: t._count.members })),
    readableNotes,
    readableOpenTasks,
  };
}

const noteSelect = {
  id: true,
  title: true,
  noteType: true,
  visibility: true,
  isPinned: true,
  updatedAt: true,
  team: { select: { id: true, name: true } },
  user: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.NoteSelect;

async function recentNotes(access: WorkspaceAccess) {
  const where = (extra: Prisma.NoteWhereInput) => ({ AND: [readableNotesWhere(access), { isArchived: false }, extra] });
  const order: Prisma.NoteOrderByWithRelationInput[] = [{ updatedAt: "desc" }, { id: "desc" }];
  const [recent, pinned] = await Promise.all([
    prisma.note.findMany({ where: where({}), orderBy: order, take: DASHBOARD_LIST_SIZE, select: noteSelect }),
    prisma.note.findMany({ where: where({ isPinned: true }), orderBy: order, take: DASHBOARD_LIST_SIZE, select: noteSelect }),
  ]);
  // One query for the caller's tags on every listed note.
  const tags = await getTagsForNotes(access.userId, access.workspaceId, [...recent, ...pinned].map((n) => n.id));
  const toNote = (row: (typeof recent)[number]): DashboardNote => ({
    id: row.id,
    title: row.title,
    noteType: row.noteType,
    visibility: row.visibility,
    team: row.team,
    author: { id: row.user.id, name: name(row.user) },
    isPinned: row.isPinned,
    updatedAt: row.updatedAt,
    tags: tags.get(row.id) ?? [],
  });
  return { recent: recent.map(toNote), pinned: pinned.map(toNote) };
}

// The caller's own tags, by how many notes they can read now carry them (as the Tags page).
async function myTags(access: WorkspaceAccess) {
  const rows = await prisma.tag.findMany({
    where: { workspaceId: access.workspaceId, userId: access.userId },
    select: { id: true, name: true, color: true, _count: { select: { notes: { where: { note: readableNotesWhere(access) } } } } },
  });
  const tags = rows
    .map((t) => ({ id: t.id, name: t.name, color: t.color, count: t._count.notes }))
    .filter((t) => t.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name) || a.id - b.id)
    .slice(0, DASHBOARD_LIST_SIZE);
  return { tags };
}

async function charts(access: WorkspaceAccess, clock: Clock): Promise<Charts> {
  const days = lastDays(clock.today);
  const [byType, byStatus, completed] = await Promise.all([
    prisma.note.groupBy({ by: ["noteType"], where: { AND: [readableNotesWhere(access), { isArchived: false }] }, _count: { _all: true } }),
    prisma.task.groupBy({ by: ["status"], where: readableTasksWhere(access), _count: { _all: true } }),
    // Tasks the caller completed (still readable), bucketed by their local day.
    prisma.task.findMany({
      where: {
        AND: [readableTasksWhere(access), { completedById: access.userId, status: "completed", completedAt: { gte: localMidnight(days[0], clock.offset) } }],
      },
      select: { completedAt: true },
      take: 10_000,
    }),
  ]);
  const notesByType = Object.fromEntries(NOTE_TYPES.map((type) => [type, 0])) as Record<NoteType, number>;
  for (const row of byType) notesByType[row.noteType] = row._count._all;
  const status = new Map(byStatus.map((row) => [row.status, row._count._all]));
  const perDay = new Map<string, number>();
  for (const { completedAt } of completed) {
    if (!completedAt) continue;
    const day = localDay(completedAt, clock.offset);
    perDay.set(day, (perDay.get(day) ?? 0) + 1);
  }
  return {
    notesByType,
    tasksByStatus: { open: status.get("open") ?? 0, completed: status.get("completed") ?? 0 },
    tasksCompletedPerDay: zeroFilled(days, perDay),
  };
}

// ---------------------------------------------------------------------------
// Admins of team workspaces (canViewWorkspaceInsights)

async function people(access: WorkspaceAccess): Promise<People> {
  const ws = access.workspaceId;
  const [byRole, owner, deactivated, teams, newest] = await Promise.all([
    prisma.workspaceMember.groupBy({ by: ["role"], where: { workspaceId: ws, user: { isActive: true } }, _count: { _all: true } }),
    prisma.workspaceMember.findFirst({ where: { workspaceId: ws, isOwner: true }, select: { user: { select: { id: true, firstName: true, lastName: true } } } }),
    prisma.workspaceMember.count({ where: { workspaceId: ws, user: { isActive: false } } }),
    prisma.team.findMany({
      where: { workspaceId: ws },
      select: { id: true, name: true, _count: { select: { members: true } } },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
    prisma.workspaceMember.findMany({
      where: { workspaceId: ws },
      orderBy: [{ joinedAt: "desc" }, { id: "desc" }],
      take: DASHBOARD_LIST_SIZE,
      select: { role: true, isOwner: true, joinedAt: true, user: { select: { id: true, firstName: true, lastName: true } } },
    }),
  ]);
  const roles = new Map(byRole.map((row) => [row.role, row._count._all]));
  return {
    admins: roles.get("admin") ?? 0,
    members: roles.get("member") ?? 0,
    owner: owner ? { id: owner.user.id, name: name(owner.user) } : null,
    deactivated,
    teams: teams.map((t) => ({ id: t.id, name: t.name, memberCount: t._count.members })),
    newest: newest.map((m) => ({ id: m.user.id, name: name(m.user), role: m.role, isOwner: m.isOwner, joinedAt: m.joinedAt })),
  };
}

// Reuses listInvitations (its own admin check; it never selects tokens or hashes).
async function invitations(access: WorkspaceAccess): Promise<Invitations> {
  const soon = Date.now() + 48 * 3_600_000;
  const pending = (await listInvitations(access)).filter((i) => i.status === "pending");
  return {
    pending: pending.length,
    expiringSoon: pending.filter((i) => i.expiresAt.getTime() <= soon).length,
    recent: pending.slice(0, DASHBOARD_LIST_SIZE).map((i) => ({
      id: i.id,
      email: i.email,
      role: i.workspaceRole,
      team: i.team ? { id: i.team.id, name: i.team.name } : null,
      expiresAt: i.expiresAt,
    })),
  };
}

async function activity(access: WorkspaceAccess, clock: Clock): Promise<Activity> {
  const days = lastDays(clock.today);
  const [latest, rows] = await Promise.all([
    listWorkspaceAudit(access.workspaceId, { action: null, actorId: null, from: null, to: null, limit: DASHBOARD_ACTIVITY_SIZE, cursor: null }),
    // Counts only, grouped by the caller's local day, over the same actions as the Activity screen.
    prisma.$queryRaw<{ day: string; count: number }[]>`
      SELECT to_char(created_at - make_interval(mins => ${clock.offset}::int), 'YYYY-MM-DD') AS day, count(*)::int AS count
      FROM audit_logs
      WHERE workspace_id = ${access.workspaceId}
        AND action = ANY(${[...WORKSPACE_AUDIT_ACTIONS]}::text[])
        AND created_at >= ${localMidnight(days[0], clock.offset)}
      GROUP BY day`,
  ]);
  return { latest: latest.entries, perDay: zeroFilled(days, new Map(rows.map((r) => [r.day, r.count]))) };
}

// The caller's own pending invitations to other workspaces (by their email; listMyInvitations).
async function myInvitations(user: AuthUser, workspaceId: number) {
  return { invitations: (await listMyInvitations(user)).filter((i) => i.workspaceId !== workspaceId) };
}

// ---------------------------------------------------------------------------

export async function getDashboard(access: WorkspaceAccess, user: AuthUser, query: DashboardQuery): Promise<Dashboard> {
  const clock: Clock = { today: resolveToday(query.today), offset: query.tzOffset ?? 0 };
  const team = access.type === "team";
  const admin = canViewWorkspaceInsights(access);
  const none = () => false;

  const [ov, tasks, notes, tags, ch, ppl, inv, act, mine] = await Promise.all([
    section("overview", () => overview(access), none),
    section("myTasks", () => getMyTaskSummary(access, clock.today, DASHBOARD_LIST_SIZE), (d) => Object.values(d.counts).every((n) => n === 0)),
    section("recentNotes", () => recentNotes(access), (d) => !d.recent.length && !d.pinned.length),
    section("myTags", () => myTags(access), (d) => !d.tags.length),
    section(
      "charts",
      () => charts(access, clock),
      (d) =>
        Object.values(d.notesByType).every((n) => n === 0) &&
        d.tasksByStatus.open + d.tasksByStatus.completed === 0 &&
        d.tasksCompletedPerDay.every((day) => day.count === 0),
    ),
    admin ? section("people", () => people(access), none) : null,
    admin ? section("invitations", () => invitations(access), (d) => d.pending === 0) : null,
    admin ? section("activity", () => activity(access, clock), (d) => !d.latest.length) : null,
    team ? section("myInvitations", () => myInvitations(user, access.workspaceId), (d) => !d.invitations.length) : null,
  ]);

  return {
    today: clock.today,
    generatedAt: new Date().toISOString(),
    sections: {
      overview: ov,
      myTasks: tasks,
      recentNotes: notes,
      myTags: tags,
      charts: ch,
      ...(ppl ? { people: ppl } : {}),
      ...(inv ? { invitations: inv } : {}),
      ...(act ? { activity: act } : {}),
      ...(mine ? { myInvitations: mine } : {}),
    },
  };
}
