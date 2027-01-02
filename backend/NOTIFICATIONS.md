# Notifications

In-app notifications only: the bell in the top bar and its list. No push, websockets or email.
The routes and the rules for each type are in `ACCESS_RULES.md` (Notifications).

## How they are stored

The `Notification` model has no type or JSON column, so (without a schema change):

| Column | Holds |
| --- | --- |
| `title` | the type, one of `NOTIFICATION_TYPES` in `src/types/notificationTypes.ts` |
| `message` | the payload as JSON: ids, names, roles and counts only |
| `noteId`, `taskId`, `commentId` | the note, task and comment a notification is about (deleted with them) |

Nothing translated is stored: the app turns the type and payload into English, French or
Arabic. A payload never holds an email address, a token or a link; `createNotification`
refuses one that looks like it.

Tags never produce notifications: they are personal and nobody else is told about them (see
`TAGS.md`).

## Creating a notification (for example from the tasks module)

1. Add the type to `NOTIFICATION_TYPES` and its payload to `NotificationPayloads` in
   `src/types/notificationTypes.ts` (`TASK_ASSIGNED` and `TASK_DUE_SOON` are already reserved).
2. After your transaction has succeeded, call it through `notifySafely`, so a failure is only
   logged and never fails the task action:

```ts
import { createNotification, notifySafely } from "./notificationService";
import { notificationRecipients } from "../policies/accessPolicies";

// Inside assignTask, after the transaction:
for (const userId of notificationRecipients([assigneeId], access.userId)) {
  await notifySafely(() =>
    createNotification({
      userId,
      type: "TASK_ASSIGNED",
      payload: { workspaceId, workspaceName, taskId: task.id, taskTitle: task.title, actorName },
      noteId: task.noteId,
      taskId: task.id,
    }),
  );
}
```

3. Never notify the person who did the action (`notificationRecipients` removes them), and
   nothing from a Personal workspace (`canNotifyAbout(workspace.type)`).
4. Add the text in `frontend/src/notificationText.ts` and the three locale files.

`createNotifications([...])` creates several at once (one insert).

## Tasks

- `TASK_ASSIGNED` goes to the new assignee when someone else creates a task for them or
  reassigns one to them (never when you assign yourself). Payload: `taskId`, a `taskTitle`
  snapshot, `workspaceId`, `workspaceName`, `assignerName` (addresses and links hidden). Only
  `taskId` is stored with it, never the note id, so an assignee who can't read the note learns
  nothing about it.
- `TASK_DUE_SOON` goes to the assignee of an open task due today or tomorrow, from the hourly
  job (`scheduleDueSoonReminders` in `taskService.ts`, started in `src/server.ts`). Payload:
  `taskId`, `taskTitle`, `workspaceId`, `workspaceName`, `dueDate`, `priority` (or null). It is sent once per due date
  (the task's `dueSoonNotifiedFor` column) and in Personal workspaces too: it is a reminder,
  not news about someone else. See `TASKS.md`.
- Both are removed when the task is completed or deleted, and the previous assignee's when it
  is reassigned or when they leave the workspace.

## Mentions

`COMMENT_MENTION` (`notifyMentioned`): payload `commentId`, `itemTitle`, `workspaceId`,
`workspaceName`, `actorName`, never the comment's text. A new one replaces the unread one about the
same note or task. It is left out of the list and the count while the person can't read the item
(`unreadableMentions`). See `COMMENTS.md`.

## Cleanup

`scheduleNotificationCleanup()` (started in `src/server.ts`) deletes read notifications older
than 90 days at startup and then every 24 hours (`setInterval(...).unref()`). Unread
notifications are kept whatever their age.

When someone deletes their account, their notifications are deleted and their name is replaced in
other people's. A new payload field that holds a person's name must be added to `NAME_FIELDS` in
`src/services/accountDeletionService.ts` (see `ACCOUNT_DATA.md`).
