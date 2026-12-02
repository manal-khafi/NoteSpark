# Access rules

Who can do what in a workspace. The rules live in `src/policies/accessPolicies.ts` (pure
functions) and are enforced by `src/middlewares/accessMiddleware.ts` and the helpers in
`src/services/accessService.ts`. Tests: `tests/accessPolicies.test.ts`, `tests/accessRoutes.test.ts` and
`tests/workspaceRoutes.test.ts`. Workspace routes: `src/routes/workspaceRoutes.ts`.

## Roles

| Role | Where it comes from |
| --- | --- |
| Workspace **admin** / **member** | `WorkspaceMember.role` |
| Workspace **owner** | `WorkspaceMember.isOwner` (always an admin) |
| Team **lead** / **member** | `TeamMember.role` |

A **personal** workspace has exactly one member, its owner (an admin). It has no teams and no invitations.
Every user has exactly one, created with their account; no route creates another. It can never
be renamed, edited or deleted.

## Workspace

| Action | Member | Team lead | Admin | Owner | Personal workspace |
| --- | --- | --- | --- | --- | --- |
| Open the workspace (`/access`) | ✅ | ✅ | ✅ | ✅ | ✅ owner |
| Manage members | ❌ | ❌ | ✅ | ✅ | ✅ owner |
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

## Teams (routes with `:teamId`)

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

A team note whose team was deleted stays readable by its author and the workspace admins.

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

## Rules for later features

- **Deleting a team (M4, teams feature):** in the same transaction, switch the notes shared with
  that team back to `private`. Not implemented yet; until then the database sets their `teamId`
  to null and they stay readable by their author and the workspace admins.

## Errors

| Situation | Response |
| --- | --- |
| No session | 401 `Please log in to continue.` |
| Unknown workspace, or not a member | 404 `Workspace not found.` (the two are not told apart) |
| Unknown team, or a team of another workspace | 404 `Team not found.` |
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
- Access checks log nothing: no tokens, emails, note contents, or workspace names and descriptions.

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
