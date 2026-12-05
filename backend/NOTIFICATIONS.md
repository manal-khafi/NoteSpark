# Notifications

In-app notifications only: the bell in the top bar and its list. No push, websockets or email.
The routes and the rules for each type are in `ACCESS_RULES.md` (Notifications).

## How they are stored

The `Notification` model has no type or JSON column, so (without a schema change):

| Column | Holds |
| --- | --- |
| `title` | the type, one of `NOTIFICATION_TYPES` in `src/types/notificationTypes.ts` |
| `message` | the payload as JSON: ids, names, roles and counts only |
| `noteId`, `taskId` | the note and task a task notification is about (deleted with them) |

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

## Cleanup

`scheduleNotificationCleanup()` (started in `src/server.ts`) deletes read notifications older
than 90 days at startup and then every 24 hours (`setInterval(...).unref()`). Unread
notifications are kept whatever their age.
