# Dashboard

`GET /api/workspaces/:workspaceId/dashboard` returns one workspace's dashboard for the caller,
built only from data that exists. Any member, Personal workspaces too; a non-member gets the
usual 404. The demo account keeps its demo dashboard (frontend only).

Files: `routes/dashboardRoutes.ts`, `controllers/dashboardController.ts`,
`services/dashboardService.ts`, `types/dashboardTypes.ts`, `validators/dashboardValidator.ts`;
frontend `dashboard/ServerDashboard.tsx`, `services/dashboardService.ts`,
`types/dashboardTypes.ts`.

## The privacy rule about counts

Every number is computed with the **caller's read rules**, exactly like the lists:

- notes: `readableNotesWhere(access)` (own notes, team notes of the caller's teams, any team
  note for workspace admins). Never another person's private note, not even for admins;
- tasks: `readableTasksWhere(access)`; a task whose note the caller can't read is shown with
  `noteHidden: true` and nothing about the note (no title, no id);
- tags: the caller's own only, counted on notes they can read now.

So a count can never reveal that something hidden exists: an admin's "notes" count is the number
of notes the admin can read, not the number of rows. A new section must follow the same rule:
start every query from `readableNotesWhere` / `readableTasksWhere` (or a policy for the data).

## Parameters

| Parameter | Meaning |
| --- | --- |
| `today` | The caller's date (YYYY-MM-DD), for overdue / due today and the 14-day series. Default: the server's UTC date. |
| `tzOffset` | The caller's `Date.getTimezoneOffset()` in minutes (-840 to 840), to put timestamps (completions, activity) on the caller's local days. Default 0. |

Anything else: 400.

## Response

```json
{ "today": "2026-12-05", "generatedAt": "...", "sections": { "overview": { "status": "ok", "data": { } }, ... } }
```

Each section is independent and runs in parallel (a fixed number of queries each, no N+1):

- `{ "status": "ok", "data": ... }`, or `"empty"` (the same data, nothing to show: zero counts,
  empty lists), or
- `{ "status": "error", "message": "This part of the dashboard couldn’t be loaded." }` when it
  failed. The others still answer; the log gets only the section's name.

A section the caller may not see is **left out** of `sections` (not an error).

## Sections

| Section | Who | Content and rule |
| --- | --- | --- |
| `overview` | everyone | Workspace name and type, the caller's role and `isOwner`, active members, teams, the caller's teams (name, team role, member count), readable notes (not archived) and readable open tasks. |
| `myTasks` | everyone | Tasks the caller is responsible for: **assigned to them, or created by them and assigned to nobody** (`myTasksWhere`; new tasks are unassigned by default). Counts: open, overdue, due today, due in the next 7 days (tomorrow to +7), completed in the last 7 days, and open tasks the caller created for someone else. The next 5 open tasks: overdue first, then by due date, no due date last, the same date by priority (task list items, with `noteHidden`). `getMyTaskSummary` in the task service. |
| `recentNotes` | everyone | The 5 most recently updated readable notes and up to 5 pinned ones (not archived): title, type, visibility, team, author, `updatedAt`, the caller's tags (`getTagsForNotes`). |
| `myTags` | everyone | The caller's 5 most used tags with how many readable notes carry them (as the Tags page counts); unused tags are left out. |
| `charts` | everyone | `notesByType` (readable, not archived; every type present), `tasksByStatus` (readable: open, completed), `tasksCompletedPerDay`: tasks the caller completed, last 14 days, oldest first, every day present (zero-filled). |
| `people` | admins of team workspaces | Admins and members (active accounts), the owner, deactivated members, members per team, the 5 newest members. |
| `invitations` | admins of team workspaces | Pending (not expired), expiring within 48 hours, the 5 newest pending: email, role, team, expiry. Through `listInvitations`; never tokens, hashes or links. |
| `activity` | admins of team workspaces | The 8 latest entries (`listWorkspaceAudit`: the Activity screen's display fields) and `perDay`: entries per local day, 14 days, zero-filled (counts only, the same actions as the Activity screen). |
| `myInvitations` | members of team workspaces | The caller's own pending invitations to **other** workspaces (`listMyInvitations`): workspace, inviter's first name, expiry. Accept and decline use `/api/invitations/:invitationId/accept` and `/decline`. |

Personal workspaces have only `overview`, `myTasks`, `recentNotes`, `myTags` and `charts`. The
admin check is `canViewWorkspaceInsights` (`accessPolicies.ts`).

## Limits, logs, audit

- 60 reads per minute per user (`dashboardReadLimiter`, its own count).
- No notification, no audit entry for reading it.
- Logs: only `Dashboard section failed: <section>`; never titles, names, emails or counts.

## Frontend

`ServerDashboard` (real accounts) shows cards for the sections present; each card has its own
loading, empty and error state, and an error's retry refetches the whole dashboard. It sends the
browser's date and time zone offset, refreshes on demand and when the tab comes back after more
than a minute. Charts are plain SVG/CSS (no chart library), each with a text summary and a data
table for screen readers. Completing a task uses the existing `PATCH /tasks/:taskId`
(optimistic, rolled back on error).

## Adding a section

1. Write `async function mySection(access, clock)` in `dashboardService.ts` returning plain data.
   Start every query from the read rules above; never count what the caller can't read.
2. Add it to `getDashboard` with `section("mySection", run, isEmpty)`; if it is for some people
   only, add `cond ? section(...) : null` with a policy from `accessPolicies.ts` (and a test
   that the others don't receive it).
3. Add its type to `Dashboard["sections"]` (optional if not everyone gets it), a card in the
   frontend, and a row above and in `ACCESS_RULES.md`.
4. Tests: its numbers against known data, the privacy cases, and that it is absent for people
   who may not see it.

## Later

- An index for the per-day series is not needed today (`audit_logs (workspace_id, created_at)`
  and `tasks (workspace_id, ...)` exist); revisit if workspaces grow very large.
- Caching per user for a few seconds if the dashboard becomes a hot path.
