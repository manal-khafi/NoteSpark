# Access rules

Who can do what in a workspace. The rules live in `src/policies/accessPolicies.ts` (pure
functions) and are enforced by `src/middlewares/accessMiddleware.ts` and the helpers in
`src/services/accessService.ts`. Tests: `tests/accessPolicies.test.ts`, `tests/accessRoutes.test.ts`,
`tests/workspaceRoutes.test.ts`, `tests/memberRoutes.test.ts` and `tests/teamRoutes.test.ts`.
Routes: `src/routes/workspaceRoutes.ts`, `src/routes/memberRoutes.ts` and `src/routes/teamRoutes.ts`.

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
| View the audit log | ❌ | ❌ | ✅ | ✅ | ✅ owner |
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

- **Members list:** id, first and last name, avatar, workspace role, `isOwner`, `joinedAt`, and the
  member's teams in this workspace with their team role. The **email is only returned to
  workspace admins**. Ordered owner first, then admins, then members, by name.
- **Role change:** in one transaction. The owner's role can never change; nobody changes their
  own role (403). A user who is not a member of this workspace gets 404 `Member not found.`
- **Removing a member, and leaving**, run the same cleanup in **one transaction**:
  1. the `WorkspaceMember` row is deleted;
  2. their `TeamMember` rows for teams of this workspace are deleted;
  3. tasks on notes of this workspace assigned to them become unassigned (`assignedTo` null);
  4. **their notes stay**: private notes stay readable by nobody (not even admins, as always),
     team notes stay with their team. Nothing in their other workspaces changes.
  An admin removes themselves with Leave, not Remove (403 on Remove).
- **Transfer ownership:** in one transaction the target becomes admin and owner, and the previous
  owner stays admin but is no longer owner. The target must be a member of this workspace (404
  otherwise) and must not already own 10 team workspaces (409 `WORKSPACE_LIMIT`). The owner
  confirms with their password (400 `PASSWORD_INCORRECT`); a Google-only account, which has no
  password, confirms in the dialog only. Rate-limited to 5 per 15 minutes per user.
  `GET /api/auth/me` returns `user.hasPassword` so the app knows whether to ask for it.
- Every change locks the workspace row and reloads the caller's role inside the transaction, so
  two changes to the same workspace (for example a transfer and a role change) happen one at a
  time and use the caller's current role.

### Creating, editing and deleting workspaces

- **Create:** name 2 to 60 characters (trimmed), description up to 300 (optional). The workspace
  and the owner's membership are created in one transaction. A user can own at most **10** team
  workspaces (409 `WORKSPACE_LIMIT`); being an admin of someone else's workspace does not count.
  Creation is rate-limited to 10 per hour per user. Any `type` or user id in the body is ignored.
- **Edit:** admins of a team workspace. The permission is checked before the body, so a member
  always gets 403.
- **Delete:** the owner only, and `confirmName` must match the name exactly (400
  `CONFIRM_NAME_MISMATCH`). One transaction deletes the workspace; the database cascades remove
  its members, teams and team members, invitations, notes (with their bullets, takeaways, tags,
  tasks and notifications), tags and audit log. Other workspaces and the users themselves are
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
  `Choose a member of this workspace.`); someone already in the team gets 409 `ALREADY_IN_TEAM`.
- **Deleting a team**, in one transaction: every note shared with that team goes back to
  `private` (and loses its team), then the team and its memberships are deleted. Notes of other
  teams are not touched, and the people stay in the workspace. The response says how many notes
  were made private.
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

When a team is deleted its notes become private (see Teams above), so only their author can read them.

## Tasks (they belong to a note)

Creating a task, assigning one, and an admin completing one all require that the caller **can
read the note** (see Notes above). So no admin or team lead can act on someone else's private
note. The assignee and the note's author can always complete their task.

| Action | Allowed |
| --- | --- |
| Create a task (unassigned) | anyone who can read the note, so always its author |
| Assign a task to yourself | whenever you can create the task |
| Assign a task to someone else | workspace admins and the lead of the note's team, on a note they can read |
| Who can be the assignee | someone who can read the note: its author, a member of the note's team (team notes), or a workspace admin. On a private note, only its author |
| Complete a task | the assignee, the note's author, or a workspace admin **who can read the note** |

The author of a team note who is not the team lead or an admin can create tasks and take them,
but cannot assign them to others.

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
| Unknown note, a note of another workspace, or a note the caller cannot read | 404 `Note not found.` |
| A member without the needed role, or a readable note the caller cannot change | 403 `You don’t have permission to do this.` |
| Editing or deleting a personal workspace | 403 with its own message (see Workspace above) |
| Owning 10 team workspaces already | 409 `WORKSPACE_LIMIT` |
| Deleting with a `confirmName` that is not exactly the workspace name | 400 `CONFIRM_NAME_MISMATCH` |
| Assigning a task to someone outside the workspace (by a caller allowed to assign) | 400 `Choose a member of this workspace.` |
| Assigning a task to a workspace member who cannot read the note (by a caller allowed to assign) | 400 `Choose someone who can access this note.` |

The assignee is only looked up for callers allowed to assign to others; anyone else gets the 403,
whoever they pick, so nobody can use it to find out who is in the workspace.

## Security

- The user always comes from the session (`requireAuth`), never from ids sent by the client.
- A `workspaceId` from the client is only used to look up the caller's own membership.
- Every lookup of a team or note is limited to the workspace in the route.
- Access checks log nothing: no tokens, emails, names, note contents, or workspace names and descriptions.

## Using it in a new route

```ts
const router = Router({ mergeParams: true }); // mounted under /api/workspaces/:workspaceId
router.use(requireAuth, loadWorkspaceContext);
router.patch("/settings", requireWorkspaceRole("admin"), updateSettings);
router.post("/teams/:teamId/members", requireTeamLead, addTeamMember);
router.post("/notes/:noteId/tasks", async (req, res) => {
  // 404 / 403 / 400 as described above; null assigneeId means unassigned.
  await assertCanCreateTask(workspaceAccessOf(req), parseId(req.params.noteId) ?? 0, assigneeId);
});
router.get("/notes/:noteId", async (req, res) => {
  const id = parseId(req.params.noteId) ?? 0;
  const note = await assertCanReadNote(workspaceAccessOf(req), id); // 404 if not readable
  // ...
});
```
