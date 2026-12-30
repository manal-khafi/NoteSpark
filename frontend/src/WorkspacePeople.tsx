import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { localNumber, t as tr, useI18n } from "./i18n";
import { useWorkspace } from "./WorkspaceHub";
import * as authService from "./services/authService";
import * as memberService from "./services/memberService";
import * as teamService from "./services/teamService";
import type { Member, TeamRole } from "./types/memberTypes";
import type { Team, TeamMember } from "./types/teamTypes";
import type { WorkspaceRole } from "./types/workspaceTypes";

// Members, teams and team members of a team workspace, from the API. What each person can do
// comes from the backend rules (see backend/ACCESS_RULES.md); the buttons only mirror them.

type Person = { firstName: string; lastName: string; avatarUrl: string | null };
const fullName = (p: Person) => `${p.firstName} ${p.lastName}`.trim();
const initials = (p: Person) =>
  [p.firstName, p.lastName]
    .map((n) => n.trim()[0] ?? "")
    .join("")
    .toUpperCase();

const NAME_ERROR = "Use a team name between 2 and 60 characters.";
const LOST_ACCESS = "You no longer have access to this workspace.";

function Avatar({ person }: { person: Person }) {
  return (
    <span className="avatar" aria-hidden="true">
      {person.avatarUrl ? <img src={person.avatarUrl} alt="" /> : initials(person)}
    </span>
  );
}

function RoleBadge({ member }: { member: Pick<Member, "role" | "isOwner"> }) {
  if (member.isOwner) return <span className="type-label orange">{tr("Owner")}</span>;
  return member.role === "admin" ? (
    <span className="type-label blue">{tr("Admin")}</span>
  ) : (
    <span className="type-label gray">{tr("Member")}</span>
  );
}

// A deactivated account keeps its membership; this badge says why they no longer take part.
function DeactivatedBadge({ person }: { person: { deactivated?: boolean } }) {
  return person.deactivated ? <span className="type-label red">{tr("Deactivated")}</span> : null;
}

function TeamRoleBadge({ role }: { role: TeamRole }) {
  return role === "lead" ? (
    <span className="type-label purple">{tr("Team Lead")}</span>
  ) : (
    <span className="type-label gray">{tr("Member")}</span>
  );
}

export function Spinner() {
  return <span className="auth-spinner" aria-hidden="true" />;
}

// A modal in a portal: Escape closes it (unless busy), focus goes back to the opener.
export function Dialog({
  title,
  alert = false,
  busy,
  onClose,
  onSubmit,
  children,
  actions,
}: {
  title: string;
  alert?: boolean;
  busy: boolean;
  onClose: () => void;
  onSubmit: (e: FormEvent) => void;
  children: ReactNode;
  actions: ReactNode;
}) {
  const titleId = useId();
  const opener = useRef<HTMLElement | null>(
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  useEffect(() => {
    const element = opener.current;
    return () => element?.focus();
  }, []);
  return createPortal(
    <div className="modal-backdrop">
      <form
        className="modal hub-stack"
        role={alert ? "alertdialog" : "dialog"}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={busy}
        onKeyDown={(e) => {
          if (e.key === "Escape" && !busy) {
            e.stopPropagation();
            onClose();
          }
        }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) onSubmit(e);
        }}
      >
        <h2 id={titleId}>{title}</h2>
        {children}
        <div className="modal-actions">{actions}</div>
      </form>
    </div>,
    document.body,
  );
}

export function ErrorText({ error }: { error: string }) {
  return error ? (
    <p className="hub-error" role="alert">
      {tr(error)}
    </p>
  ) : null;
}

