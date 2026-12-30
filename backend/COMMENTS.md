# Comments and mentions

On notes and tasks, in every workspace (in the Personal space without mentions). Rules:
`src/policies/accessPolicies.ts` (Comments); code: `src/services/commentService.ts`; tests:
`tests/comments.test.ts`.

## Who can do what

| Action | Who |
| --- | --- |
| Read, write | whoever can read the note (`canReadNote`) or the task (`canReadTask`) now; anyone else gets its usual 404 |
| Edit | the comment's author (403 `COMMENT_EDIT_FORBIDDEN`); shown as edited |
| Delete | its author; the note's author, or whoever may delete the task; workspace admins who can read the item (403 `COMMENT_DELETE_FORBIDDEN`) |

So a private note's comments are its author's only, never an admin's. The assignee of a private
note's task reads the task's comments, never the note's. Someone who loses access also loses their
own comments there.

## Routes

Under `/api/workspaces/:workspaceId/notes/:noteId` and `.../tasks/:taskId`:

| Route | |
| --- | --- |
| `GET /comments?before=` | the latest 50, oldest first, `total`, and `earlierCursor` for the page before |
| `GET /mentionable` | who the caller can mention: id and name |
| `POST /comments`, `PATCH /comments/:commentId` `{ body }` | |
| `DELETE /comments/:commentId` | |

120 reads and 20 writes a minute per user. 500 comments per note or task (409
`COMMENT_LIMIT_REACHED`), 2,000 characters and 10 people mentioned per comment.

## Data

`comments` has a `note_id` or a `task_id`: the database refuses both and neither (CHECK
`comments_one_parent`, only in the migration, Prisma can't express it). There is no workspace
column: it is the one of the note or task.

## Text

Plain text, stored as written (control characters and forced text direction removed) and shown as
text: no HTML, no links. Comments are never sent to the AI service, searched or logged.

## Mentions

- In the text a mention is `<@userId>`; the name is looked up when it is shown.
- Only active members who can read the note or task; checked again on saving (400
  `MENTION_NOT_ALLOWED`, the same for any id). On a task whose note the caller can't read: only its
  creator, its assignee and people who commented, so the list doesn't tell who can read the note.
- `COMMENT_MENTION`, in the app only, never by email: names, the title and ids, **never the text**.
  At most one unread per person and item. An edit notifies only the newly mentioned.
- Left out of the list and the unread count while the person can't read the item.

## When something changes

| Event | Comments |
| --- | --- |
| Note made private, or its team deleted | kept; only the note's author sees them |
| Note shared, or moved to another team | the team reads the earlier ones, also on the note's tasks. `PATCH /notes/:noteId` answers 409 `COMMENTS_WILL_BE_SHARED` with `comments` and **saves nothing**, until it is sent again with `confirmComments` at least that number |
| Task reassigned | the new assignee reads the earlier ones |
| Note or task deleted | deleted; a deleted note's tasks keep theirs |
| Someone leaves or is removed | kept with their name |
| Note duplicated | not copied |
| Account deleted | kept by "Deleted user" on what stays, deleted with the rest (`ACCOUNT_DATA.md`) |

The activity log records only deleting **someone else's** comment on a team note
(`NOTE_COMMENT_DELETED`) or a task of one (`TASK_COMMENT_DELETED`), without the text.
