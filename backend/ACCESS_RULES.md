# Access rules

Who can do what in a workspace. The rules live in `src/policies/accessPolicies.ts` (pure
functions) and are enforced by `src/middlewares/accessMiddleware.ts` and the helpers in
`src/services/accessService.ts`. Tests: `tests/accessPolicies.test.ts`, `tests/accessRoutes.test.ts`,
`tests/workspaceRoutes.test.ts`, `tests/memberRoutes.test.ts`, `tests/teamRoutes.test.ts` and
`tests/invitationRoutes.test.ts`, `tests/tagRoutes.test.ts`, `tests/noteRoutes.test.ts`, `tests/taskRoutes.test.ts` and `tests/calendarRoutes.test.ts`. Routes: `src/routes/workspaceRoutes.ts`, `src/routes/memberRoutes.ts`,
`src/routes/teamRoutes.ts`, `src/routes/invitationRoutes.ts`, `src/routes/tagRoutes.ts`, `src/routes/noteRoutes.ts`, `src/routes/taskRoutes.ts` and `src/routes/calendarRoutes.ts`.

## Roles

| Role | Where it comes from |
| --- | --- |
| Workspace **admin** / **member** | `WorkspaceMember.role` |
| Workspace **owner** | `WorkspaceMember.isOwner` (always an admin) |
| Team **lead** / **member** | `TeamMember.role` |

A **personal** workspace has exactly one member, its owner (an admin). It has no member management, no teams and no invitations.
Every user has exactly one, created with their account; no route creates another. It can never
be renamed, edited or deleted.

## Workspace

| Action | Member | Team lead | Admin | Owner | Personal workspace |
| --- | --- | --- | --- | --- | --- |
| Open the workspace (`/access`) | ✅ | ✅ | ✅ | ✅ | ✅ owner |
| Manage members (`canManageMembers`, `manageMembers` in `/access`) | ❌ | ❌ | ✅ | ✅ | ❌ no other members |
| Change a member's role / remove a member | ❌ | ❌ | ✅ never the owner | ✅ never the owner | — |
| Manage teams | ❌ | ❌ | ✅ | ✅ | ❌ |
| Invite people | ❌ | ❌ | ✅ | ✅ | ❌ |
| Workspace settings | ❌ | ❌ | ✅ | ✅ | ✅ owner |
| View the activity log (`GET /:workspaceId/audit-logs`, `canViewAuditLog`) | ❌ 403 | ❌ 403 | ✅ | ✅ | ❌ 404 (no activity log) |
| Create a workspace (`POST /api/workspaces`) | any logged-in user: always a **team** workspace, the caller becomes owner and admin | | | | ❌ never personal |
| List workspaces (`GET /api/workspaces`) | the caller's own memberships only | | | | ✅ listed first |
| View a workspace (`GET /:workspaceId`) | ✅ | ✅ | ✅ | ✅ | ✅ owner |
| Edit name and description (`PATCH /:workspaceId`, `canUpdateWorkspace`) | ❌ | ❌ | ✅ | ✅ | ❌ 403 `Your Personal space can’t be renamed or edited.` |
| Delete the workspace and everything in it (`DELETE /:workspaceId`, `canDeleteWorkspace`) | ❌ | ❌ | ❌ | ✅ with the exact name | ❌ 403 `Your Personal space can’t be deleted.` |

The owner can never be demoted or removed.

## Members (`/api/workspaces/:workspaceId/...`, team workspaces only)

| Action | Policy | Member | Team lead | Admin | Owner | Personal workspace |
| --- | --- | --- | --- | --- | --- | --- |
| List members (`GET /members`) | `canViewMembers` | ✅ no emails | ✅ no emails | ✅ with emails | ✅ with emails | ❌ 403 |
| Change a member's role (`PATCH /members/:userId`, admin or member) | `canChangeMemberRole` | ❌ | ❌ | ✅ not the owner, not themselves | ✅ not themselves | ❌ 403 |
| Remove a member (`DELETE /members/:userId`) | `canRemoveMember` | ❌ | ❌ | ✅ not the owner, not themselves | ✅ not themselves | ❌ 403 |
| Leave (`POST /leave`) | `canLeaveWorkspace` | ✅ | ✅ | ✅ | ❌ 409 `OWNER_MUST_TRANSFER` | ❌ 403 |
| Transfer ownership (`POST /transfer-ownership`) | `canTransferOwnership` | ❌ | ❌ | ❌ | ✅ to another member | ❌ 403 |

- **Members list:** id, first and last name, avatar, workspace role, `isOwner`, `joinedAt`,
  `deactivated` (true for a deactivated account, which keeps its membership), and the
  member's teams in this workspace with their team role. The **email is only returned to
  workspace admins**. Ordered owner first, then admins, then members, by name.
- **Role change:** in one transaction. The owner's role can never change; nobody changes their
  own role (403). A user who is not a member of this workspace gets 404 `Member not found.`
- **Removing a member, and leaving**, run the same cleanup in **one transaction**:
  1. the `WorkspaceMember` row is deleted;
  2. their `TeamMember` rows for teams of this workspace are deleted;
  3. tasks of this workspace assigned to them become unassigned (`assignedTo` null; their creators
     keep them) and their task notifications there are removed; tasks they created stay as they are;
  4. **their notes stay**: private notes stay readable by nobody (not even admins, as always),
     team notes stay with their team. Nothing in their other workspaces changes.
  An admin removes themselves with Leave, not Remove (403 on Remove).
- **Transfer ownership:** in one transaction the target becomes admin and owner, and the previous
  owner stays admin but is no longer owner. The target must be a member of this workspace (404
  otherwise), must not be deactivated (400 `MEMBER_DEACTIVATED`) and must not already own 10
  team workspaces (409 `WORKSPACE_LIMIT`). The owner
  confirms with their password (400 `PASSWORD_INCORRECT`); a Google-only account, which has no
  password, confirms in the dialog only. Rate-limited to 5 per 15 minutes per user.
  `GET /api/auth/me` returns `user.hasPassword` so the app knows whether to ask for it.
- Every change locks the workspace row and reloads the caller's role inside the transaction, so
  two changes to the same workspace (for example a transfer and a role change) happen one at a
  time and use the caller's current role.

## Invitations

Admin routes are under `/api/workspaces/:workspaceId`; the invitee's routes are under
`/api/invitations`.