// Loads a list for the current workspace, with loading and error states.
export function useList<T>(load: () => Promise<T[]>, deps: unknown[]) {
  const [items, setItems] = useState<T[] | null>(null);
  const [error, setError] = useState("");
  const hub = useWorkspace();
  const reload = useCallback(async () => {
    try {
      setItems(await load());
      setError("");
    } catch (e) {
      if (memberService.lostAccess(e)) hub.dropWorkspace(LOST_ACCESS);
      else setError(memberService.peopleErrorMessage(e));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    setItems(null);
    setError("");
    void reload();
  }, [reload]);
  return { items, error, reload };
}

export function LoadState({ error, onRetry }: { error: string; onRetry: () => void }) {
  return error ? (
    <div className="hub-load-error" role="alert">
      <p className="hub-error">{tr(error)}</p>
      <button type="button" className="button" onClick={onRetry}>
        {tr("Try again")}
      </button>
    </div>
  ) : (
    <p className="hub-empty" role="status">
      <Spinner /> {tr("Loading...")}
    </p>
  );
}

export default function WorkspacePeople({ onNotify }: { onNotify: (text: string) => void }) {
  useI18n();
  const hub = useWorkspace();
  const workspaceId = hub.space.serverId!;
  const members = useList(() => memberService.listMembers(workspaceId), [workspaceId]);
  const teams = useList(() => teamService.listTeams(workspaceId), [workspaceId]);
  const reloadAll = async () => {
    await Promise.all([members.reload(), teams.reload()]);
  };
  // An action failed: the caller may have lost access, or their role changed meanwhile.
  const handleError = (error: unknown): string => {
    if (memberService.lostAccess(error)) {
      hub.dropWorkspace(LOST_ACCESS);
      return "";
    }
    if ((error as { status?: number } | null)?.status === 403) void hub.refreshWorkspace();
    return memberService.peopleErrorMessage(error);
  };
  return (
    <>
      <MembersSection members={members} onChanged={reloadAll} handleError={handleError} onNotify={onNotify} />
      <TeamsSection
        teams={teams}
        members={members.items ?? []}
        onChanged={reloadAll}
        handleError={handleError}
        onNotify={onNotify}
      />
      <MembershipDangerZone
        members={members.items ?? []}
        onChanged={reloadAll}
        handleError={handleError}
        onNotify={onNotify}
      />
    </>
  );
}

type Actions = {
  onChanged: () => Promise<void>;
  handleError: (error: unknown) => string;
  onNotify: (text: string) => void;
};

function MembersSection({
  members,
  onChanged,
  handleError,
  onNotify,
}: Actions & { members: ReturnType<typeof useList<Member>> }) {
  const hub = useWorkspace();
  const workspaceId = hub.space.serverId!;
  const isAdmin = hub.access?.role === "admin";
  const [busyId, setBusyId] = useState<number | null>(null);
  const [rowError, setRowError] = useState("");
  const [removing, setRemoving] = useState<Member | null>(null);
  const changeRole = async (member: Member, role: WorkspaceRole) => {
    setBusyId(member.id);
    setRowError("");
    try {
      await memberService.changeMemberRole(workspaceId, member.id, role);
      await onChanged();
      onNotify("Role updated");
    } catch (error) {
      setRowError(handleError(error));
    } finally {
      setBusyId(null);
    }
  };
  const list = members.items;
  return (
    <section className="panel hub-members" aria-busy={!list}>
      <div className="section-title">
        <h2>
          {tr("Your people ")}
          {list && <span className="section-count">{list.length}</span>}
        </h2>
        <span className="subtle">{tr("Workspace roles are separate from team roles.")}</span>
      </div>
      {!list && <LoadState error={members.error} onRetry={members.reload} />}
      {list && list.length === 1 && (
        <p className="hub-empty">{tr("It’s just you for now. Invite people to think alongside you.")}</p>
      )}
      <ErrorText error={rowError} />
      {list?.map((m) => {
        const self = m.id === hub.userId;
        const name = fullName(m);
        const editable = isAdmin && !m.isOwner && !self;
        return (
          <div className="hub-member" key={m.id} aria-busy={busyId === m.id}>
            <Avatar person={m} />
            <div className="hub-member-name">
              <strong dir="auto">
                {name}
                {self ? tr(" (you)") : ""}
              </strong>
              {m.email && <span>{m.email}</span>}
              <small dir="auto">
                {m.teams.map((t) => `${t.name}${t.role === "lead" ? ` · ${tr("Team Lead")}` : ""}`).join(", ") ||
                  tr("No teams")}
              </small>
            </div>
            <DeactivatedBadge person={m} />
            <RoleBadge member={m} />
            {editable && (
              <>
                <select
                  aria-label={tr("Workspace role for {p0}", { p0: name })}
                  value={m.role}
                  disabled={busyId !== null}
                  onChange={(e) => void changeRole(m, e.target.value as WorkspaceRole)}
                >
                  <option value="admin">{tr("Admin")}</option>
                  <option value="member">{tr("Member")}</option>
                </select>
                <button
                  type="button"
                  className="text-button danger-text"
                  disabled={busyId !== null}
                  onClick={() => setRemoving(m)}
                  aria-label={tr("Remove {p0}", { p0: name })}
                >
                  {tr("Remove")}
                </button>
              </>
            )}
          </div>
        );
      })}
      {removing && (
        <RemoveMemberDialog
          member={removing}
          onClose={() => setRemoving(null)}
          onDone={async () => {
            setRemoving(null);
            await onChanged();
            onNotify("Member removed");
          }}
          handleError={handleError}
        />
      )}
    </section>
  );
}

function RemoveMemberDialog({
  member,
  onClose,
  onDone,
  handleError,
}: {
  member: Member;
  onClose: () => void;
  onDone: () => Promise<void>;
  handleError: (error: unknown) => string;
}) {
  const hub = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Dialog
      alert
      title={tr("Remove {p0}?", { p0: fullName(member) })}
      busy={busy}
      onClose={onClose}
      onSubmit={async () => {
        setBusy(true);
        setError("");
        try {
          await memberService.removeMember(hub.space.serverId!, member.id);
          await onDone();
        } catch (e) {
          setError(handleError(e));
          setBusy(false);
        }
      }}
      actions={
        <>
          <button type="button" className="button" disabled={busy} onClick={onClose} autoFocus>
            {tr("Keep member")}
          </button>
          <button type="submit" className="button danger" disabled={busy}>
            {busy && <Spinner />}
            {busy ? tr("Removing...") : tr("Remove member")}
          </button>
        </>
      }
    >
      <p>
        {tr(
          "They will lose access to this workspace and its teams, and their tasks here will be unassigned. Their notes stay: private notes remain private, team notes stay with their team.",
        )}
      </p>
      <ErrorText error={error} />
    </Dialog>
  );
}

