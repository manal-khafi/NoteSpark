# Tasks

A task belongs to a workspace and can come from a note (and one of that note's takeaways) or
stand alone. Who can do what is in `ACCESS_RULES.md` (Tasks); this file covers the data, the
dates, the reminders and the helpers for later features.

| File | What it does |
| --- | --- |
| `src/routes/taskRoutes.ts` | the routes under `/api/workspaces/:workspaceId` |
| `src/controllers/taskController.ts` | reads the request, calls the service |
| `src/services/taskService.ts` | create, read, update, delete, list, the helpers, the due-soon job |
| `src/services/subtaskService.ts` | adding, changing and deleting checklist items |
| `src/validators/taskValidator.ts` | bodies and list filters (strict: unknown fields are refused) |
| `src/types/taskTypes.ts` | limits and response types |
| `src/policies/accessPolicies.ts` (Tasks) | `canReadTask`, `canEditTask`, `canAssignTask`, ... |
| `src/services/accessService.ts` | `readableTasksWhere`, `assertTaskAssignee` |
| `tests/taskRoutes.test.ts` | the routes, rules, lifecycle, notifications, audit and helpers |
| `tests/taskPriority.test.ts` | priorities: who sets them, filter, order, reminders, account data |
| `tests/subtasks.test.ts` | the checklist: permissions, limits, lifecycle, progress, account data |
| `src/utils/taskRepeat.ts` | the next date of a repeating task |
| `tests/taskRepeat.test.ts` | repeating tasks: dates, the next task, reopening, several people at once |
| `tests/taskBoard.test.ts` | every move between the board's columns, their order and pages |

## Data

- `workspaceId` (required), `noteId` and `takeawayId` (optional, `SET NULL` when the note or
  takeaway is deleted: the task stays), `createdById`, `assignedToId` (optional, `SET NULL`),
  `completedById` and `completedAt` (set and cleared by the server with the status).
- The due date is changed only through `PATCH /tasks/:taskId` (`canChangeTaskDueDate`, 403
  `TASK_DUE_DATE_FORBIDDEN`), also by the calendar's drag.
- `title` 1 to 200 characters, `description` up to 5,000, both plain text (the app shows them
  as text, never as HTML).
- `dueDate` is a **date without time** (Postgres `DATE`, sent as `YYYY-MM-DD`). A task due on
  March 18 is due on March 18 wherever the person is: nothing is converted between time zones.
- `priority`: `low`, `medium`, `high`, or null (none chosen; the default, also for tasks suggested by
  the AI and tasks made before priorities existed). Changed like the title (`canEditTask`). It
  notifies nobody and isn't in the audit log.
- `dueSoonNotifiedFor` (`DATE`): the due date the last reminder was sent for (see below).
- 500 open tasks per person per workspace (counted on the tasks they created; 409
  `TASK_LIMIT_REACHED`). Completed tasks don't count.

## Board: To do, Doing, Done

A task's column is never stored. `columnOf` works it out, and every task item has it as `column`:

| `column` | `status` | `startedAt` |
| --- | --- | --- |
| `todo` | `open` | null |
| `doing` | `open` | since when it is in Doing |
| `done` | `completed` | null (ignored if set) |

So **Doing is an open task**: reminders, overdue, counts, the calendar, the dashboard and the
500 open-task limit include it without a rule of their own.

- **Moving:** `PATCH /tasks/:taskId` with `{ "column": "todo" | "doing" | "done" }`
  (`canChangeTaskStatus`: the creator and the assignee). `column` and `status` together are
  refused (400). Moving to Done is completing, moving out of it is reopening. `/complete`,
  `/reopen` and `status` still work; reopening always goes to To do.
- **`startedAt`** is set when a task enters Doing and cleared when it leaves, also to Done. A move
  to the same column changes nothing. Clients can't send it.
- Moves between To do and Doing are not in the audit log and notify nobody.
- **Reading a column:** `GET /tasks?column=doing` with the usual filters (`status` is then
  ignored), and `total`, how many match. The app asks for `sort=dueDate` in To do and Doing (no
  due date last, then by priority, then oldest first) and `sort=completedAt` in Done (latest first). The order is
  automatic: there is no manual position.

## Checklist (subtasks)

A task can have a checklist, one level deep: `subtasks` rows with a `title`, `done` and `createdAt`,
in the order they were added. Nothing says who added or ticked an item.

| Route under `/tasks/:taskId` | Body |
| --- | --- |
| `POST /subtasks` | `{ title }` |
| `PATCH /subtasks/:subtaskId` | `{ title?, done? }` |
| `DELETE /subtasks/:subtaskId` | |

- Whoever reads the task reads the checklist; the creator and the assignee change it (`canEditTask`).
- Every change answers with the whole `checklist` as it is now. An item that is gone (or is another
  task's) is a 404 `SUBTASK_NOT_FOUND`: the app says so and loads the task again.
- Text is trimmed, on one line, 1 to 200 characters, and shown as plain text. Text with nothing
  visible is refused. 50 per task (409 `SUBTASK_LIMIT_REACHED`).
- Every task item has its progress, `subtasks: { done, total }`; the task itself and a note's tasks
  also have the `checklist`.
- It is independent of the status: a task can be completed with open items, ticking the last one
  doesn't complete it, and completing, reopening or reassigning changes no item.
- Changes notify nobody and aren't in the audit log. Subtasks aren't searched or sorted on, aren't
  sent to the AI, and don't count in the 500 open tasks, the reminders or the overdue counts.
- They are deleted with their task (database cascade).

## Repeating tasks

A task with a due date can repeat: `repeat` is `daily`, `weekly`, `monthly` or null (the default). The
creator and the assignee set, change and stop it (`canEditTask`). Without a date it is refused
(`TASK_REPEAT_NEEDS_DATE`), and so is setting it on a completed task (409 `TASK_REPEAT_COMPLETED`).

**Only the newest task of a series has a `repeat`.** Completing it, from any screen, creates the next
task in the same transaction and moves the repeat there. No job creates tasks, so there is never
more than one open task per series.

- **Date** (`nextRepeatDate`): the first date of the schedule after the due date and not before
  today (the caller's `today`, else the server's UTC date). Finishing early keeps the schedule;
  finishing late skips the missed dates. Dates have no time, so clock changes don't matter.
- **Month end:** `repeatDay` keeps the day asked for: 31 January, 28 (or 29) February, 31 March. A new
  due date, also by dragging in the calendar, is the new schedule and the new `repeatDay`.
- **Copied:** title, description, priority, assignee, note, takeaway, and the checklist unticked. Not
  the comments. It starts in To do. An assignee who can't be given tasks anymore is left out; if the
  creator left the workspace, the person who completed the task is the creator. The 500 open-task
  limit never stops it.
- **Notifications:** no `TASK_ASSIGNED`, only the usual due-soon reminder. Tasks of team notes get
  `TASK_CREATED` in the audit log.
- **No duplicates:** the completed task is locked, a second completion changes nothing, and
  `repeatedFromId` (the task it follows) is unique.
- **Reopening** removes the next task and takes the repeat back, if nobody has touched that one.
  `repeatUntouched` is true from its creation until any `PATCH` or any change to its checklist (add,
  tick, rename, delete); a comment keeps it too. Otherwise both stay, no longer linked, and only the
  next one repeats.
- **Deleting** the open task ends the series. Completed ones stay.
- `PATCH`, `/complete` and `/reopen` answer `{ task, series }`. `series` is null, or `{ event, task }`:
  `created` (the whole next task), `removed` or `kept` (its id and due date). The app says it in words.

A daily task of a note leaves one completed task a day there; the open ones come first in the
note's tasks and its export, which have at most 200.

## Order and priority

Everywhere tasks are listed by due date (the list, To do and Doing, My day, the dashboard, a note's
tasks, the calendar), tasks with the same due date go high, medium, low, none, then oldest first.
`sort=priority` is high first (none last), then by due date, then oldest first. `priority=` filters
by `high`, `medium`, `low` or `none`. The app repeats the board's order in
`frontend/src/tasks/boardOrder.ts`, to place a card before the server answers: change both together.

## "Today", overdue and due today

A date has no time zone, but "today" does. The list and the task endpoints (also completing and reopening) accept `today`
(`YYYY-MM-DD`, the caller's local date; the app always sends it). It must be within one day of
the server's UTC date (the widest gap between time zones), otherwise 400. Without it the server's
UTC date is used. A task is **overdue** when it is open and its due date is before today, and
**due today** when it is open and due today.

## Due-soon reminders (`TASK_DUE_SOON`)

`scheduleDueSoonReminders()` (started in `src/server.ts`) runs `sendDueSoonReminders()` at startup
and then every hour (`setInterval(...).unref()`).

- It reminds the assignee of every **open** task due **today or tomorrow, by the server's UTC
  date**. The server doesn't know each person's time zone, so "tomorrow" gives everyone at least
  several hours' notice: someone in UTC-10 gets the reminder in the afternoon of the day before,
  someone in UTC+14 on the morning of the due day at the latest.
- **Once per due date:** one `UPDATE ... RETURNING` claims the tasks and sets
  `dueSoonNotifiedFor` to the due date, so two runs or two servers can't send it twice. Changing
  the due date (or the assignee) clears the mark, so the new date gets its own reminder.
- Never to a deactivated account; never for a completed task (completing removes the reminder),
  never when there is no assignee. Personal workspaces get them too.
- The payload has the task id, a title snapshot, the workspace, the due date and the priority
  (the app says when it is high): never the note. The priority changes neither when a reminder is
  sent nor how many; changing it sends no new one.

## Notifications and audit

See `NOTIFICATIONS.md` (Tasks) and `AUDIT_LOG.md` (Tasks): `TASK_ASSIGNED` to a new assignee
(never to oneself), removed when the task is completed, deleted or reassigned away; audit
entries only for tasks of team notes. Notifications and the audit log never hold the
description, and logs never print titles, descriptions or names.

## Tasks from AI suggestions

The AI apply step (`AI.md`) creates the suggested tasks the person kept through
`createTaskIn(tx, access, input)`: every rule of `createTask` (note access, assignee, the 500
open-task limit, the `TASK_CREATED` audit entry for team notes) inside the apply transaction, so
one failing task saves nothing. After the commit, `finishCreatedTask` sends `TASK_ASSIGNED` as
usual. `createTask` itself is these two steps. A suggested task whose title (ignoring case and
spaces) matches a task already on the note is skipped.

## Helpers for the calendar and the dashboard

Both apply the read rules (`readableTasksWhere`), and hide notes the caller can't read exactly
as the API does (`sourceNote: null`, `noteHidden: true`).

```ts
import { getTaskCountsForUser, listTasksForRange } from "./services/taskService";

// Tasks due from `from` to `to` (YYYY-MM-DD, both included), soonest first, at most 1,000 by default (`filters.limit`, up to 5,000).
// filters.status: "open" | "completed" | "all" (default all).
// filters.scope: "involved" (default: tasks userId created or is assigned to) or "readable"
// (every task the caller can read; the calendar uses this, see CALENDAR.md).
// filters.assignee: "me" | "unassigned" | a member's id; filters.words: folded title words;
// filters.today: the caller's date for isOverdue.
const items = await listTasksForRange(access, access.userId, "2026-03-01", "2026-03-31", { status: "open" });

// { open, overdue, dueToday, completed } of the tasks assigned to userId that the caller can read.
const counts = await getTaskCountsForUser(access, access.userId, "2026-03-18");
```

For the dashboard (`DASHBOARD.md`): `myTasksWhere(access)` (tasks assigned to the caller, or
created by them and assigned to nobody, inside `readableTasksWhere`) and
`getMyTaskSummary(access, today)` (open, overdue, due today, due in the next 7 days, completed in
the last 7 days, open tasks created for others, and the next 5 open tasks, overdue first).

`access` comes from `workspaceAccessOf(req)` (or `loadWorkspaceAccess`). Pass the caller's own
date as `today` where you have it; the default is the server's UTC date.

## Lifecycle

| Event | Tasks |
| --- | --- |
| Note deleted | kept, without a note (and without the takeaway) |
| Takeaway deleted | kept, without the takeaway |
| Note made private / team deleted | kept with their assignee; people who can't read the note anymore see it hidden |
| Member leaves or is removed | their assigned tasks in that workspace become unassigned, in the same transaction; their task notifications there are removed; tasks they created stay |
| Account deactivated | keeps its tasks; shown as deactivated; can't be given new ones; no reminders |
| Account deleted | their assigned tasks become unassigned; tasks they created stay if someone else can read them, by "Deleted user", and are deleted otherwise (`ACCOUNT_DATA.md`) |
| Workspace deleted | its tasks are deleted |

Their comments: `COMMENTS.md`.

## Notes list

`GET /notes?taskStatus=open|completed|none` keeps notes with an open task, with tasks that are
all completed, or with no task, counting only the tasks the caller can read.