| Action | Policy | Member / team lead | Admin / owner | Personal workspace |
| --- | --- | --- | --- | --- |
| Invite by email (`POST /invitations`) | `canInvite`, `canInviteWithRole` | ❌ 403 | ✅ as admin or member, with an optional team and team role | ❌ 403 |
| List invitations (`GET /invitations`) | `canInvite` | ❌ 403 | ✅ | ❌ 403 |
| Resend (`POST /invitations/:invitationId/resend`) | `canInvite` | ❌ 403 | ✅ pending or expired only | ❌ 403 |
| Cancel (`DELETE /invitations/:invitationId`) | `canInvite` | ❌ 403 | ✅ pending or expired only | ❌ 403 |
| Preview (`GET /api/invitations/preview?token=`) | — | anyone with a valid token, no login | | |
| Accept (`POST /api/invitations/accept`) | `canRespondToInvitation` | the logged-in account whose email was invited | | |
| Decline (`POST /api/invitations/decline`) | `canRespondToInvitation` | the logged-in account whose email was invited | | |
| My pending invitations (`GET /api/invitations/mine`) | — | the logged-in user's own pending, unexpired invitations (matched by email): workspace, inviter first name, roles, team, expiry; no tokens or hashes | | |
| Accept / decline from the bell (`POST /api/invitations/:invitationId/accept`, `/decline`) | `canRespondToInvitation` | the logged-in account whose email was invited; anyone else gets 404 `Invitation not found.` | | |

- **Creating:** 1 to 10 addresses per request, trimmed, lowercased and deduplicated. A Team
  Lead needs a team; the team must belong to this workspace (404 `Team not found.`). Each
  address gets its own result: `sent`, `alreadyMember`, `alreadyInvited` (a pending invitation
  that has not expired) or `failed` (the email could not be sent; the invitation exists and can
  be resent). An expired invitation to the same address is replaced. Rate-limited to 30
  addresses per hour per user.
- **Token:** 32 random bytes in base64url; only its SHA-256 hash is stored. Valid for 7 days.
  The link `FRONTEND_URL/invitation?token=…` is returned **only to the admin** who created or
  resent the invitation (for "Copy invitation link"); the list never returns tokens, hashes or
  links.
- **Resend** gives a new token and expiry, so the old link stops working at once (3 per hour per
  invitation). **Cancel** sets the status to cancelled, and the link stops working.
- **Email language:** the invitee's saved language if they have an account, otherwise the
  language of the inviter's screen, otherwise English.
- **Accepting** requires a session, so the email is verified. The account's email must be the
  invited one (403 `WRONG_ACCOUNT`, which does not reveal the invited address). One
  transaction creates the workspace membership with the invited role and, if the team still
  exists, the team membership, and marks the invitation accepted. Someone who is already a
  member only gets the invitation marked accepted. If the team was deleted, they join the
  workspace only (`teamRemoved: true`). If the workspace was deleted, its invitations are gone
  and the link is invalid. Joining has no limit (the 10-workspace limit is about owning).
- **Declining** has the same checks and sets the status to declined.
- **By id (from the bell):** the same transaction and the same answers as the link (410
  `TOKEN_EXPIRED` / `INVITATION_CANCELLED`, 409 `INVITATION_ACCEPTED` / `INVITATION_DECLINED`),
  except that an invitation for another email is 404, exactly like a missing one.
- An invitation id of another workspace is 404 `Invitation not found.`

### Creating, editing and deleting workspaces

- **Create:** name 2 to 60 characters (trimmed), description up to 300 (optional). The workspace
  and the owner's membership are created in one transaction. A user can own at most **10** team
  workspaces (409 `WORKSPACE_LIMIT`); being an admin of someone else's workspace does not count.
  Creation is rate-limited to 10 per hour per user. Any `type` or user id in the body is ignored.
- **Edit:** admins of a team workspace. The permission is checked before the body, so a member
  always gets 403.
- **Delete:** the owner only, and `confirmName` must match the name exactly (400
  `CONFIRM_NAME_MISMATCH`). One transaction deletes the workspace; the database cascades remove
  its members, teams and team members, invitations, notes (with their bullets, takeaways, tags
  and notifications), tasks, tags and audit log. Other workspaces and the users themselves are
  not touched.
- `GET /api/workspaces/:workspaceId/access` also returns `updateWorkspace` and `deleteWorkspace`
  in `permissions`, so the frontend can show or hide the settings and the delete button.

## Teams (`/api/workspaces/:workspaceId/teams...`, team workspaces only)