// Leave (everyone but the owner) and transfer ownership (the owner only).
function MembershipDangerZone({
  members,
  onChanged,
  handleError,
  onNotify,
}: Actions & { members: Member[] }) {
  const hub = useWorkspace();
  const ids = { danger: useId() };
  const [dialog, setDialog] = useState<"leave" | "transfer" | null>(null);
  const isOwner = hub.access?.isOwner ?? false;
  // A deactivated account can't become the owner.
  const candidates = members.filter((m) => m.id !== hub.userId && !m.deactivated);
  return (
    <section className="panel hub-danger-zone" aria-labelledby={ids.danger}>
      <h2 id={ids.danger}>{tr("Your membership")}</h2>
      {isOwner ? (
        <div className="hub-danger-row">
          <div>
            <strong>{tr("Transfer ownership")}</strong>
            <p className="subtle">
              {tr("Make another member the owner. You stay an admin. You need to do this before you can leave.")}
            </p>
          </div>
          <button
            type="button"
            className="button danger"
            disabled={!candidates.length}
            onClick={() => setDialog("transfer")}
          >
            {tr("Transfer ownership")}
          </button>
        </div>
      ) : (
        <div className="hub-danger-row">
          <div>
            <strong>{tr("Leave workspace")}</strong>
            <p className="subtle">
              {tr("You will lose access to this workspace and its teams. Your notes stay in the workspace.")}
            </p>
          </div>
          <button type="button" className="button danger" onClick={() => setDialog("leave")}>
            {tr("Leave workspace")}
          </button>
        </div>
      )}
      {isOwner && !candidates.length && (
        <p className="subtle">
          {tr(
            members.some((m) => m.id !== hub.userId)
              ? "The other members’ accounts are deactivated, so they can’t become the owner. Invite someone else, or remove them from the member list."
              : "Invite someone first: ownership can only go to a member of this workspace.",
          )}
        </p>
      )}
      {dialog === "leave" && <LeaveDialog onClose={() => setDialog(null)} handleError={handleError} />}
      {dialog === "transfer" && (
        <TransferDialog
          candidates={candidates}
          onChanged={onChanged}
          onClose={() => setDialog(null)}
          handleError={handleError}
          onNotify={onNotify}
        />
      )}
    </section>
  );
}

