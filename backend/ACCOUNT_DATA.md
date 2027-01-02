# Data export and account deletion

Settings > Account. Both ask for the identity again (`src/services/identityService.ts`): the
password (400 `PASSWORD_INCORRECT`) or, for an account without one, a Google sign-in from the
last 10 minutes (400 `GOOGLE_REAUTH_REQUIRED`) with the connected Google account (400
`GOOGLE_ACCOUNT_MISMATCH`). With two-factor on, also a `code` (see `TWO_FACTOR.md`). Each is limited to 5 tries per 15 minutes per user.

## Export (`POST /api/users/me/export`)

One JSON file, `notespark-export-YYYY-MM-DD.json` (`format`, `version`, `exportedAt`), never
cached and sent in pieces (`src/services/accountExportService.ts`).

| Section | Holds |
| --- | --- |
| `profile` | names, email, photo link, language, AI level, sign-up and verification dates, whether a password and Google are connected, two-factor on or off, since when, recovery codes left |
| `workspaces` | the ones they are in: name, description, type, role, owner or not, join date, their teams |
| `notes` | every note they wrote, also archived, shared, or in workspaces they left: full text, bullets, takeaways, their tags, team, dates |
| `tasks` | the ones they created; and those assigned to or completed by them, in workspaces they are still in and while they can read them; each with its checklist and how it repeats |
| `comments` | every comment they wrote: text (people mentioned as "@member"), on a note or a task, workspace, dates; the title only while they can still read the item. Other people's comments only as a number, `commentsByOthers`, on their notes and tasks |
| `tags` | name, colour, their own notes they are on; other people's notes only as a number |
| `invitationsSent`, `invitationsReceived`, `notifications`, `activity` | type or status, workspace, dates |

**Not in it:** other people's notes, comments, names or addresses (unless the user typed them in their own
text, which is exported unchanged), password hashes, Google ids, tokens, two-factor secrets and codes.

## Deletion (`POST /api/users/me/delete`)

Body: `confirm` (exactly `DELETE`, in every language) and the `password` or Google `credential`.
Immediate, permanent, and one transaction: all of it or nothing
(`src/services/accountDeletionService.ts`). `GET /api/users/me/deletion-preview` returns what it
would do, for the dialog. The confirmation email is sent afterwards; if it fails, nothing changes.

| What | Happens |
| --- | --- |
| Personal workspace | deleted with everything in it |
| Team workspace they own, with other members (active or deactivated) | the deletion is **refused**, 409 `OWNERSHIP_TRANSFER_REQUIRED` with the `workspaces`: transfer ownership or remove the members first |
| Team workspace they own, nobody else in it | deleted with everything, also former members' notes (the dialog names it and counts them) |
| Other workspaces | they leave them and their teams |
| Private notes (also in workspaces they left) | deleted |
| Team notes | kept, by "Deleted user"; their AI level still applies |
| Tasks they created | kept if someone else can read them (another assignee, a team note, someone else's note), by "Deleted user"; deleted otherwise. Their checklists go or stay with them |
| Tasks assigned to them | unassigned |
| Tasks they completed | kept, completed by "Deleted user" |
| Their comments | kept by "Deleted user" on notes and tasks that stay; deleted with the others |
| Other people's notes | not changed; their tags on them are deleted |
| Invitations | to their address: deleted. Pending ones they sent: cancelled. Older ones: kept, without their name |
| Their notifications, tokens, sessions | deleted, ended |
| Two-factor secret, recovery codes, reset request | deleted. Signing up again starts without two-factor |
| Their name in other people's notifications | replaced, see below |
| Activity log | entries stay for their 365 days, without their name or address; their account events are deleted |
| The `users` row | kept without personal data (`Deleted user`, `deleted-<id>@deleted.invalid`, `deletedAt`), because kept notes, tasks and entries point to it |
| `ACCOUNT_DELETED` | one nameless entry, kept 365 days, shown nowhere |

The address can be used to sign up again: a new account, with no link to the old one.

Later: deleting a team also **deletes** its notes by deleted authors (they can't go back to
being private; admins get `deletedAuthorNotes` in the team list and a warning first). When a
task's creator is deleted, its assignee and its note's author can delete it. A daily cleanup
(`scheduleLeftoverCleanup`) removes private notes and tasks of deleted accounts nobody can read.

### Names in notifications

A notification keeps a copy of the name and, except `MEMBER_JOINED`, no id. The name fields
(`actorName`, `assignerName`, `inviterName`, `memberName`, `inviteeName`) are replaced only when
the **whole field** equals the user's whole name (current, or an earlier one from the activity
log), in a workspace they belonged to. Titles and workspace or team names are never searched, so
"Al" doesn't touch "Alice" or "Call Al". Limit: a notification caused by someone with exactly the
same full name in the same workspace also becomes "Deleted user"; nothing else of theirs changes.

### What it can't reach

- Their name typed inside kept notes, titles, tasks and comments (a mention does become "Deleted user").
- Emails already sent, and text already sent to an external AI provider.
- Database backups, until they expire. **After restoring a backup, delete again the accounts
  that were deleted since it was made.**