| Action | Policy | Member | Team lead | Admin / owner |
| --- | --- | --- | --- | --- |
| List teams (`GET /teams`: name, member count, the caller's team role) | — | ✅ | ✅ | ✅ |
| Create, rename (`POST /teams`, `PATCH /teams/:teamId`) | `canManageTeams` | ❌ | ❌ | ✅ |
| Delete a team (`DELETE /teams/:teamId`) | `canManageTeams` | ❌ | ❌ | ✅ |
| List a team's members (`GET /teams/:teamId/members`) | — | ✅ no emails | ✅ no emails | ✅ with emails |
| Add a team member (`POST /teams/:teamId/members`) | `canManageTeamMembers`, `canAddTeamMember` | ❌ | ✅ own team, role **member** only | ✅ any role |
| Set lead / member (`PATCH /teams/:teamId/members/:userId`) | `canChangeTeamMemberRole` | ❌ | ❌ | ✅ |
| Remove a team member (`DELETE /teams/:teamId/members/:userId`) | `canRemoveTeamMember` | ✅ themselves | ✅ plain members of own team, and themselves; never another lead | ✅ anyone |

- Team names are 2 to 60 characters (trimmed) and unique inside a workspace, ignoring case
  (409 `TEAM_NAME_TAKEN`). The same name can exist in another workspace.
- Only people who are already members of the workspace can be added to a team (400
  `Choose a member of this workspace.`); someone already in the team gets 409 `ALREADY_IN_TEAM`;
  a deactivated account gets 400 `MEMBER_DEACTIVATED` (`canReceiveNewWork`).
- **Deleting a team**, in one transaction: every note shared with that team goes back to
  `private` (and loses its team), then the team and its memberships are deleted. Notes of other
  teams are not touched, and the people stay in the workspace. The response says how many notes
  were made private. Notes whose author deleted their account are deleted instead (see
  `ACCOUNT_DATA.md`); admins see how many first (`deletedAuthorNotes` in the team list).
- A Personal workspace has no teams: its list is empty and every change is 403.

### Team middleware

| Middleware | Allowed |
| --- | --- |
| `requireTeamMember` | members and the lead of that team, and **workspace admins** (even when they are not in the team) |
| `requireTeamLead` | the lead of that team, and **workspace admins** (even when they are not in the team) |

- The team must belong to the workspace in the route; otherwise the answer is **404 Team not found**.
- A workspace member who is not in the team gets **403** on that team's routes (team names are not secret inside the workspace).

## Notes

| Action | Private note | Team note |
| --- | --- | --- |
| Read | the author **only** (not admins, not team leads) | the author, members of the note's team, workspace admins |
| Edit / delete | the author | the author, workspace admins |
| Share with a team | the author, with a team of the same workspace they belong to (never in a personal workspace) | same |
| Make private again | the author | the author (`canChangeNoteVisibility`; admins can edit a team note but not change who sees it) |
| Pin / archive | the author (it is an edit) | the author, workspace admins |

When a team is deleted its notes become private (see Teams above), so only their author can read them.

### Note routes (`/api/workspaces/:workspaceId/notes...`, any member; `src/routes/noteRoutes.ts`)

Every route reuses the policies above (`canReadNote`, `canEditNote`, `canDeleteNote`,
`canChangeNoteVisibility`, `canShareNoteWithTeam`) and `readableNotesWhere`. A note the caller
can't read is always **404 `Note not found.`**, whatever the reason. The author, the workspace
and the timestamps always come from the session and the server: a body with `authorId`,
`userId`, `workspaceId`, `createdAt`, `updatedAt` or any other unknown field is 400. Details:
`NOTES.md`.

| Action | Allowed | Rate limit |
| --- | --- | --- |
| List (`GET /notes`) | any member; **only notes they can read** (`readableNotesWhere`). Filters: `visibility`, `teamId`, `noteType`, `archived` (`false` by default, `true`, `all`), `pinned`, `authorId` (`me` or an id), `createdFrom` / `createdTo`, `tagId` / `tagIds` + `tagMatch` (`any` / `all`, the caller's own tags only, combined with the visibility filter). `sort` `updatedAt` (default) / `createdAt` / `title` (or `relevance` with a search), `order`, pinned first; `limit` 1 to 50 (default 20), opaque `cursor`. Each item has the **caller's** tags only; the page has `total` (all matching notes) | 120 reads per minute per user |
| Search (`GET /notes?q=`) | any member; the text match runs **only on notes that already passed `readableNotesWhere` and the other filters**, so another user's private note never appears (not for admins, not through a bullet, takeaway or tag). Matches title, content, bullets, takeaways and the **caller's own** tag names only; every word, ignoring case and accents. `q` 2 to 100 characters, up to 10 words; `sort=relevance` (default with `q`, 400 without). Not logged, not audited. See NOTES.md, Search | 30 searches per minute per user (separate from reads) |
| Create (`POST /notes`) | any member, as the author. Private by default; `visibility: team` needs a `teamId` of this workspace (404) that the author is in (403 `NOT_IN_TEAM`). Personal workspace: always private (400 `PERSONAL_NOTES_PRIVATE`) | 60 writes per minute per user |
| Read (`GET /notes/:noteId`) | `canReadNote`, else 404. With bullets and takeaways in order, the caller's tags, and `permissions` (`edit`, `delete`, `changeVisibility`) | 120 reads |
| Update (`PATCH /notes/:noteId`) | not readable: 404; readable but not `canEditNote` (team members, team leads): 403. Changing `visibility`: the author only (403 `ONLY_AUTHOR_VISIBILITY`), with the same team rules as create; if the new team would read existing comments, 409 `COMMENTS_WILL_BE_SHARED` until confirmed (`COMMENTS.md`). Stale `expectedUpdatedAt`: 409 `NOTE_CONFLICT` (with the current `updatedAt`), nothing saved. Tags are not changed here (tag routes) | 60 writes |
| Delete (`DELETE /notes/:noteId`) | not readable: 404; not `canDeleteNote`: 403. Hard delete: bullets, takeaways, comments and tag links go with it; its **tasks stay** without a note (`noteId` set to null, as the takeaway link) | 60 writes |
| Duplicate (`POST /notes/:noteId/duplicate { title? }`) | `canReadNote`, else 404. A new **private** note of the caller with the content, bullets and takeaways; never the tags, pin or archive state | 60 writes |
| Structure with AI (`POST /notes/:noteId/structure { language?, allowExternal? }`) | same as Update: not readable 404, not `canEditNote` 403 (admins follow the edit policy). Returns **suggestions only** (bullets, takeaways, tasks, `source`, `fallbackUsed`); **the note is not changed**. Empty `rawContent`: 400 `NOTE_EMPTY`. At most 20,000 characters are sent to the AI service (`truncated`). An external model is used only with `allowExternal: true`. See AI.md | 15 per minute per user |
| Apply AI suggestions (`POST /notes/:noteId/structure/apply { mode, expectedUpdatedAt, bullets, takeaways, tasks, confirmReplace? }`) | same as Update (404 / 403 / 409 `NOTE_CONFLICT`). **One transaction**: the bullets, takeaways and every task, or nothing. Each task goes through the task rules (Task routes, Create: note access, assignee, 500 open tasks); the first that fails stops everything (its error + `failedTaskIndex`). Replacing takeaways that have linked tasks needs `confirmReplace: true` (409 `AI_REPLACE_CONFIRMATION_REQUIRED` + `linkedTasks`). `rawContent` never changes | 30 per minute per user |

### AI status (`GET /api/ai/status`, any logged-in user)

Returns only `{ "mode": "local" | "external" }`: whether the AI service has an external model
configured (then the app shows a notice before anything is sent). Never the provider, model, URL
or key. If the AI service can't be reached: `local`. 60 per minute per user. See AI.md.

## Tags (`/api/workspaces/:workspaceId/...`, personal)

A tag belongs to **one user in one workspace**. Nobody else ever sees it: not other members, not
workspace admins or team leads, and not on a shared team note (each person sees only their own
tags on it). Personal workspaces work the same way. Policies: `canManageTag` and `canTagNote`.
Details and the helpers for the notes module: `TAGS.md`.

| Action | Allowed | Rate limit |
| --- | --- | --- |
| List my tags (`GET /tags`) | any member; only the caller's own tags in this workspace, each with `noteCount` (only notes the caller can read now). Also returns `limits` | — |
| Create a tag (`POST /tags { name, color? }`) | any member, for themselves. Name trimmed, inner spaces collapsed, 1 to 30 characters, no leading `#`; unique per user and workspace **in any case** (409 `TAG_EXISTS`); 100 per user per workspace (409 `TAG_LIMIT_REACHED`). `color`: `neutral` (default), `navy`, `teal`, `lightBlue`, `yellow`, `orange` | 60 writes per minute per user |
| Rename / recolor (`PATCH /tags/:tagId { name?, color? }`) | the tag's owner only (`canManageTag`); anyone else 404. Same validation; a new name in another case of the same tag is allowed | same |
| Delete (`DELETE /tags/:tagId`) | the tag's owner only; anyone else 404. Removes its links to notes, **never the notes** | same |
| Replace my tags on a note (`PUT /notes/:noteId/tags { tagIds }`) | anyone who can **read** the note (`canTagNote` = `canReadNote`), otherwise 404 `Note not found.`. Every id must be one of the caller's tags in this workspace, otherwise 404 `Tag not found.` and nothing changes. At most 10 per note per user (400). Other people's tags on the note are untouched; the note itself (and its `updatedAt`) never changes | same |
| Attach by name (`POST /notes/:noteId/tags { name, color? }`) | same as above. Uses the caller's tag with that name in any case (200), or creates it (201, counts toward the 100). 11th tag on the note: 409 `NOTE_TAG_LIMIT_REACHED`, and no tag is created | same |
| Suggest tags (`POST /notes/:noteId/tags/suggest { allowExternal? }`) | people who can **edit** the note: not readable 404, not `canEditNote` 403. AI off: 403 `AI_OFF`. Returns suggestions only, from the caller's own tags and new names; nothing is saved. See TAGS.md (Suggestions) | 10 per minute per user |

- A tag id of another user, of another workspace, unknown or malformed: always the same **404 `Tag not found.`**
- Tags are never written to the activity log (admins must not see them), produce no notifications, and are never logged.
- Deleting a note removes its tag links (database cascade). Deleting a workspace deletes its tags.

## Tasks (`src/policies/accessPolicies.ts`, Tasks)

A task belongs to a workspace and optionally to a source note (and one of its takeaways). It is
never more visible than its people and its note:

| Rule | Who | Policy |
| --- | --- | --- |
| **Read** a task | its creator, its assignee, and anyone who can read its source note (`canReadNote`). A task without a note: its creator and assignee only. Admins read tasks of team notes through the note rule, nothing more | `canReadTask` / `readableTasksWhere` |
| See the task's **source note** | only someone who can read the note. Anyone else (an assignee of a private note's task, or after the note became private) gets `sourceNote: null`, `noteHidden: true` and no takeaway id: never the note's title, content or id | `canSeeTaskNote` |
| **Create** | any member; with a source note, only one they can read (404 otherwise). A takeaway must belong to that note (400 `TAKEAWAY_NOT_IN_NOTE`) | `canCreateTask` |
| **Edit** title, description, priority, repeat, takeaway, checklist | the creator and the assignee | `canEditTask` |
| **Change the due date** (calendar drag, "Move to...", the panel's date field) | the creator and the assignee | `canChangeTaskDueDate` |
| **Complete / reopen / move on the board** | the creator and the assignee | `canChangeTaskStatus` |
| **Reassign / unassign** | the creator and workspace admins (who can read the task). **Never the assignee**: they can't hand the task on or drop it | `canAssignTask` |
| **Delete** | the creator, and workspace admins who can read the source note (so never a private note's task or a task without a note, unless they created it). If the creator deleted their account: also the assignee and the source note's author | `canDeleteTask` |
| Who can be the **assignee** | an active member of the task's workspace (not a deactivated account: 400 `MEMBER_DEACTIVATED`); in a Personal workspace, its owner only. Being able to read the note is **not** needed: they see the task without the note | `canBeTaskAssignee` |

Per role, for a task from a **team note**, created by its author and assigned to a teammate:

| Role | Read | Edit | Status | Reassign | Delete |
| --- | --- | --- | --- | --- | --- |
| Creator | ✅ | ✅ | ✅ | ✅ | ✅ |
| Assignee | ✅ (note shown only if they can read it) | ✅ | ✅ | ❌ 403 | ❌ 403 |
| Workspace admin | ✅ (through the note) | ❌ 403 | ❌ 403 | ✅ | ✅ |
| Team lead / team member (not creator or assignee) | ✅ (through the note) | ❌ 403 | ❌ 403 | ❌ 403 | ❌ 403 |
| Member outside the team | ❌ 404 | ❌ 404 | ❌ 404 | ❌ 404 | ❌ 404 |

For a task from a **private note** or **without a note**, only its creator and assignee see it;
everyone else (admins too) gets 404. An admin who is the assignee of such a task can edit,
complete and reassign it, but not delete it.

Lifecycle: a deleted note leaves its tasks without a note; a deleted takeaway leaves the task
without a takeaway; a member who leaves or is removed has their assigned tasks unassigned
(their creators keep them); a deactivated assignee keeps their tasks (shown as deactivated); a
deleted team makes its notes private and the tasks keep their assignees (visible to creator and
assignee).

### Task routes (`/api/workspaces/:workspaceId/...`, any member; `src/routes/taskRoutes.ts`)

| Action | Allowed | Rate limit |
| --- | --- | --- |
| List (`GET /tasks`) | **only tasks the caller can read** (`readableTasksWhere`). Filters: `status` (`open` default, `completed`, `all`), `assignee` (`me`, `unassigned`, an id), `creator` (`me`, an id), `priority` (`high`, `medium`, `low`, `none`), `noteId` / `takeawayId` (only notes the caller can read), `dueFrom` / `dueTo`, `overdue`, `dueToday`, `hasDueDate`, `q` (title, 2 to 100 characters, case and accents ignored), `today` (the caller's date, within a day of the server's). `sort` `dueDate` (default, empty last) / `priority` / `createdAt` / `title` / `completedAt`, `order`, `limit` 1 to 50, opaque `cursor`. Also returns `counts` (open, overdue, dueToday, completed) for the same filters without status/overdue/dueToday | 120 reads per minute per user |
| Create (`POST /tasks`) | any member (`canCreateTask`); `assignedToId` checked with `canBeTaskAssignee`. `createdById`, `workspaceId`, status and timestamps are refused (400). 500 open tasks per person per workspace (409 `TASK_LIMIT_REACHED`) | 60 writes per minute per user |
| Read (`GET /tasks/:taskId`) | `canReadTask`, else 404 `Task not found.` | 120 reads |
| Update (`PATCH /tasks/:taskId`) | each field by its rule: title, description, priority, repeat and takeaway `canEditTask` (403 `TASK_EDIT_FORBIDDEN`), `dueDate` `canChangeTaskDueDate` (403 `TASK_DUE_DATE_FORBIDDEN`; the calendar's drag sends only this field, and it is the only way to change a due date), `status` `canChangeTaskStatus` (403 `TASK_STATUS_FORBIDDEN`), `assignedToId` `canAssignTask` (403 `TASK_ASSIGN_FORBIDDEN`; the current assignee sent again needs no permission). Not readable: 404 | 60 writes |
| Complete / reopen (`POST /tasks/:taskId/complete`, `/reopen`), or move (`PATCH` with `column`) | `canChangeTaskStatus`; `completedAt` and `completedById` are set and cleared by the server | 60 writes |
| Delete (`DELETE /tasks/:taskId`) | `canDeleteTask` (403 `TASK_DELETE_FORBIDDEN`); not readable: 404 | 60 writes |
| Checklist (`POST /tasks/:taskId/subtasks`, `PATCH` / `DELETE .../subtasks/:subtaskId`) | `canEditTask` (403 `TASK_EDIT_FORBIDDEN`); task not readable: 404; item gone: 404 `SUBTASK_NOT_FOUND`; 50 per task (409 `SUBTASK_LIMIT_REACHED`). Read with the task | 60 writes |
| A note's tasks (`GET /notes/:noteId/tasks`) | the note must be readable (404 otherwise); only the tasks the caller can read | 120 reads |
| Notes list `taskStatus` (`GET /notes?taskStatus=open|completed|none`) | notes with an open task, with tasks all completed, or with none, counting only tasks the caller can read; inside the notes visibility rule | as the notes list |

## Comments (`src/routes/commentRoutes.ts`, see `COMMENTS.md`)

| Action | Allowed | Rate limit |
| --- | --- | --- |
| Read and write (`GET` / `POST /notes/:noteId/comments`, `/tasks/:taskId/comments`), who can be mentioned (`GET .../mentionable`) | whoever can read the note or task now (`canReadCommentParent`), else its 404 | 120 reads, 20 writes per minute per user |
| Edit (`PATCH .../comments/:commentId`) | the comment's author (`canEditComment`) | 20 writes |
| Delete (`DELETE .../comments/:commentId`) | its author; the note's author, or whoever may delete the task; admins who can read the item (`canDeleteComment`) | 20 writes |

## Calendar (`src/routes/calendarRoutes.ts`, see `CALENDAR.md`)

| Action | Allowed | Rate limit |
| --- | --- | --- |
| Read (`GET /api/workspaces/:workspaceId/calendar`) | any member, Personal workspaces too. **Only what the caller can read**: tasks through `listTasksForRange` (`readableTasksWhere`; a task whose note the caller can't read shows with `noteHidden: true` and nothing of the note), notes through `readableNotesWhere` (never another person's private note; archived left out unless asked). Tags are the caller's own. Each task carries `canEdit` / `canChangeDate` (`canEditTask` / `canChangeTaskDueDate`), each note `canEdit` (`canEditNote`). Range up to 62 days (400 `CALENDAR_RANGE_TOO_LARGE`), at most 1,000 events (`truncated`). Not audited | 60 reads per minute per user (own limiter) |
| Move a task to another day | the existing `PATCH /tasks/:taskId` with `{ dueDate }`: `canChangeTaskDueDate` (403 `TASK_DUE_DATE_FORBIDDEN`) | 60 writes (tasks) |
| Create on a day | the existing `POST /tasks` (`dueDate`) and `POST /notes` (`noteDate`), with their own rules | as tasks / notes |

## My day (`src/routes/myDayRoutes.ts`, see `MY_DAY.md`)

`GET /api/my-day` and `/api/my-day/:section`: any logged-in user, **only their own tasks**
(`myTasksWhere` inside `readableTasksWhere`, for each workspace they are a member of now) and their
own reminders. It takes no user or workspace id. 60 reads a minute per user.

## Dashboard (`src/routes/dashboardRoutes.ts`, see `DASHBOARD.md`)

| Action | Allowed | Rate limit |
| --- | --- | --- |
| Read (`GET /api/workspaces/:workspaceId/dashboard?today=&tzOffset=`) | any member, Personal workspaces too (a non-member: 404). **Every number and list uses the caller's read rules**: notes through `readableNotesWhere`, tasks through `readableTasksWhere` (a task whose note the caller can't read has `noteHidden: true` and nothing of the note), tags are the caller's own. A count never includes what the caller can't read, so it can't reveal that hidden notes or tasks exist (an admin's note count is the notes the admin can read). Sections: `overview`, `myTasks`, `recentNotes`, `myTags`, `charts` (everyone); `people`, `invitations`, `activity` (admin only, below); `myInvitations` (team workspaces). A section the caller may not see is **absent**; a section that fails is `{ status: "error" }` with a generic message, the others still answer. Not audited, logs no titles, names or counts | 60 reads per minute per user (own limiter) |

Admin-only sections (`canViewWorkspaceInsights`: admins of a team workspace, the people who can
open Members, Invitations and Activity; never in a Personal workspace):

- `people`: members by role (active accounts), the owner, the deactivated count, members per
  team, the 5 newest members. The same data the Members and Teams screens show admins.
- `invitations`: pending count, how many expire within 48 hours, the 5 newest pending
  (email, role, team, expiry) through `listInvitations`. **Never tokens, hashes or links.**
- `activity`: the 8 latest entries through `listWorkspaceAudit` (the Activity screen's entries and
  display fields) and the number of entries per day for 14 days.

`myInvitations` (any member of a team workspace): the caller's **own** pending invitations to
other workspaces (`listMyInvitations`, matched on their email): workspace name, inviter's first
name, expiry. Accepting or declining uses the existing `/api/invitations/:invitationId` routes.

## Settings (`/api/users/me`, the logged-in user only)

Every route needs a session (`requireAuth`) and only ever acts on the session's own user.

| Action | Rules | Rate limit |
| --- | --- | --- |
| Read the profile (`GET /api/users/me`) | id, names, email, avatar, language, `emailVerified`, `hasPassword`, `hasGoogle`. Never a hash, Google id or token. `GET /api/auth/me` returns the same user | — |
| Edit the profile (`PATCH /api/users/me`) | `firstName`, `lastName` (trimmed, 1 to 100 characters), `preferredLanguage` (en, fr, ar) and `aiLevel` (off, local, external) only. Any other field (email, password, `isActive`, avatar...) is refused with 400 | — |
| Change the password (`POST /api/users/me/password`) | `currentPassword` must match (400 `INVALID_CURRENT_PASSWORD`, no hints); `newPassword` follows the registration rules and must differ from the current one (400 `SAME_PASSWORD`). A Google-only account gets 400 `NO_PASSWORD_SET` and sets one through the reset email instead | 5 per 15 minutes per user |
| Deactivate the account (`POST /api/users/me/deactivate`) | `password` for password accounts (400 `PASSWORD_INCORRECT`), `confirmEmail` (their own address) for Google-only accounts (400 `CONFIRM_EMAIL_MISMATCH`). Refused with 409 `OWNERSHIP_TRANSFER_REQUIRED` and the list of `workspaces` while they own a team workspace that has other members (`canDeactivateAccount`) | 5 per 15 minutes per user |
| Download the data (`POST /api/users/me/export`) | `password`, or a fresh Google `credential` for Google-only accounts. See `ACCOUNT_DATA.md` | 5 per 15 minutes per user |
| Delete the account (`POST /api/users/me/delete`, preview: `GET .../deletion-preview`) | the same, and `confirm` must be `DELETE`. Refused with 409 `OWNERSHIP_TRANSFER_REQUIRED` like a deactivation. Permanent. See `ACCOUNT_DATA.md` | 5 per 15 minutes per user |
| Two-factor authentication (`/api/users/me/two-factor`) | see `TWO_FACTOR.md`. When it is on, every login, the export and the deletion also need a code | 10 per 15 minutes per user |
| Reactivate (`POST /api/auth/reactivate`, no session) | `email` and `password`; wrong credentials get the login error (401). Only accounts the user deactivated themselves (`canReactivateAccount`; otherwise 403 `ACCOUNT_DEACTIVATED_BY_ADMIN`). Logs in | 10 per 15 minutes per IP, like login |
| Reactivate with Google (`POST /api/auth/google/reactivate`, no session) | A Google ID token issued in the last 10 minutes (401 `GOOGLE_REAUTH_REQUIRED` otherwise), verified with Google again; same rules, then signs in like `POST /api/auth/google` | 10 per 15 minutes per IP |

- **Password change:** the session token carries a fingerprint of the password hash, so every
  other session stops working. The current device gets a new cookie and stays logged in. Unused
  reset links are deleted. A "your password was changed" email is sent (in the account's
  language) with a link to the forgot-password page only.
- **Deactivation:** sets `isActive` false, `deactivatedAt` now and `deactivatedBy` `user` (the
  schema stores who deactivated as `user` or `admin`, not an id), and clears the cookie.
  **Nothing is deleted**: notes, tasks, memberships and team places stay. `requireAuth` only
  accepts active accounts, so every session stops working, on every route. A deactivated
  member is shown with a badge in member lists and can't be added to a team, given a task or
  made owner.
- **Login of a deactivated account:** 403 `ACCOUNT_DEACTIVATED` with `canReactivate`, **only
  after the password (or Google) was verified**; wrong credentials get the usual 401, so it
  never reveals that an account exists. Reactivation sets `isActive` true and clears
  `deactivatedAt` and `deactivatedBy`.

## Notifications (`/api/notifications`, the logged-in user's own only)

| Action | Rules | Rate limit |
| --- | --- | --- |
| List (`GET /api/notifications?unreadOnly=&limit=&cursor=`) | Newest first; `limit` 1 to 50 (default 20); `cursor` is the last id of the previous page; returns `nextCursor` | 60 per minute per user |
| Unread count (`GET /api/notifications/unread-count`) | `{ count }` | 60 per minute per user |
| Mark one read (`POST /api/notifications/:id/read`) | `canSeeNotification`; someone else's id is 404 `Notification not found.`, like a missing one | 60 per minute per user |
| Mark all read (`POST /api/notifications/read-all`) | The caller's unread ones only | 60 per minute per user |
| Dismiss (`DELETE /api/notifications/:id`) | `canSeeNotification`; same 404 | 60 per minute per user |

Types (stored as a type plus a JSON payload of ids and names; the app translates them):

| Type | Who gets it | When |
| --- | --- | --- |
| `INVITATION_RECEIVED` | the invitee, only if the address already has an active account | an invitation is created or resent (a resend refreshes the same one) |
| `INVITATION_ACCEPTED` / `INVITATION_DECLINED` | the inviter, if still a member | the invitation is accepted / declined |
| `MEMBER_JOINED` | the workspace admins, except the person who joined and the inviter | someone joins through an invitation |
| `ROLE_CHANGED` | the member | their workspace role changes |
| `TEAM_ROLE_CHANGED` | the member | their team role changes |
| `ADDED_TO_TEAM` / `REMOVED_FROM_TEAM` | the member | someone else adds or removes them |
| `REMOVED_FROM_WORKSPACE` | the member | an admin removes them |
| `OWNERSHIP_TRANSFERRED` | the new owner | the owner transfers ownership |
| `TEAM_DELETED` | the team's members (with how many notes became private) | an admin deletes the team |
| `TASK_ASSIGNED` | the new assignee | someone else creates a task for them or reassigns one to them |
| `TASK_DUE_SOON` | the assignee | an open task is due today or tomorrow (hourly job, once per due date; not to deactivated accounts; Personal workspaces too) |
| `COMMENT_MENTION` | the people mentioned | someone mentions them in a comment (one unread per note or task; hidden while they can't read it) |
| (task notifications removed) | | the task is completed, deleted, or reassigned away (that person's) |

- **Never** to the person who did the action (`notificationRecipients`), never from a Personal
  workspace (`canNotifyAbout`), and each person gets one notification per event.
- Created **after** the action's transaction. A failure never makes the action fail: it is
  caught and logged with one generic line (no ids, names or addresses).
- Payloads hold ids, names, roles and counts only: anything that looks like an email address,
  a token or a link is refused.
- `INVITATION_RECEIVED` goes away when the invitation is accepted, declined or cancelled, and
  is pruned when it expires or its workspace is deleted (checked when the list or the count is
  read). Deleting a workspace deletes its notifications.
- **Cleanup:** read notifications older than 90 days are deleted at startup and every 24 hours.
  Unread ones are kept.

## Activity log (audit log)

An append-only record of who did what. See `AUDIT_LOG.md` for how to record a new action.

| Action | Rules | Rate limit |
| --- | --- | --- |
| Workspace activity (`GET /api/workspaces/:workspaceId/audit-logs?action=&actorId=&from=&to=&limit=&cursor=`) | `canViewAuditLog`: admins of a **team** workspace. Member 403, non-member 404, Personal workspace 404. Only this workspace's entries, never account events. Newest first; `limit` 1 to 50 (default 20); `cursor` is the last id of the previous page; `action` is one action name or a category (`workspace`, `members`, `teams`, `invitations`, `notes`); `from` / `to` are ISO dates. | 60 per minute per user |
| My account activity (`GET /api/users/me/activity?limit=&cursor=`) | `canViewAccountActivity`: the caller's own account events only (no workspace). Same pagination. | 60 per minute per user |
| Change or delete an entry | No route and no service method. Entries go only through the 365-day cleanup, or with their workspace (database cascade). | — |

Each entry returns only `id`, `action`, `actor` (`id`, name snapshot), `target` (`type`, `id`,
name snapshot), `metadata` and `createdAt`.

Actions (`AUDIT_ACTIONS` in `src/types/auditTypes.ts`):

| Category | Actions | Recorded when |
| --- | --- | --- |
| workspace | `WORKSPACE_CREATED`, `WORKSPACE_UPDATED`, `WORKSPACE_DELETED`, `OWNERSHIP_TRANSFERRED` | creating; renaming, changing the description or changing the AI level (only if something changed; the description's text is never stored; the AI level gets its own entry with `fromAiLevel` and `toAiLevel`); deleting (kept without a workspace, see below); transferring ownership |
| members | `MEMBER_JOINED`, `MEMBER_REMOVED`, `MEMBER_LEFT`, `MEMBER_ROLE_CHANGED` | joining through an invitation (not if already a member); an admin removing someone; leaving; a role change (not the same role again) |
| teams | `TEAM_CREATED`, `TEAM_UPDATED`, `TEAM_DELETED`, `TEAM_MEMBER_ADDED`, `TEAM_MEMBER_REMOVED`, `TEAM_ROLE_CHANGED` | the team actions (a rename to the same name or the same team role writes nothing; leaving a team yourself is recorded) |
| invitations | `INVITATION_CREATED`, `INVITATION_RESENT`, `INVITATION_CANCELLED`, `INVITATION_ACCEPTED`, `INVITATION_DECLINED` | one entry per invitation created (not for members or pending invitations), resent, cancelled, accepted (also when already a member) or declined |
| account | `USER_REGISTERED`, `EMAIL_VERIFIED`, `PASSWORD_CHANGED`, `PASSWORD_RESET`, `ACCOUNT_DEACTIVATED`, `ACCOUNT_REACTIVATED`, `GOOGLE_LINKED`, `TWO_FACTOR_ENABLED`, `TWO_FACTOR_DISABLED`, `RECOVERY_CODE_USED`, `RECOVERY_CODES_REPLACED`, `TWO_FACTOR_RESET_STARTED`, `TWO_FACTOR_RESET_CANCELLED`, `TWO_FACTOR_RESET`, `ACCOUNT_DELETED` | registering (password or Google); the address becoming verified (link, Google or password reset); changing or resetting the password; deactivating; reactivating (only if it was deactivated); linking Google to an existing account; two-factor changes; deleting the account (nameless, shown nowhere) |
| notes | `NOTE_CREATED`, `NOTE_DELETED`, `NOTE_VISIBILITY_CHANGED`, `NOTE_COMMENT_DELETED` (someone else's comment) | **team notes only** (never private ones): creating a team note, deleting one, and any visibility change to or from a team. Metadata: `noteId`, a `noteTitle` snapshot (addresses and links hidden), team ids and names, from/to visibility; **never content**. Edits, pins and archives are not recorded. `NOTE_UPDATED`, `NOTE_SHARED`, `NOTE_ARCHIVED`, `NOTE_RESTORED` stay reserved and unused |
| tasks | `TASK_CREATED`, `TASK_ASSIGNED`, `TASK_COMPLETED`, `TASK_DELETED`, `TASK_COMMENT_DELETED` (someone else's comment) | **tasks of team notes only** (never a private note's task or a task without a note): creating, reassigning (to someone or nobody), completing, deleting. Metadata: `taskId`, a `taskTitle` snapshot (addresses and links hidden), `noteId`, the assignee as target; **never the description**. Edits and reopening are not recorded; `TASK_UPDATED` and `TASK_REOPENED` stay reserved |
| tags | `TAG_*` | **never recorded**: tags are personal, so admins must not see them (the names stay reserved and unused) |

- **Same transaction:** every entry is written inside the action's own transaction, so the
  action and its entry can't disagree. If the entry can't be written, the action is rolled
  back (500) and one generic line is logged (no names, addresses or ids).
- **Privacy:** metadata holds ids, names, roles, counts and flags only. Values that look like
  an email address, a link or `token=` are refused, and so are keys about passwords, hashes,
  tokens, links, URLs, IP addresses, user agents or content. The one exception: invitation
  events keep the invited address under `email` (admins already see it in the invitations
  list). Names typed by people have addresses and links replaced by `…` before the check, so
  a name can never block an action. No IP addresses, user agents, passwords, tokens or note
  content are stored.
- **Snapshots:** the actor's and target's display names are stored with the entry, so it stays
  readable after a rename, a removal or a deactivation.
- **A deleted workspace:** its entries are deleted with it (`ON DELETE CASCADE`). The
  `WORKSPACE_DELETED` entry is written without a workspace so the deletion itself stays on
  record; no screen shows it.
- **Retention:** entries older than 365 days are deleted at startup and every 24 hours.
- Failed logins are not recorded (the rate limits cover them).

## Errors

| Situation | Response |
| --- | --- |
| No session | 401 `Please log in to continue.` |
| Unknown workspace, or not a member | 404 `Workspace not found.` (the two are not told apart) |
| Unknown team, or a team of another workspace | 404 `Team not found.` |
| A user who is not a member of this workspace (role change, removal, transfer) | 404 `Member not found.` |
| Someone who is not in the team (team role change, removal) | 404 `This person isn’t in this team.` |
| Members or teams of a Personal space | 403 with its own message |
| Changing or removing the owner | 403 `The owner can’t be demoted or removed. Transfer ownership first.` |
| Changing your own role / removing yourself | 403 (use Leave) |
| The owner leaving | 409 `OWNER_MUST_TRANSFER` |
| Wrong password when transferring ownership | 400 `PASSWORD_INCORRECT` |
| A team name already used in the workspace | 409 `TEAM_NAME_TAKEN` |
| Adding someone already in the team | 409 `ALREADY_IN_TEAM` |
| A team lead adding someone as lead | 403 `Only workspace admins can add a Team Lead.` |
| Invitations in a Personal space | 403 `Your Personal space can’t have invitations.` |
| Resending or cancelling an invitation that is no longer pending | 409 `INVITATION_NOT_PENDING` |
| Invitation token unknown, malformed, replaced by a resend, or its workspace deleted | 400 `TOKEN_INVALID` |
| Invitation expired / cancelled | 410 `TOKEN_EXPIRED` / `INVITATION_CANCELLED` |
| Invitation already accepted / declined | 409 `INVITATION_ACCEPTED` / `INVITATION_DECLINED` |
| Accepting or declining with another account | 403 `WRONG_ACCOUNT` |
| Unknown note, a note of another workspace, or a note the caller cannot read | 404 `Note not found.` |
| A member without the needed role, or a readable note the caller cannot change | 403 `You don’t have permission to do this.` |
| Editing or deleting a personal workspace | 403 with its own message (see Workspace above) |
| Owning 10 team workspaces already | 409 `WORKSPACE_LIMIT` |
| Deleting with a `confirmName` that is not exactly the workspace name | 400 `CONFIRM_NAME_MISMATCH` |
| Assigning a task to someone outside the workspace (by a caller allowed to assign) | 400 `Choose a member of this workspace.` |
| Assigning a task to anyone but yourself in a Personal workspace | 400 `In your Personal space, tasks can only be assigned to you.` |
| A takeaway that isn't one of the task's note (or a note the caller can't see) | 400 `TAKEAWAY_NOT_IN_NOTE` |
| Creating a task over 500 open ones in a workspace | 409 `TASK_LIMIT_REACHED` |
| Changing a task field the caller's role can't change | 403 `TASK_EDIT_FORBIDDEN` / `TASK_DUE_DATE_FORBIDDEN` / `TASK_STATUS_FORBIDDEN` / `TASK_ASSIGN_FORBIDDEN` / `TASK_DELETE_FORBIDDEN` |
| A calendar range over 62 days | 400 `CALENDAR_RANGE_TOO_LARGE` |
| Adding a deactivated account to a team, assigning it a task, or making it owner | 400 `MEMBER_DEACTIVATED` |
| Wrong current password (Settings) | 400 `INVALID_CURRENT_PASSWORD` |
| New password equal to the current one | 400 `SAME_PASSWORD` |
| Changing the password of a Google-only account | 400 `NO_PASSWORD_SET` |
| Deactivating: wrong password / wrong typed email | 400 `PASSWORD_INCORRECT` / `CONFIRM_EMAIL_MISMATCH` |
| Exporting or deleting without a fresh Google sign-in / with another Google account | 400 `GOOGLE_REAUTH_REQUIRED` / `GOOGLE_ACCOUNT_MISMATCH` |
| Two-factor: no code / wrong / already used / too many wrong ones | 400 `TWO_FACTOR_CODE_REQUIRED` / `TWO_FACTOR_CODE_INVALID` / `TWO_FACTOR_CODE_REUSED` / 429 `TWO_FACTOR_LOCKED` |
| Two-factor: the login waited over 10 minutes for its code | 401 `TWO_FACTOR_SIGN_IN_EXPIRED` |
| Deleting the account without typing `DELETE` | 400 `Type DELETE to confirm.` |
| Deactivating or deleting while owning a team workspace with other members | 409 `OWNERSHIP_TRANSFER_REQUIRED` (+ `workspaces`) |
| Logging in to a deactivated account (right credentials only) | 403 `ACCOUNT_DEACTIVATED` (+ `canReactivate`) |
| Reactivating an account an administrator deactivated | 403 `ACCOUNT_DEACTIVATED_BY_ADMIN` |
| Reactivating with Google using an old Google sign-in | 401 `GOOGLE_REAUTH_REQUIRED` |
| Someone else's notification, or a missing one | 404 `Notification not found.` |
| Sharing a note with a team the author isn't in | 403 `NOT_IN_TEAM` |
| Changing a note's visibility by someone other than its author | 403 `ONLY_AUTHOR_VISIBILITY` |
| A team note in a Personal workspace | 400 `PERSONAL_NOTES_PRIVATE` |
| Saving a note changed since `expectedUpdatedAt` | 409 `NOTE_CONFLICT` (+ `updatedAt`) |
| A bullet or takeaway id that isn't one of the note's | 400 `ITEM_NOT_FOUND` |
| Structuring an empty note with AI | 400 `NOTE_EMPTY` |
| Applying AI suggestions that would replace takeaways with linked tasks, without `confirmReplace` | 409 `AI_REPLACE_CONFIRMATION_REQUIRED` (+ `linkedTasks`), nothing saved |
| Applying AI suggestions past 200 bullets or 50 takeaways | 400 `AI_TOO_MANY_ITEMS`, nothing saved |
| A suggested task that fails a task rule while applying (deactivated assignee, open-task limit...) | that task's error (`MEMBER_DEACTIVATED`, `TASK_LIMIT_REACHED`...) + `failedTaskIndex`, nothing saved |
| A search shorter than 2 or longer than 100 characters, more than 10 words, or `sort=relevance` without `q` | 400 (`Search for 2 to 100 characters.`, `Search for up to 10 words.`, `Sort by relevance needs a search.`) |
| A cursor from another search, sort or order | 400 `Invalid cursor.` |
| Someone else's tag, a tag of another workspace, or a missing one | 404 `Tag not found.` |
| A tag name already used by the caller in this workspace, in any case | 409 `TAG_EXISTS` |
| A 101st tag in a workspace | 409 `TAG_LIMIT_REACHED` |
| More than 10 of the caller's tags on one note | 400 (`PUT`) / 409 `NOTE_TAG_LIMIT_REACHED` (`POST`) |
| Answering someone else's invitation by id | 404 `Invitation not found.` |
| Invalid notification list query (`limit` over 50, bad cursor...) | 400 |
| Too many attempts | 429 |

The assignee is only looked up for callers allowed to assign to others; anyone else gets the 403,
whoever they pick, so nobody can use it to find out who is in the workspace.

## Security

- The user always comes from the session (`requireAuth`), never from ids sent by the client.
- A `workspaceId` from the client is only used to look up the caller's own membership.
- Every lookup of a team or note is limited to the workspace in the route.
- Access checks log nothing: no tokens, emails, names, note contents, or workspace names and descriptions.
  Invitations log no links, tokens or addresses either (a failed email logs one generic line).
  Settings logs no passwords, tokens or addresses (a failed security email logs one generic line).
  AI structuring logs only the fallback reason: never titles, content, suggestions or the
  service token.

## Using it in a new route

```ts
const router = Router({ mergeParams: true }); // mounted under /api/workspaces/:workspaceId
router.use(requireAuth, loadWorkspaceContext);
router.patch("/settings", requireWorkspaceRole("admin"), updateSettings);
router.post("/teams/:teamId/members", requireTeamLead, addTeamMember);
router.post("/tasks/:taskId/watch", async (req, res) => {
  // 404 if the caller can't read the task (canReadTask, readableTasksWhere for lists).
  // A new assignee: assertTaskAssignee(access, assigneeId) gives the 400s described above.
});
router.get("/notes/:noteId", async (req, res) => {
  const id = parseId(req.params.noteId) ?? 0;
  const note = await assertCanReadNote(workspaceAccessOf(req), id); // 404 if not readable
  // ...
});
```