function LeaveDialog({ onClose, handleError }: { onClose: () => void; handleError: (e: unknown) => string }) {
  const hub = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Dialog
      alert
      title={tr("Leave {p0}?", { p0: hub.space.name })}
      busy={busy}
      onClose={onClose}
      onSubmit={async () => {
        setBusy(true);
        setError("");
        try {
          await memberService.leaveWorkspace(hub.space.serverId!);
          // Back to the Personal space, which remounts this screen.
          hub.dropWorkspace("You left the workspace.");
        } catch (e) {
          setError(handleError(e));
          setBusy(false);
        }
      }}
      actions={
        <>
          <button type="button" className="button" disabled={busy} onClick={onClose} autoFocus>
            {tr("Stay")}
          </button>
          <button type="submit" className="button danger" disabled={busy}>
            {busy && <Spinner />}
            {busy ? tr("Leaving...") : tr("Leave workspace")}
          </button>
        </>
      }
    >
      <p>
        {tr(
          "You will lose access to its notes, tasks and teams, and your tasks here will be unassigned. Your notes stay in the workspace. To come back, you need a new invitation.",
        )}
      </p>
      <ErrorText error={error} />
    </Dialog>
  );
}

function TransferDialog({
  candidates,
  onChanged,
  onClose,
  handleError,
  onNotify,
}: {
  candidates: Member[];
  onChanged: () => Promise<void>;
  onClose: () => void;
  handleError: (e: unknown) => string;
  onNotify: (text: string) => void;
}) {
  const hub = useWorkspace();
  const ids = { target: useId(), password: useId() };
  const [targetId, setTargetId] = useState(candidates[0]?.id ?? 0);
  const [password, setPassword] = useState("");
  // Google-only accounts have no password: they confirm in this dialog only.
  const [hasPassword, setHasPassword] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    authService
      .getCurrentUser()
      .then(({ user }) => !cancelled && setHasPassword(user.hasPassword !== false))
      .catch(() => !cancelled && setHasPassword(true));
    return () => {
      cancelled = true;
    };
  }, []);
  const target = candidates.find((m) => m.id === targetId);
  const ready = !!target && hasPassword !== null && (!hasPassword || !!password);
  return (
    <Dialog
      alert
      title={tr("Transfer ownership?")}
      busy={busy}
      onClose={onClose}
      onSubmit={async () => {
        if (!ready) return;
        setBusy(true);
        setError("");
        try {
          await memberService.transferOwnership(hub.space.serverId!, targetId, hasPassword ? password : undefined);
          await Promise.all([onChanged(), hub.refreshWorkspace()]);
          onNotify("Ownership transferred");
          onClose();
        } catch (e) {
          setError(handleError(e));
          setPassword("");
          setBusy(false);
        }
      }}
      actions={
        <>
          <button type="button" className="button" disabled={busy} onClick={onClose}>
            {tr("Cancel")}
          </button>
          <button type="submit" className="button danger" disabled={busy || !ready}>
            {busy && <Spinner />}
            {busy ? tr("Transferring...") : tr("Transfer ownership")}
          </button>
        </>
      }
    >
      <p>
        {tr(
          "The new owner becomes an admin and the only one who can delete this workspace. You stay an admin. Only the new owner can undo this.",
        )}
      </p>
      <label htmlFor={ids.target}>
        {tr("New owner")}
        <select id={ids.target} value={targetId} autoFocus onChange={(e) => setTargetId(Number(e.target.value))}>
          {candidates.map((m) => (
            <option key={m.id} value={m.id}>
              {fullName(m)}
              {m.email ? ` (${m.email})` : ""}
            </option>
          ))}
        </select>
      </label>
      {hasPassword && (
        <label htmlFor={ids.password}>
          {tr("Your password")}
          <input
            id={ids.password}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
      )}
      {hasPassword === false && (
        <p className="subtle">{tr("Your account signs in with Google, so no password is needed.")}</p>
      )}
      <ErrorText error={error} />
    </Dialog>
  );
}

