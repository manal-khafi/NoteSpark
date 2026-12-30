# Audit log

An append-only record of who did what. Workspace admins see their team workspace's entries in
the Activity section; every user sees their own account events in Settings. The routes and the
list of actions are in `ACCESS_RULES.md` (Activity log).

## How it is stored

`AuditLog` (`audit_logs`):

| Column | Holds |
| --- | --- |
| `userId` | the actor (the person who did it); RESTRICT, so a user with entries can't be hard-deleted |
| `workspaceId` | the workspace, or null for account events (and for `WORKSPACE_DELETED`) |
| `action` | one of `AUDIT_ACTIONS` in `src/types/auditTypes.ts` |
| `entityType`, `entityId` | what it was about: `workspace`, `member`, `team`, `invitation`, `user`, `note`, `task` |
| `metadata` | JSON: ids, names, roles, counts and flags, plus `actorName` and (if there is a target person) `targetUserId` and `targetName` |
| `createdAt` | when |

The app builds the sentence ("Sara changed Omar's role to Admin") from the action and the
metadata, in English, French or Arabic. No text is stored.

## Recording an action (for example from the tasks module)

1. The names are already reserved in `AUDIT_ACTIONS` (`TASK_*`); add one there if you need
   another.
2. Call `record` **inside your transaction**, with its `tx`, after the change:

```ts
import { record } from "./auditService";

await prisma.$transaction(async (tx) => {
  const task = await tx.task.update({ where: { id }, data: { assignedToId } });
  await record(
    {
      workspaceId: access.workspaceId,
      actorId: access.userId,
      action: "TASK_ASSIGNED",
      entityType: "task",
      entityId: task.id,
      targetUserId: assignedToId, // the assignee's name is kept as a snapshot
      metadata: { taskTitle: task.title, noteId: task.noteId },
    },
    tx,
  );
});
```

3. Only record what really changed (not the same value set again).
4. Metadata: ids, names, roles, counts and flags. Never note or task content, emails, links,
   tokens or passwords: `record` refuses them and the transaction is rolled back. Keys ending in
   `Name` are names typed by people: addresses and links in them become `…`.
5. Add the sentence for each new action in `frontend/src/auditText.ts` and the three locale files.

Account events (no workspace) leave out `workspaceId`; they are shown to the user in Settings.

## Notes: team notes only

`noteService.ts` records `NOTE_CREATED`, `NOTE_DELETED` and `NOTE_VISIBILITY_CHANGED`
(`NOTE_RECORDED_ACTIONS`), and only when a **team** note is involved: creating a team note,
deleting one, and sharing a note with a team, moving it to another team or making a team note
private. A private note is never recorded, whatever happens to it, and edits, pins and archives
are never recorded. The metadata holds `noteId`, a `noteTitle` snapshot (passed through
`safeName`, so addresses and links become `…` and a title can never block a save), team ids
and names, and `fromVisibility` / `toVisibility`. **Never the content**, bullets or takeaways.
`NOTE_UPDATED`, `NOTE_SHARED`, `NOTE_ARCHIVED` and `NOTE_RESTORED` stay reserved and unused.
The entries are written in the note action's transaction, like every other entry.
Applying AI suggestions (`AI.md`) is an edit of bullets and takeaways, so it records nothing for
the note; the tasks it creates get their usual `TASK_CREATED` entries (team notes only).

## Tasks: team-note tasks only

`TASK_CREATED`, `TASK_ASSIGNED` (to someone or to nobody), `TASK_COMPLETED` and `TASK_DELETED`
are recorded inside the action's transaction **only when the task's source note is a team
note** at that moment. A task of a private note or a task without a note is never recorded:
admins must not learn about it. Metadata: `taskId`, a `taskTitle` snapshot (addresses and links
hidden), `noteId`, and the assignee as the target; never the description. Editing and
reopening are not recorded (`TASK_UPDATED`, `TASK_REOPENED` stay reserved). The Activity screen
filters them with the `tasks` category.

## Comments: only deleting someone else's

`NOTE_COMMENT_DELETED` and `TASK_COMMENT_DELETED`, on team notes and their tasks only: the title
snapshot and the comment's author as the target, never the text. See `COMMENTS.md`.

## Tags are never recorded

Tags are personal organisation data: each one belongs to one user, and workspace admins (who
read the Activity log) must never see them. So creating, renaming, recoloring or deleting a tag,
and putting tags on a note, write **no** audit entry. `TAG_CREATED`, `TAG_UPDATED` and
`TAG_DELETED` stay reserved in `AUDIT_ACTIONS` and are deliberately unused; don't call `record`
from `tagService.ts`. See `TAGS.md`.

## Retention

`scheduleAuditCleanup()` (started in `src/server.ts`) deletes entries older than 365 days at
startup and then every 24 hours (`setInterval(...).unref()`). Nothing else edits or deletes an
entry, except the database cascade when a workspace is deleted, and an account deletion, which
removes the person's name and address from entries and deletes their account events (see
`ACCOUNT_DATA.md`).
