import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prismaClient";
import { canEditNote } from "../policies/accessPolicies";
import { readableNotesWhere } from "./accessService";
import { findNoteIdsByTags, getTagsForNotes } from "./tagService";
import { addDays, comparePriority, dayDate, listTasksForRange, resolveToday } from "./taskService";
import type { WorkspaceAccess } from "../types/accessTypes";
import type { CalendarDayCount, CalendarEvent, CalendarNoteEvent, CalendarResponse, CalendarTaskEvent } from "../types/calendarTypes";
import { CALENDAR_MAX_EVENTS } from "../types/calendarTypes";
import type { CalendarQuery } from "../validators/calendarValidator";
import { FOLD_FROM, FOLD_TO, containsPattern } from "../utils/searchText";

// The calendar of one workspace (backend/CALENDAR.md). Read only, never audited, and nothing
// here logs titles or content. Tasks come from listTasksForRange, so the task read rules apply
// exactly; notes from readableNotesWhere. A fixed number of queries whatever the range:
// tasks (+1 for a search), notes (+1 for a search, +1 for a tag filter) and the caller's tags.

const folded = (column: string) => Prisma.sql`translate(lower(${Prisma.raw(column)}), ${FOLD_FROM}, ${FOLD_TO})`;
const dayOf = (date: Date) => date.toISOString().slice(0, 10);

const noteSelect = {
  id: true,
  userId: true,
  workspaceId: true,
  teamId: true,
  visibility: true,
  title: true,
  noteType: true,
  isPinned: true,
  isArchived: true,
  noteDate: true,
  team: { select: { id: true, name: true } },
  user: { select: { id: true, firstName: true, lastName: true } },
} as const;

async function calendarTasks(access: WorkspaceAccess, query: CalendarQuery, today: string): Promise<CalendarTaskEvent[]> {
  const tasks = await listTasksForRange(access, access.userId, query.from, query.to, {
    // The workspace's calendar: every task the caller can read, not only theirs.
    scope: "readable",
    status: query.taskStatus,
    ...(query.assignee !== "any" ? { assignee: query.assignee } : {}),
    ...(query.search ? { words: [query.search] } : {}),
    today,
    limit: CALENDAR_MAX_EVENTS + 1,
  });
  return tasks.map((task) => ({
    type: "task",
    id: task.id,
    title: task.title,
    date: task.dueDate!,
    status: task.status,
    column: task.column,
    priority: task.priority,
    repeat: task.repeat,
    isOverdue: task.isOverdue,
    subtasks: task.subtasks,
    assignee: task.assignee,
    sourceNote: task.sourceNote,
    noteHidden: task.noteHidden,
    canEdit: task.permissions.edit,
    canChangeDate: task.permissions.changeDueDate,
    canChangeStatus: task.permissions.changeStatus,
  }));
}

async function calendarNotes(access: WorkspaceAccess, query: CalendarQuery): Promise<CalendarNoteEvent[]> {
  const start = dayDate(query.from);
  const end = dayDate(addDays(query.to, 1));
  const where: Prisma.NoteWhereInput[] = [readableNotesWhere(access), { noteDate: { gte: start, lt: end } }];
  if (query.archived !== "all") where.push({ isArchived: query.archived === "true" });
  if (query.noteType) where.push({ noteType: query.noteType });
  const [tagged, matching] = await Promise.all([
    // The caller's own tags only (findNoteIdsByTags never matches someone else's).
    query.tags.tagIds.length
      ? findNoteIdsByTags(access.userId, access.workspaceId, query.tags.tagIds, query.tags.mode)
      : Promise.resolve(null),
    query.search
      ? prisma.$queryRaw<{ id: number }[]>`
          SELECT id FROM notes
          WHERE workspace_id = ${access.workspaceId} AND note_date >= ${start} AND note_date < ${end}
            AND ${folded("title")} LIKE ${containsPattern(query.search)}`
      : Promise.resolve(null),
  ]);
  if (tagged) where.push({ id: { in: tagged } });
  if (matching) where.push({ id: { in: matching.map((row) => row.id) } });
  const rows = await prisma.note.findMany({
    where: { AND: where },
    orderBy: [{ noteDate: "asc" }, { id: "asc" }],
    take: CALENDAR_MAX_EVENTS + 1,
    select: noteSelect,
  });
  const tags = await getTagsForNotes(access.userId, access.workspaceId, rows.map((row) => row.id));
  return rows.map((row) => ({
    type: "note",
    id: row.id,
    title: row.title,
    date: dayOf(row.noteDate),
    noteType: row.noteType,
    visibility: row.visibility,
    team: row.team,
    author: { id: row.user.id, name: `${row.user.firstName} ${row.user.lastName}`.trim() },
    isPinned: row.isPinned,
    isArchived: row.isArchived,
    tags: tags.get(row.id) ?? [],
    canEdit: canEditNote(access, row),
  }));
}

// Events sorted by date (on a day, tasks before notes, tasks by priority, then by id); at most CALENDAR_MAX_EVENTS.
export async function getCalendar(access: WorkspaceAccess, query: CalendarQuery): Promise<CalendarResponse> {
  const today = resolveToday(query.today);
  const [tasks, notes] = await Promise.all([
    query.include.has("tasks") ? calendarTasks(access, query, today) : Promise.resolve([]),
    query.include.has("notes") ? calendarNotes(access, query) : Promise.resolve([]),
  ]);
  const all: CalendarEvent[] = [...tasks, ...notes].sort(
    (a, b) =>
      (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) ||
      (a.type !== b.type ? (a.type === "task" ? -1 : 1) : 0) ||
      (a.type === "task" && b.type === "task" ? comparePriority(a.priority, b.priority) : 0) ||
      a.id - b.id,
  );
  const truncated = all.length > CALENDAR_MAX_EVENTS;
  const events = all.slice(0, CALENDAR_MAX_EVENTS);
  const counts: Record<string, CalendarDayCount> = {};
  for (const event of events) {
    const day = (counts[event.date] ??= { tasks: 0, notes: 0, total: 0 });
    if (event.type === "task") day.tasks += 1;
    else day.notes += 1;
    day.total += 1;
  }
  return { from: query.from, to: query.to, events, counts, truncated };
}
