# Tags

Personal labels for notes. A tag belongs to **one user in one workspace** (Personal workspaces
included). Nobody else ever sees it: not other members, not workspace admins or team leads, and
not on a shared team note. A note's tags, as someone sees them, are only **their own** tags on
it. The routes and their rules are in `ACCESS_RULES.md` (Tags).

## How it is stored

| Model | Holds |
| --- | --- |
| `Tag` (`tags`) | `userId`, `workspaceId`, `name` (unique per workspace and user; the service also refuses the same name in another case), `color` (`VARCHAR(16)`, default `neutral`), `createdAt` |
| `NoteTag` (`note_tags`) | `(noteId, tagId)`. Deleting a tag or a note removes its links (`ON DELETE CASCADE`); deleting a tag never deletes notes |

- **Names:** trimmed, every run of spaces collapsed to one, 1 to 30 characters, no leading `#`.
- **Colors** (`TAG_COLORS` in `src/types/tagTypes.ts`, checked by Zod): `neutral`, `navy`,
  `teal`, `lightBlue`, `yellow`, `orange`.
- **Limits:** 100 tags per user per workspace (409 `TAG_LIMIT_REACHED`); 10 of a user's tags per
  note (each member has their own 10).
- Writing tags on a note only writes `note_tags`: the note and its `updatedAt` never change.
- **No audit log, no notifications, no logging.** Admins read the Activity log, so tag actions
  are never recorded (`TAG_*` stay reserved and unused, see `AUDIT_LOG.md`). Never log a tag
  name together with a user.

## Files

| Backend | |
| --- | --- |
| `src/routes/tagRoutes.ts` | `/api/workspaces/:workspaceId/tags...` and the note routes of the module: `PUT` / `POST /notes/:noteId/tags`, `POST /notes/:noteId/tags/suggest` |
| `src/controllers/tagController.ts`, `src/validators/tagValidator.ts`, `src/types/tagTypes.ts` | |
| `src/services/tagService.ts` | the routes' logic, and the helpers below |
| `src/services/tagSuggestionService.ts`, `src/utils/tagSuggestions.ts` | suggestions (below): the flow, and the word rules |
| `src/policies/accessPolicies.ts` | `canManageTag` (owner, own workspace), `canTagNote` (= `canReadNote`) |
| `src/services/accessService.ts` | `readableNotesWhere(access)`: `canReadNote` as a Prisma filter |
| `tests/tagRoutes.test.ts`, `tests/tagSuggestions.test.ts` | |

| Frontend | |
| --- | --- |
| `src/services/tagService.ts`, `src/types/tagTypes.ts` | API calls and types |
| `src/components/TagChip.tsx`, `src/components/TagPicker.tsx` | reusable, see below |
| `src/TagManager.tsx`, `src/tags.css` | the Tags page for real accounts (the demo keeps its own page in `App.tsx`) |

## Suggestions

"Suggest tags" under a note's tags (`frontend/src/notes/TagSuggestionsBox.tsx`) calls
`POST /notes/:noteId/tags/suggest { allowExternal? }`. It **saves nothing**: the person ticks the ones
they want, and each is added with the usual `POST /notes/:noteId/tags`.

- **Order:** the caller's existing tags written in the title or text, then at most 2 new names, 5 in
  all. Tags already on the note are left out, and a new name that is one of the caller's tags in
  another form (capitals, accents, Arabic article, simple plural) becomes that tag.
- **Words, not meaning:** "budget" never suggests a "Finance" tag. New names are words of the title or
  words written at least twice, without common words, template headings, links and addresses.
- **AI level** (AI.md): `off` is 403 `AI_OFF`; `local` uses only the rules in the backend (nothing is
  sent, not even to the AI service); `external`, after the notice, asks the external model for new
  names. It gets the title and the first 20,000 characters, **never the person's tags**.
- **The external answer is untrusted:** only an array of names is read, each checked by `cleanTagName`
  (the tag rules, plus letters, digits and a few signs only, 3 words at most). Anything else is ignored,
  and with nothing usable left the built-in rules answer (`fallbackUsed`).
- **Nothing to suggest:** fewer than 5 words (`too_short`), 10 tags already (`full`) or no idea
  (`none`), with an empty list. The first two never call any AI. With 100 tags, no new name.
- Only for people who can **edit** the note, like all AI on a note. 10 requests a minute per person.
- Dismissed suggestions are not remembered. Nothing is logged or audited.

## For the notes module

The notes API (`noteService.ts`, see `NOTES.md`) uses these instead of querying tags itself:
the list filter and the tags on each note.

### Helpers (`src/services/tagService.ts`)

```ts
getTagsForNotes(userId, workspaceId, noteIds): Promise<Map<number, NoteTagSummary[]>>
findNoteIdsByTags(userId, workspaceId, tagIds, mode: "any" | "all"): Promise<number[]>
```

- `getTagsForNotes`: the caller's tags on each note, in **one query**. Every id asked for is in
  the map (`[]` when the caller has no tag on it). Sorted by name.
