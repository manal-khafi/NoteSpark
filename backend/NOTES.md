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
| `src/services/noteService.ts` | create, read, update, delete, duplicate, list and search |
| `src/utils/searchText.ts` | search text folding (case, accents, Arabic marks), LIKE escaping, highlight positions and snippets |
| `tests/noteSearch.test.ts` | search tests |
| `src/types/noteTypes.ts` | limits and response types |
| `src/policies/accessPolicies.ts` | `canReadNote`, `canEditNote`, `canDeleteNote`, `canChangeNoteVisibility`, `canShareNoteWithTeam` |
| `src/services/accessService.ts` | `readableNotesWhere` (`canReadNote` as a database filter) |
| `tests/noteRoutes.test.ts` | |

| Frontend | |
| --- | --- |
| `src/services/noteService.ts`, `src/types/noteTypes.ts` | API calls and types |
| `src/notes/ServerNotes.tsx` | the Notes page for real accounts: list, filters, and the editor; keeps the search and filters per workspace in `sessionStorage` |
| `src/notes/NoteList.tsx`, `src/notes/NoteEditor.tsx`, `src/notes/ItemList.tsx` | the list (search bar, filters, highlights), the editor with autosave and conflicts, the bullets and takeaways lists |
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

## Search

`GET /api/workspaces/:workspaceId/notes?q=…` searches the notes of **one** workspace. It is
the list endpoint with one more filter, so everything else (filters, pagination, the item shape)
stays the same.

**What matches.** `q` is trimmed, runs of spaces become one, and it must be 2 to 100 characters
(at most 10 words). **Every word** must appear somewhere in the note: the title, the content
(`rawContent`), a bullet, a takeaway, or one of the **caller's own** tag names (never another
user's tags). Words match anywhere, also inside longer words ("plan" finds "planning").

**Case, accents and Arabic.** Both the note and the words are folded the same way before
comparing (`src/utils/searchText.ts`): lowercase, Latin accents removed ("é", "è", "ê" → "e",
"ç" → "c", so "ecole" finds "École" and "école" finds "Ecole"), and for Arabic the vowel marks
(tashkeel), the tatweel and the dagger alef removed, أ إ آ ٱ → ا, ى → ي, ة → ه. In SQL this is
`translate(lower(column), FROM, TO)`, which is built into Postgres: no extension, no migration,
no full-text language configuration (Postgres has none for Arabic). The JavaScript copy of the
same folding is used for the highlight positions; a test checks that both give the same result.
Two-letter ligatures (œ, æ, ß) are not expanded: "oeuvre" doesn't find "œuvre".

**Wildcards.** The words go into `LIKE '%word%'` as bound parameters, with `%`, `_` and `\`
escaped, so they are plain text: "100%" finds "100%" and nothing else.

**Visibility first.** Search never widens what the caller can see. `listNotes` first takes the
notes that pass `readableNotesWhere(access)` and every other filter (visibility, team, type,
author, dates, tags ANY/ALL, archived, pinned) and only then runs the text match **on those
ids**. A note the caller can't read is never even compared, so another user's private note
can't appear, not for an admin and not through a bullet, a takeaway or a tag.

**Order.** `sort` defaults to `relevance` with a search (and is refused without one): notes whose
title matches first, then content, then bullets and takeaways, then tags; ties by pinned first,
then the most recently updated, then id. The other sorts (`updatedAt`, `createdAt`, `title`)
still work with a search, pinned first as usual.

**Count.** Every page has `total`: how many notes match the filters and the search, over all
pages (the app shows it as the result count).

**Pagination.** The cursor stays an opaque base64url JSON with the same fields as the other sorts
(`s`, `o`, `p`, `v`, `id`) plus the rank (`r`) and a short hash of the search words (`h`): a
cursor from another search, sort or order is a 400 `Invalid cursor.`.

**Each result** also has `matchedIn` (`title`, `content`, `bullet`, `takeaway`, `tag`, in that
order), `titleMatches` (positions of every match in the title) and `snippet`: about 160
characters of **plain text** around the first match in the content, else the first matching
bullet, else the first matching takeaway (`null` when only the title or a tag matched), with
`start` and `length` of the first match and `ranges` of every match. Line breaks become spaces;
"…" marks a cut. The app highlights by splitting the text at these positions, never with HTML.

**Cost.** A fixed number of queries per page, whatever its size: the readable filtered ids, the
match (with the rank), then the page (notes, previews, the caller's tags, and the content and
first matching bullet and takeaway of the page's notes for the snippets). The match is a scan of
the readable notes of one workspace: fine for thousands of notes. If it becomes slow, the next
step is the `pg_trgm` extension with GIN indexes on the folded columns, and indexes on
`note_bullets.note_id` and `takeaways.note_id`: a migration, to agree on first.

**Limits and privacy.** 30 searches a minute per user, counted separately from the 120 plain
reads. Search terms, snippets and content are never logged and searches are not in the audit
log; no notifications.

**Later.**
- **Tasks:** when tasks exist, search can match task titles the same way: one more `EXISTS`
  in `fieldMatches` (rank after takeaways) and a `task` value in `matchedIn`. Tasks made from a
  takeaway can then link to the matched takeaway by its stable id.
- **AI:** AI-made bullets and takeaways are saved through `updateNote`, so they are searchable
  with nothing more to do. A "smart" search (meaning, not words) would be a separate endpoint
  that still starts from the readable ids, like this one.
- **Across workspaces:** not built. It would run the same search once per workspace the caller
  belongs to (each with its own `readableNotesWhere`) and merge the results by rank; the
  cursor would need the workspace id too.

## Hooks for later features

Search: see "Search" above.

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
