# Notes

A note belongs to one workspace and has one author. It is **private** (its author only) or
shared with **one team** of the workspace (the author, that team's members and the workspace
admins). In a Personal workspace notes are always private. The routes and who may do what are
in `ACCESS_RULES.md` (Notes); this file is about how it works and how later features plug in.

## Files

| Backend | |
| --- | --- |
| `src/routes/noteRoutes.ts`, `src/controllers/noteController.ts` | `/api/workspaces/:workspaceId/notes...` |
| `src/validators/noteValidator.ts` | Zod: bodies (strict, so `authorId`, `workspaceId` or timestamps are refused) and the list query |
| `src/services/noteService.ts` | create, read, update, delete, duplicate, list |
| `src/types/noteTypes.ts` | limits and response types |
| `src/policies/accessPolicies.ts` | `canReadNote`, `canEditNote`, `canDeleteNote`, `canChangeNoteVisibility`, `canShareNoteWithTeam` |
| `src/services/accessService.ts` | `readableNotesWhere` (`canReadNote` as a database filter) |
| `tests/noteRoutes.test.ts` | |

| Frontend | |
| --- | --- |
| `src/services/noteService.ts`, `src/types/noteTypes.ts` | API calls and types |
| `src/notes/ServerNotes.tsx` | the Notes page for real accounts: list, filters, and the editor |
| `src/notes/NoteList.tsx`, `src/notes/NoteEditor.tsx`, `src/notes/ItemList.tsx` | the list, the editor with autosave and conflicts, the bullets and takeaways lists |
| `src/notes.css` | styles |

The demo account keeps its own notes and editor in `App.tsx`.

## Data

| Model | |
| --- | --- |
| `Note` | `title` (1 to 200 characters, one line), `noteType` (`lecture`, `team_meeting`, `study_session`, `general`), `rawContent` (up to 100,000 characters), `visibility` + `teamId`, `isPinned`, `isArchived`, `userId` (author), `workspaceId`, `createdAt`, `updatedAt` |
| `NoteBullet`, `Takeaway` | `content` (1 to 1,000 characters) and `position` (0, 1, 2...). Up to 200 bullets and 50 takeaways per note |
| `NoteTag` | the personal tags (see `TAGS.md`) |

- **Plain text only.** Text is stored as typed (trimmed), never as HTML and never sanitised
  into something else; the app always renders it as text (React text nodes, no
  `dangerouslySetInnerHTML`). NUL characters are refused (Postgres can't store them).
- **Bullets and takeaways** are replaced as a whole list when sent (`PATCH { bullets: [...] }`),
  in the order given. Each item is a string (a new item) or `{ id, content }` to keep an
  existing item's id; items left out are deleted. Ids therefore stay stable while people edit
  and reorder, which later features rely on (see Tasks below).
- **`updatedAt`** moves on every save, also when only bullets or takeaways changed, so
  `expectedUpdatedAt` catches every concurrent change. Tags never change the note.
- `isPinned` and `isArchived` belong to the note, so everyone who can read it sees the same
  state; only editors (`canEditNote`) change them.
- Deleting is a hard delete: bullets, takeaways, tag links, tasks and their notifications go
  with the note (database cascade).

## Saving and conflicts

The editor autosaves about 2 seconds after the last change, sending only the changed fields and
`expectedUpdatedAt` (the `updatedAt` of the version it last loaded or saved). The server locks
the note row, compares, and answers **409 `NOTE_CONFLICT`** with the current `updatedAt` when
someone else saved in between; nothing is written. The editor then offers "Reload their
version" or "Keep mine" (which saves again over theirs with the new `updatedAt`).

## Audit log

Team notes only: `NOTE_CREATED`, `NOTE_DELETED`, `NOTE_VISIBILITY_CHANGED`, with ids and a
title snapshot, never content. Private notes are never recorded. No notifications. Nothing in
the notes code logs titles, content or tags. See `AUDIT_LOG.md`.

## Hooks for later features

### AI: filling bullets and takeaways from `rawContent`

The AI service should be a separate module (`aiService.ts`) that never writes notes itself:

1. Load the note with the caller's access: `assertCanEditNote(access, noteId)` (only editors
   may replace the structure), then read `rawContent`.
2. Generate the lists, then save them through the normal update so every rule applies:
   ```ts
   await updateNote(access, noteId, {
     bullets: generated.bullets,          // strings: new items, replacing the old list
     takeaways: generated.takeaways,
     expectedUpdatedAt: note.updatedAt.toISOString(), // don't overwrite a concurrent edit
   });
   ```
   The same limits apply (200 bullets, 50 takeaways, 1,000 characters each); trim or cut the
   generated lists to fit. `rawContent` is never changed by the AI ("your original is always
   kept").
3. Never send note content to logs or to the audit log. The editor already has a place for
   it: the "A little more clarity" panel, which can show a "Structure with AI" button again.

### Search: extending the list filter

`listNotes` builds an array of `Prisma.NoteWhereInput` conditions, always starting with
`readableNotesWhere(access)`. Search adds one more condition, so the visibility rule and every
other filter keep working together:

```ts
// noteValidator.ts: q: z.string().trim().min(2).max(200).optional()
if (query.q) {
  const ids = await searchNoteIds(access, query.q); // full-text index, readable notes only
  where.push({ id: { in: ids } });
}
```

Keep the cursor pagination as it is; if search needs relevance ordering, add it as a new `sort`
value with its own cursor field. The tag filter works the same way (`findNoteIdsByTags` gives
ids, `readableNotesWhere` keeps them visible).

### Tasks: linking to takeaways

`Task` links to a note today (`noteId`). Takeaway ids are stable (see Data above), so the tasks
module can add an optional `takeawayId` to `Task` (a schema change, with `onDelete: SetNull` so
deleting a takeaway keeps the task). When creating a task from a takeaway, check that the
takeaway belongs to the task's note and use `assertCanCreateTask` (already in
`accessService.ts`). The editor's "Next steps" section is where the tasks list goes.

### Other

- **Calendar:** `noteDate` exists in the schema but the API doesn't expose it yet; add it to
  the validator and the responses when the calendar needs it.
- **Exports:** use `getNote` (it applies the read rule) and render the text as plain text.