- `findNoteIdsByTags`: ids of the notes carrying ANY (at least one) or ALL of the tags. A tag id
  that isn't the caller's in this workspace never matches (ignored with ANY; nothing matches
  with ALL). An empty `tagIds` gives `[]`, so only call it when there is a filter.
- Both only ever use the caller's own tags. **Neither checks whether the caller can read the
  notes.** They must always be combined with the notes service's visibility filter, such as
  `readableNotesWhere(access)`, or they could reveal note ids. Always pass the ids from the
  session (`access.userId`, `access.workspaceId`), never from the request.
- `tagFilterQuery` (`src/validators/tagValidator.ts`) parses `?tagId=3` or
  `?tagIds=3,5&tagMatch=all` into `{ tagIds, mode }` (`tagIds: []` when there is no filter).

### Example: the notes list (simplified; the real one is `listNotes` in `noteService.ts`)

```ts
import { readableNotesWhere } from "./accessService";
import { findNoteIdsByTags, getTagsForNotes } from "./tagService";
import { tagFilterQuery } from "../validators/tagValidator";

export async function listNotes(access: WorkspaceAccess, rawQuery: unknown) {
  const query = tagFilterQuery.safeParse(rawQuery);
  if (!query.success) throw new HttpError(400, query.error.issues[0]?.message ?? "Invalid request.");
  const { tagIds, mode } = query.data;

  // 1. Visibility first, always (the tag helpers don't check it).
  const where: Prisma.NoteWhereInput[] = [readableNotesWhere(access)];
  // 2. Then the tag filter, from the caller's own tags only.
  if (tagIds.length) {
    const ids = await findNoteIdsByTags(access.userId, access.workspaceId, tagIds, mode);
    where.push({ id: { in: ids } });
  }
  const notes = await prisma.note.findMany({ where: { AND: where }, orderBy: { noteDate: "desc" } });

  // 3. The caller's tags on each note (never anyone else's).
  const tags = await getTagsForNotes(access.userId, access.workspaceId, notes.map((n) => n.id));
  return notes.map((note) => ({ ...note, tags: tags.get(note.id) ?? [] }));
}
```

For one note (`GET /notes/:noteId`): `assertCanReadNote` first, then
`(await getTagsForNotes(access.userId, access.workspaceId, [note.id])).get(note.id)`.

Nothing to do when a note is deleted (the links go with it). When a note becomes private or
leaves a team, other people's links stay in the database but stop showing: they can no longer
read the note, so it leaves their lists and their counts, and they can't change their tags on it.

### Tag routes the notes screens call

| Route | Body | Response |
| --- | --- | --- |
| `GET /api/workspaces/:workspaceId/tags` | | `{ tags: [{ id, name, color, noteCount, createdAt }], limits: { tagsPerWorkspace, tagsPerNote } }` |
| `PUT /api/workspaces/:workspaceId/notes/:noteId/tags` | `{ tagIds: number[] }` (the full list, max 10) | `{ tags: [{ id, name, color }] }` |
| `POST /api/workspaces/:workspaceId/notes/:noteId/tags` | `{ name, color? }` | 201 (created) or 200: `{ tag, created, tags }` |

### Frontend components

`TagChip`: one tag as a chip (a colored dot and the name as text). With `onRemove` it gets an x
button labelled "Remove {name} tag".

```tsx
<TagChip tag={tag} />
<TagChip tag={tag} onRemove={() => remove(tag)} />
```

`TagPicker`: the chips plus an input with autocomplete from the user's tags (an ARIA combobox).
Enter or a comma adds the highlighted suggestion or the typed name (an existing tag in any case,
or "Create “name”"). x or Backspace in the empty input removes a tag. Up and down arrows move in
the list and Escape closes it. It stops at `max` (default 10) with a message, and announces
additions and removals to screen readers. The parent saves; if `onAdd` or `onRemove` throws, the
typed text stays.

```tsx
const [noteTags, setNoteTags] = useState<TagRef[]>(note.tags);
const [error, setError] = useState("");

<TagPicker
  label={tr("Tags")}
  options={myTags}            // from tagService.listTags(workspaceId)
  value={noteTags}
  error={error}               // a translation key; tagService.tagErrorMessage(e) gives one
  onAdd={async ({ tag, name }) => {
    try {
      const res = await tagService.attachTagByName(workspaceId, note.id, tag?.name ?? name);
      setNoteTags(res.tags);
      if (res.created) await reloadMyTags();
    } catch (e) {
      setError(tagService.tagErrorMessage(e));
      throw e;                // keeps the typed text
    }
  }}
  onRemove={async (tag) => {
    const ids = noteTags.filter((t) => t.id !== tag.id).map((t) => t.id);
    setNoteTags(await tagService.setNoteTags(workspaceId, note.id, ids));
  }}
/>
```

On note cards, show `note.tags.map((tag) => <TagChip key={tag.id} tag={tag} />)`. For a notes
list filter, send `tagIds` (comma-separated) and `tagMatch=any|all` to the notes list endpoint.
For now, the picker can be tried in the "Try the tag picker" panel on the Tags page.
