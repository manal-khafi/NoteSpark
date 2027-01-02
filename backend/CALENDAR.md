# Calendar

The calendar of **one workspace**: tasks on their due dates and notes on their note dates, in
month, week and day views. It only reads: moving a task and creating from a day go through the
existing task and note endpoints. Who sees what is in `ACCESS_RULES.md` (Calendar).

| File | What it does |
| --- | --- |
| `src/routes/calendarRoutes.ts` | `GET /api/workspaces/:workspaceId/calendar` (any member) |
| `src/controllers/calendarController.ts` | validates the query, calls the service |
| `src/services/calendarService.ts` | tasks (through `listTasksForRange`) and notes (through `readableNotesWhere`) |
| `src/validators/calendarValidator.ts` | the query (strict: unknown parameters are refused) |
| `src/types/calendarTypes.ts` | event and response types, limits |
| `src/utils/calendarDate.ts` | `isCalendarDate` (shared with tasks and notes) |
| `tests/calendarRoutes.test.ts` | range, visibility, filters, permissions, counts, moving |
| frontend `src/calendar/` | the page, and `calendarDates.ts` (date math, with unit tests) |

## Dates

- A **task** is on its `dueDate` (a Postgres `DATE`). Tasks without a due date are never on the
  calendar (they are on the Tasks page).
- A **note** is on its `noteDate`: the day of the lecture or meeting. The column is a
  timestamp; the calendar uses its **UTC date**. `POST /notes` accepts `noteDate`
  (`YYYY-MM-DD`, stored as midnight UTC); the app sends the user's own date (today, or the day
  picked on the calendar). Left out, it is the server's now (notes created before this feature
  have their creation time). The note's detail returns `noteDate` as `YYYY-MM-DD`. It can't be
  changed after creation yet (see Extensions).
- `from` and `to` are days, both included, at most **62 days** apart (400
  `CALENDAR_RANGE_TOO_LARGE`), `from <= to`. The app asks for the visible days plus one week on
  each side (at most 56 days).
- `today` (optional, the caller's date, within a day of the server's) decides `isOverdue`.

## GET /calendar

`?from=2026-03-01&to=2026-03-31&include=tasks,notes&noteType=&tagIds=&tagMatch=&assignee=&taskStatus=&archived=&q=&today=`

| Parameter | Applies to | Values |
| --- | --- | --- |
| `include` | both | `tasks`, `notes` or `tasks,notes` (default) |
| `assignee` | tasks | `any` (default), `me`, `unassigned`, a member's id |
| `taskStatus` | tasks | `all` (default), `open`, `completed` |
| `noteType` | notes | `lecture`, `team_meeting`, `study_session`, `general` |
| `tagIds`, `tagMatch` | notes | the caller's own tags (`findNoteIdsByTags`), `any` (default) or `all`; someone else's tag id matches nothing |
| `archived` | notes | `false` (default), `true`, `all` |
| `q` | both | 2 to 100 characters, a plain substring of the title, ignoring case and accents (the search folding of `utils/searchText.ts`; `%` and `_` are plain text) |

Response:

```json
{
  "from": "2026-03-01",
  "to": "2026-03-31",
  "events": [
    { "type": "task", "id": 7, "title": "Prepare beta", "date": "2026-03-18", "status": "open", "column": "doing",
      "isOverdue": false, "assignee": { "id": 3, "name": "Mo Tester", "deactivated": false },
      "sourceNote": { "id": 12, "title": "Team plan", "visibility": "team" }, "noteHidden": false,
      "canEdit": true, "canChangeDate": true, "canChangeStatus": true },
    { "type": "note", "id": 12, "title": "Team plan", "date": "2026-03-18", "noteType": "lecture",
      "visibility": "team", "team": { "id": 2, "name": "Alpha" }, "author": { "id": 1, "name": "Ada Tester" },
      "isPinned": true, "isArchived": false, "tags": [], "canEdit": true }
  ],
  "counts": { "2026-03-18": { "tasks": 1, "notes": 1, "total": 2 } },
  "truncated": false
}
```

- **Events** are sorted by date, tasks before notes on the same day, tasks by priority (high
  first, none last), then by id. Task events have their `priority`, `repeat` and `subtasks` progress. A repeating
  task is shown on its current date only, never on future ones.
- **At most 1,000 events**: when more match, the first 1,000 by date are returned and
  `truncated` is true (the app says so and suggests narrowing the filters).
- **`counts`** counts the returned events per day (so it always matches `events`); the month
  view shows three events per day and "+N more" from it, without another request.
- **Permissions**: `canEdit` and `canChangeDate` come from `canEditTask` and
  `canChangeTaskDueDate` (the app only lets you drag when `canChangeDate` is true);
  `canChangeStatus` from `canChangeTaskStatus`; for notes `canEdit` from `canEditNote`.
- **Queries**: a fixed number whatever the range: the tasks (with people and notes), the notes
  (with author and team), the caller's tags on those notes, and one more for a search or a tag
  filter. No N+1.
- 60 requests a minute per user (`calendarReadLimiter`, its own count). Not audited, and nothing
  logs titles or content.

## Rules

- **Tasks** come from `listTasksForRange(access, userId, from, to, { scope: "readable", ... })`
  (`TASKS.md`), so the task read rule applies exactly: the creator, the assignee, and readers of
  the source note. A task whose note the caller can't read shows with `sourceNote: null` and
  `noteHidden: true`; nothing about the note is returned.
- **Notes** are only those of `readableNotesWhere(access)`: the author's own, and team notes for
  that team's members and the workspace admins. Another person's private note never appears.
- **Tags** are always the caller's own (`getTagsForNotes`, `findNoteIdsByTags`).

## Moving a task and creating from a day

- Dragging a task (or "Move to..." on its chip, or the date field of its side panel) sends the
  existing `PATCH /api/workspaces/:workspaceId/tasks/:taskId` with `{ "dueDate": "YYYY-MM-DD" }`.
  There is no other way to change a due date. Only the due date changes. Not allowed: 403
  `TASK_DUE_DATE_FORBIDDEN` (the creator and the assignee may; admins and others may not); not
  readable: 404.
- A click (or Enter) on a day offers "New task" (`POST /tasks` with `dueDate`) or "New note"
  (`POST /notes` with `noteDate`).

## Extensions (not built)

- **A calendar across workspaces**: call `getCalendar` for each workspace the user belongs to
  (each with its own `loadWorkspaceAccess`) and merge the events, adding the workspace to each.
  Keep the 62-day and 1,000-event limits per request.
- **Changing a note's date** after creation: add `noteDate` to `updateNoteSchema` (same check)
  and let notes be dragged (`canEditNote`).
- **Recurring events**, **external calendar sync** (iCal/CalDAV export), **time of day**: none
  of these exist; a note date and a due date are whole days.
- **An index** on `notes (workspace_id, note_date)` if workspaces grow very large (a schema
  change: today `(workspace_id, user_id)` is used).