function TeamsSection({
  teams,
  members,
  onChanged,
  handleError,
  onNotify,
}: Actions & { teams: ReturnType<typeof useList<Team>>; members: Member[] }) {
  const hub = useWorkspace();
  const isAdmin = hub.access?.role === "admin";
  const [editing, setEditing] = useState<Team | "new" | null>(null);
  const [deleting, setDeleting] = useState<Team | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const list = teams.items;
  const open = list?.find((t) => t.id === openId) ?? null;
  // Team changes also update the team selector (the user's own teams and roles).
  const changed = async () => {
    await onChanged();
    await hub.refreshWorkspace();
  };
  return (
    <>
      <section className="panel hub-teams" aria-busy={!list}>
        <div className="section-title">
          <h2>
            {tr("Teams & shared thinking")}
            {list && <span className="section-count">{list.length}</span>}
          </h2>
          {isAdmin && (
            <button type="button" className="button" onClick={() => setEditing("new")}>
              {tr("+ Create team")}
            </button>
          )}
        </div>
        <p className="subtle">
          {tr("Shared notes are visible only in their selected team. Private notes stay with their author.")}
        </p>
        {!list && <LoadState error={teams.error} onRetry={teams.reload} />}
        {list && !list.length && (
          <p className="hub-empty">
            {isAdmin
              ? tr("No teams yet. Create one to start sharing notes.")
              : tr("No teams yet. An admin can create one.")}
          </p>
        )}
        <div className="hub-team-grid">
          {list?.map((t) => (
            <div key={t.id} className={`hub-team-card ${openId === t.id ? "selected" : ""}`}>
              <h3 dir="auto">{t.name}</h3>
              <p>
                {tr(t.memberCount === 1 ? "{p0} member" : "{p0} members", { p0: t.memberCount })}
                {t.myRole && (
                  <>
                    {" · "}
                    {t.myRole === "lead" ? tr("You lead this team") : tr("You’re in this team")}
                  </>
                )}
              </p>
              <div className="hub-inline-actions">
                <button
                  type="button"
                  className="text-button"
                  aria-expanded={openId === t.id}
                  onClick={() => setOpenId(openId === t.id ? null : t.id)}
                >
                  {openId === t.id ? tr("Hide members") : tr("View members →")}
                </button>
                {isAdmin && (
                  <>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => setEditing(t)}
                      aria-label={tr("Rename {p0}", { p0: t.name })}
                    >
                      {tr("Rename")}
                    </button>
                    <button
                      type="button"
                      className="text-button danger-text"
                      onClick={() => setDeleting(t)}
                      aria-label={tr("Delete {p0}", { p0: t.name })}
                    >
                      {tr("Delete")}
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
        {open && (
          <TeamPanel
            key={open.id}
            team={open}
            members={members}
            onClose={() => setOpenId(null)}
            onChanged={changed}
            handleError={handleError}
            onNotify={onNotify}
          />
        )}
      </section>
      {editing && (
        <TeamNameDialog
          team={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onDone={async (created) => {
            setEditing(null);
            await changed();
            onNotify(editing === "new" ? "Team created" : "Team renamed");
            if (created) setOpenId(created);
          }}
          handleError={handleError}
        />
      )}
      {deleting && (
        <DeleteTeamDialog
          team={deleting}
          onClose={() => setDeleting(null)}
          onDone={async () => {
            if (openId === deleting.id) setOpenId(null);
            setDeleting(null);
            await changed();
            onNotify("Team deleted");
          }}
          handleError={handleError}
        />
      )}
    </>
  );
}

function TeamNameDialog({
  team,
  onClose,
  onDone,
  handleError,
}: {
  team: Team | null;
  onClose: () => void;
  onDone: (createdId: number | null) => Promise<void>;
  handleError: (e: unknown) => string;
}) {
  const hub = useWorkspace();
  const inputId = useId();
  const errorId = useId();
  const [name, setName] = useState(team?.name ?? "");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trimmed = name.trim();
  const invalid = trimmed.length < 2 || trimmed.length > 60;
  return (
    <Dialog
      title={team ? tr("Rename team") : tr("Create a team")}
      busy={busy}
      onClose={onClose}
      onSubmit={async () => {
        setTouched(true);
        if (invalid) return;
        if (team && trimmed === team.name) {
          onClose();
          return;
        }
        setBusy(true);
        setError("");
        try {
          const workspaceId = hub.space.serverId!;
          if (team) {
            await teamService.renameTeam(workspaceId, team.id, trimmed);
            await onDone(null);
          } else {
            await onDone((await teamService.createTeam(workspaceId, trimmed)).id);
          }
        } catch (e) {
          setError(handleError(e));
          setBusy(false);
        }
      }}
      actions={
        <>
          <button type="button" className="button" disabled={busy} onClick={onClose}>
            {tr("Cancel")}
          </button>
          <button type="submit" className="button teal" disabled={busy}>
            {busy && <Spinner />}
            {busy ? tr("Saving...") : team ? tr("Save team") : tr("Create team")}
          </button>
        </>
      }
    >
      {!team && <p>{tr("A place to think together. Add people once it’s created.")}</p>}
      <label htmlFor={inputId}>
        {tr("Team name")}
        <input
          id={inputId}
          dir="auto"
          autoFocus
          maxLength={60}
          value={name}
          aria-invalid={touched && invalid}
          aria-describedby={touched && invalid ? errorId : undefined}
          onBlur={() => setTouched(true)}
          onChange={(e) => setName(e.target.value)}
        />
        {touched && invalid && (
          <span className="auth-field-error" id={errorId}>
            {tr(NAME_ERROR)}
          </span>
        )}
      </label>
      <ErrorText error={error} />
    </Dialog>
  );
}

function DeleteTeamDialog({
  team,
  onClose,
  onDone,
  handleError,
}: {
  team: Team;
  onClose: () => void;
  onDone: () => Promise<void>;
  handleError: (e: unknown) => string;
}) {
  const hub = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Dialog
      alert
      title={tr("Delete {p0}?", { p0: team.name })}
      busy={busy}
      onClose={onClose}
      onSubmit={async () => {
        setBusy(true);
        setError("");
        try {
          await teamService.deleteTeam(hub.space.serverId!, team.id);
          await onDone();
        } catch (e) {
          setError(handleError(e));
          setBusy(false);
        }
      }}
      actions={
        <>
          <button type="button" className="button" disabled={busy} onClick={onClose} autoFocus>
            {tr("Keep team")}
          </button>
          <button type="submit" className="button danger" disabled={busy}>
            {busy && <Spinner />}
            {busy ? tr("Deleting...") : tr("Delete team")}
          </button>
        </>
      }
    >
      <p>
        {tr(
          "Notes shared with this team will become private: only their authors will see them. Its members stay in the workspace. This can’t be undone.",
        )}
      </p>
      {!!team.deletedAuthorNotes && (
        <p>
          <strong>
            {tr("Notes whose authors deleted their account will be deleted for good: {count}", {
              count: localNumber(team.deletedAuthorNotes),
            })}
          </strong>
        </p>
      )}
      <ErrorText error={error} />
    </Dialog>
  );
}

// The members of one team. Admins add anyone with any role, set the lead and remove anyone.
// The team's lead adds and removes plain members. Anyone in the team can leave it.
function TeamPanel({
  team,
  members,
  onClose,
  onChanged,
  handleError,
  onNotify,
}: Actions & { team: Team; members: Member[]; onClose: () => void }) {
  const hub = useWorkspace();
  const workspaceId = hub.space.serverId!;
  const titleId = useId();
  const addId = useId();
  const isAdmin = hub.access?.role === "admin";
  const isLead = team.myRole === "lead";
  const canManage = isAdmin || isLead;
  const teamMembers = useList(() => teamService.listTeamMembers(workspaceId, team.id), [workspaceId, team.id]);
  const [addUserId, setAddUserId] = useState(0);
  const [addRole, setAddRole] = useState<TeamRole>("member");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<TeamMember | null>(null);
  const list = teamMembers.items;
  // Deactivated accounts can't be added to a team.
  const available = members.filter((m) => !m.deactivated && !list?.some((t) => t.id === m.id));
  const run = async (action: () => Promise<void>, message: string) => {
    setBusy(true);
    setError("");
    try {
      await action();
      await Promise.all([teamMembers.reload(), onChanged()]);
      onNotify(message);
      return true;
    } catch (e) {
      setError(handleError(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const canRemove = (m: TeamMember) => isAdmin || m.id === hub.userId || (isLead && m.role === "member");
  return (
    <section className="panel hub-team-panel" aria-labelledby={titleId} aria-busy={busy || !list}>
      <div className="section-title">
        <h2 id={titleId} dir="auto">
          {team.name}
          {list && <span className="section-count">{list.length}</span>}
        </h2>
        <button type="button" className="button hub-quiet-button" onClick={onClose}>
          {tr("Close")}
        </button>
      </div>
      {!list && <LoadState error={teamMembers.error} onRetry={teamMembers.reload} />}
      {list && !list.length && <p className="hub-empty">{tr("No one is in this team yet.")}</p>}
      <ErrorText error={error} />
      {list?.map((m) => {
        const self = m.id === hub.userId;
        const name = fullName(m);
        return (
          <div className="hub-member" key={m.id}>
            <Avatar person={m} />
            <div className="hub-member-name">
              <strong dir="auto">
                {name}
                {self ? tr(" (you)") : ""}
              </strong>
              {m.email && <span>{m.email}</span>}
            </div>
            <DeactivatedBadge person={m} />
            <TeamRoleBadge role={m.role} />
            {isAdmin && (
              <select
                aria-label={tr("Team role for {p0}", { p0: name })}
                value={m.role}
                disabled={busy}
                onChange={(e) => {
                  const role = e.target.value as TeamRole;
                  void run(
                    () => teamService.changeTeamMemberRole(workspaceId, team.id, m.id, role),
                    role === "lead" ? "Team Lead set" : "Team role updated",
                  );
                }}
              >
                <option value="lead">{tr("Team Lead")}</option>
                <option value="member">{tr("Member")}</option>
              </select>
            )}
            {canRemove(m) && (
              <button
                type="button"
                className="text-button danger-text"
                disabled={busy}
                onClick={() => setRemoving(m)}
                aria-label={self ? tr("Leave {p0}", { p0: team.name }) : tr("Remove {p0}", { p0: name })}
              >
                {self ? tr("Leave team") : tr("Remove")}
              </button>
            )}
          </div>
        );
      })}
      {canManage && list && (
        <form
          className="hub-team-add"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!addUserId || busy) return;
            const ok = await run(
              () => teamService.addTeamMember(workspaceId, team.id, addUserId, isAdmin ? addRole : "member"),
              "Added to the team",
            );
            if (ok) {
              setAddUserId(0);
              setAddRole("member");
            }
          }}
        >
          <label htmlFor={addId}>
            {tr("Add a workspace member")}
            <select id={addId} value={addUserId} onChange={(e) => setAddUserId(Number(e.target.value))}>
              <option value={0}>{available.length ? tr("Choose a member") : tr("Everyone is already in this team")}</option>
              {available.map((m) => (
                <option key={m.id} value={m.id}>
                  {fullName(m)}
                </option>
              ))}
            </select>
          </label>
          {isAdmin && (
            <label className="hub-team-add-role">
              {tr("Team role")}
              <select value={addRole} onChange={(e) => setAddRole(e.target.value as TeamRole)}>
                <option value="member">{tr("Member")}</option>
                <option value="lead">{tr("Team Lead")}</option>
              </select>
            </label>
          )}
          <button type="submit" className="button teal" disabled={busy || !addUserId}>
            {tr("Add to team")}
          </button>
        </form>
      )}
      {removing && (
        <Dialog
          alert
          title={
            removing.id === hub.userId
              ? tr("Leave {p0}?", { p0: team.name })
              : tr("Remove {p0} from {p1}?", { p0: fullName(removing), p1: team.name })
          }
          busy={busy}
          onClose={() => setRemoving(null)}
          onSubmit={async () => {
            const self = removing.id === hub.userId;
            const ok = await run(
              () => teamService.removeTeamMember(workspaceId, team.id, removing.id),
              self ? "You left the team" : "Removed from the team",
            );
            if (ok) setRemoving(null);
          }}
          actions={
            <>
              <button type="button" className="button" disabled={busy} onClick={() => setRemoving(null)} autoFocus>
                {tr("Cancel")}
              </button>
              <button type="submit" className="button danger" disabled={busy}>
                {busy && <Spinner />}
                {removing.id === hub.userId ? tr("Leave team") : tr("Remove from team")}
              </button>
            </>
          }
        >
          <p>
            {removing.id === hub.userId
              ? tr(
                  "You stay in the workspace, but no longer see this team’s notes. Your notes shared with the team stay with the team.",
                )
              : tr(
                  "They stay in the workspace, but no longer see this team’s notes. Their own notes shared with the team stay with the team.",
                )}
          </p>
          <ErrorText error={error} />
        </Dialog>
      )}
    </section>
  );
}
