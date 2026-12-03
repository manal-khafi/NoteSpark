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
| `entityType`, `entityId` | what it was about: `workspace`, `member`, `team`, `invitation`, `user` (later `note`, `task`, `tag`) |
| `metadata` | JSON: ids, names, roles, counts and flags, plus `actorName` and (if there is a target person) `targetUserId` and `targetName` |
| `createdAt` | when |

The app builds the sentence ("Sara changed Omar's role to Admin") from the action and the
metadata, in English, French or Arabic. No text is stored.

## Recording an action (for example from the notes and tasks module)

1. The names are already reserved in `AUDIT_ACTIONS` (`NOTE_*`, `TASK_*`, `TAG_*`); add one there
   if you need another.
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

## Retention

`scheduleAuditCleanup()` (started in `src/server.ts`) deletes entries older than 365 days at
startup and then every 24 hours (`setInterval(...).unref()`). Nothing else edits or deletes an
entry, except the database cascade when a workspace is deleted.
