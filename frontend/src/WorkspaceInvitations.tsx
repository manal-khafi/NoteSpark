import { useId, useRef, useState } from "react";
import type { ClipboardEvent, KeyboardEvent } from "react";
import { getLocale, t as tr, useI18n } from "./i18n";
import { useWorkspace } from "./WorkspaceHub";
import { Dialog, ErrorText, LoadState, Spinner, useList } from "./WorkspacePeople";
import * as invitationService from "./services/invitationService";
import * as memberService from "./services/memberService";
import * as teamService from "./services/teamService";
import type { Invitation, InvitationResult } from "./types/invitationTypes";
import type { TeamRole } from "./types/memberTypes";
import type { WorkspaceRole } from "./types/workspaceTypes";

// Invitations of a team workspace, for its admins. Links returned by the API are kept in this
// component's memory only (for "Copy invitation link"); a reload forgets them, and Resend gives
// a new one.

const MAX_EMAILS = 10;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const splitEmails = (text: string) =>
  text
    .split(/[\s,;]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

const resultCopy: Record<InvitationResult["status"], { label: string; tone: string }> = {
  sent: { label: "Invitation sent", tone: "green" },
  alreadyMember: { label: "Already a member", tone: "gray" },
  alreadyInvited: { label: "Already invited", tone: "blue" },
  failed: { label: "Email not sent. Use Resend to try again.", tone: "orange" },
};

// startInviting: open the invite dialog right away (the dashboard's "Invite people").
export default function WorkspaceInvitations({ onNotify, startInviting = false }: { onNotify: (text: string) => void; startInviting?: boolean }) {
  useI18n();
  const hub = useWorkspace();
  const workspaceId = hub.space.serverId!;
  const list = useList(() => invitationService.listInvitations(workspaceId), [workspaceId]);
  const [links, setLinks] = useState<Record<number, string>>({});
  const [inviting, setInviting] = useState(startInviting);
  const [cancelling, setCancelling] = useState<Invitation | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [rowMessage, setRowMessage] = useState<{ id: number; text: string; error?: boolean } | null>(null);
  const [copyFallback, setCopyFallback] = useState<{ id: number; link: string } | null>(null);
  const handleError = (error: unknown) => {
    if (memberService.lostAccess(error)) {
      hub.dropWorkspace("You no longer have access to this workspace.");
      return "";
    }
    if ((error as { status?: number } | null)?.status === 403) void hub.refreshWorkspace();
    return memberService.peopleErrorMessage(error);
  };
  const rememberLinks = (entries: [number, string][]) => setLinks((all) => ({ ...all, ...Object.fromEntries(entries) }));

  const copy = async (invitation: Invitation) => {
    setCopyFallback(null);
    const link = links[invitation.id];
    if (!link) {
      setRowMessage({
        id: invitation.id,
        text: "The link is only available right after sending. Use Resend to get a new link.",
      });
      return;
    }
    try {
      await navigator.clipboard.writeText(link);
      setRowMessage({ id: invitation.id, text: "Invitation link copied." });
    } catch {
      setCopyFallback({ id: invitation.id, link });
    }
  };
  const resend = async (invitation: Invitation) => {
    setBusyId(invitation.id);
    setRowMessage(null);
    setCopyFallback(null);
    try {
      const result = await invitationService.resendInvitation(workspaceId, invitation.id);
      rememberLinks([[invitation.id, result.link]]);
      await list.reload();
      setRowMessage(
        result.status === "sent"
          ? { id: invitation.id, text: "Invitation resent. The previous link no longer works." }
          : { id: invitation.id, text: "A new link is ready, but the email couldn’t be sent. Copy the link or try again.", error: true },
      );
    } catch (error) {
      setRowMessage({ id: invitation.id, text: handleError(error), error: true });
    } finally {
      setBusyId(null);
    }
  };

  const items = list.items;
  return (
    <section className="panel hub-pending hub-invitations" aria-busy={!items}>
      <div className="section-title">
        <h2>
          {tr("Invitations")}
          {items && <span className="section-count">{items.length}</span>}
        </h2>
        <button type="button" className="button primary" onClick={() => setInviting(true)}>
          {tr("Invite people")}
        </button>
      </div>
      <p className="subtle">{tr("A new perspective makes good ideas better. Invitations expire after 7 days.")}</p>
      {!items && <LoadState error={list.error} onRetry={list.reload} />}
      {items && !items.length && (
        <p className="hub-empty">{tr("No invitations yet. Invite someone to think alongside you.")}</p>
      )}
      {items?.map((i) => {
        const expired = i.status === "expired";
        return (
          <div className="hub-invitation-row" key={i.id} aria-busy={busyId === i.id}>
            <div>
              <strong>{i.email}</strong>
              <span dir="auto">
                {i.workspaceRole === "admin" ? tr("Admin") : tr("Member")}
                {" · "}
                {i.team
                  ? `${i.team.name} · ${i.teamRole === "lead" ? tr("Team Lead") : tr("Member")}`
                  : tr("No team")}
              </span>
              <small>
                {expired ? (
                  <span className="type-label orange">{tr("Expired")}</span>
                ) : (
                  <span className="type-label green">{tr("Pending")}</span>
                )}{" "}
                {tr(expired ? "Expired {p0}" : "Expires {p0}", {
                  p0: new Date(i.expiresAt).toLocaleDateString(getLocale()),
                })}
                {" · "}
                {tr("Invited by {p0}", { p0: `${i.invitedBy.firstName} ${i.invitedBy.lastName}`.trim() })}
              </small>
              {rowMessage?.id === i.id && (
                <p className={rowMessage.error ? "hub-error" : "hub-success"} role={rowMessage.error ? "alert" : "status"}>
                  {tr(rowMessage.text)}
                </p>
              )}
              {copyFallback?.id === i.id && (
                <label className="hub-copy-fallback">
                  {tr("Copy this invitation link")}
                  <input readOnly dir="ltr" value={copyFallback.link} autoFocus onFocus={(e) => e.target.select()} />
                </label>
              )}
            </div>
            <div className="hub-inline-actions">
              {!expired && (
                <button type="button" className="text-button" disabled={busyId !== null} onClick={() => copy(i)}>
                  {tr("Copy invitation link")}
                </button>
              )}
              <button type="button" className="text-button" disabled={busyId !== null} onClick={() => resend(i)}>
                {busyId === i.id && <Spinner />}
                {tr("Resend")}
              </button>
              <button
                type="button"
                className="text-button danger-text"
                disabled={busyId !== null}
                onClick={() => setCancelling(i)}
                aria-label={tr("Cancel the invitation for {p0}", { p0: i.email })}
              >
                {tr("Cancel")}
              </button>
            </div>
          </div>
        );
      })}
      {inviting && (
        <InviteDialog
          onClose={() => setInviting(false)}
          onSent={async (results) => {
            rememberLinks(
              results.flatMap((r) => ("link" in r ? [[r.invitation.id, r.link] as [number, string]] : [])),
            );
            await list.reload();
            const sent = results.filter((r) => r.status === "sent").length;
            if (sent) onNotify(tr(sent === 1 ? "{p0} invitation sent" : "{p0} invitations sent", { p0: sent }));
          }}
          handleError={handleError}
        />
      )}
      {cancelling && (
        <CancelDialog
          invitation={cancelling}
          onClose={() => setCancelling(null)}
          onDone={async () => {
            setCancelling(null);
            await list.reload();
            onNotify("Invitation cancelled");
          }}
          handleError={handleError}
        />
      )}
    </section>
  );
}

function CancelDialog({
  invitation,
  onClose,
  onDone,
  handleError,
}: {
  invitation: Invitation;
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
      title={tr("Cancel this invitation?")}
      busy={busy}
      onClose={onClose}
      onSubmit={async () => {
        setBusy(true);
        setError("");
        try {
          await invitationService.cancelInvitation(hub.space.serverId!, invitation.id);
          await onDone();
        } catch (e) {
          setError(handleError(e));
          setBusy(false);
        }
      }}
      actions={
        <>
          <button type="button" className="button" disabled={busy} onClick={onClose} autoFocus>
            {tr("Keep invitation")}
          </button>
          <button type="submit" className="button danger" disabled={busy}>
            {busy && <Spinner />}
            {tr("Cancel invitation")}
          </button>
        </>
      }
    >
      <p>{tr("The invitation link sent to {p0} will stop working.", { p0: invitation.email })}</p>
      <ErrorText error={error} />
    </Dialog>
  );
}

function InviteDialog({
  onClose,
  onSent,
  handleError,
}: {
  onClose: () => void;
  onSent: (results: InvitationResult[]) => Promise<void>;
  handleError: (e: unknown) => string;
}) {
  const hub = useWorkspace();
  const { language } = useI18n();
  const workspaceId = hub.space.serverId!;
  const teams = useList(() => teamService.listTeams(workspaceId), [workspaceId]);
  const ids = { emails: useId(), hint: useId(), error: useId(), role: useId(), team: useId(), teamRole: useId() };
  const input = useRef<HTMLInputElement>(null);
  const [emails, setEmails] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [workspaceRole, setWorkspaceRole] = useState<WorkspaceRole>("member");
  const [teamId, setTeamId] = useState(0);
  const [teamRole, setTeamRole] = useState<TeamRole>("member");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [results, setResults] = useState<InvitationResult[] | null>(null);

  const addEmails = (text: string) => {
    const next = splitEmails(text);
    if (!next.length) return;
    setEmails((all) => [...new Set([...all, ...next])]);
    setDraft("");
  };
  const all = draft.trim() ? [...new Set([...emails, ...splitEmails(draft)])] : emails;
  const invalid = all.filter((e) => !EMAIL_PATTERN.test(e));
  const leadWithoutTeam = teamRole === "lead" && !teamId;
  const fieldError = !touched
    ? ""
    : !all.length
      ? "Add at least one email address."
      : all.length > MAX_EMAILS
        ? "You can invite up to 10 people at a time."
        : invalid.length
          ? "Fix or remove the highlighted email addresses."
          : "";

  if (results) {
    return (
      <Dialog
        title={tr("Invitations")}
        busy={false}
        onClose={onClose}
        onSubmit={onClose}
        actions={
          <button type="submit" className="button primary" autoFocus>
            {tr("Done")}
          </button>
        }
      >
        <ul className="hub-invite-results" aria-label={tr("Results")}>
          {results.map((r) => (
            <li key={r.email}>
              <span dir="ltr">{r.email}</span>
              <span className={`type-label ${resultCopy[r.status].tone}`}>{tr(resultCopy[r.status].label)}</span>
            </li>
          ))}
        </ul>
      </Dialog>
    );
  }

  return (
    <Dialog
      title={tr("Invite people")}
      busy={busy}
      onClose={onClose}
      onSubmit={async () => {
        setTouched(true);
        const list = all;
        if (!list.length || list.length > MAX_EMAILS || invalid.length || leadWithoutTeam) return;
        setEmails(list);
        setDraft("");
        setBusy(true);
        setError("");
        try {
          const sent = await invitationService.createInvitations(workspaceId, {
            emails: list,
            workspaceRole,
            teamId: teamId || null,
            teamRole: teamId ? teamRole : null,
            language,
          });
          await onSent(sent);
          setResults(sent);
        } catch (e) {
          setError(handleError(e));
        }
        setBusy(false);
      }}
      actions={
        <>
          <button type="button" className="button" disabled={busy} onClick={onClose}>
            {tr("Cancel")}
          </button>
          <button type="submit" className="button primary" disabled={busy}>
            {busy && <Spinner />}
            {busy ? tr("Sending invitations...") : tr("Send invitations")}
          </button>
        </>
      }
    >
      <label htmlFor={ids.emails}>{tr("Email addresses")}</label>
      <div
        className={`hub-chip-input ${fieldError ? "invalid" : ""}`}
        onClick={() => input.current?.focus()}
      >
        {emails.map((email) => {
          const bad = !EMAIL_PATTERN.test(email);
          return (
            <span key={email} className={`hub-chip ${bad ? "invalid" : ""}`} dir="ltr">
              {email}
              {bad && <span className="sr-only"> {tr("(not a valid email address)")}</span>}
              <button
                type="button"
                aria-label={tr("Remove {p0}", { p0: email })}
                disabled={busy}
                onClick={(e) => {
                  e.stopPropagation();
                  setEmails((list) => list.filter((x) => x !== email));
                  input.current?.focus();
                }}
              >
                ×
              </button>
            </span>
          );
        })}
        <input
          id={ids.emails}
          ref={input}
          dir="ltr"
          type="email"
          multiple
          autoFocus
          autoComplete="off"
          spellCheck={false}
          disabled={busy}
          value={draft}
          placeholder={emails.length ? "" : tr("taylor@example.com, robin@example.com")}
          aria-describedby={`${ids.hint}${fieldError ? ` ${ids.error}` : ""}`}
          aria-invalid={!!fieldError}
          onChange={(e) => {
            const value = e.target.value;
            if (/[\s,;]/.test(value)) addEmails(value);
            else setDraft(value);
          }}
          onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
            if (e.key === "Enter" && draft.trim()) {
              e.preventDefault();
              addEmails(draft);
            } else if (e.key === "Backspace" && !draft && emails.length) {
              setEmails((list) => list.slice(0, -1));
            }
          }}
          onPaste={(e: ClipboardEvent<HTMLInputElement>) => {
            e.preventDefault();
            addEmails(`${draft} ${e.clipboardData.getData("text")}`);
          }}
          onBlur={() => addEmails(draft)}
        />
      </div>
      <span className="hub-char-count" id={ids.hint}>
        {tr("Paste or type addresses, separated by commas or spaces. Up to 10 at a time. ({p0}/10)", {
          p0: all.length,
        })}
      </span>
      {fieldError && (
        <span className="auth-field-error" id={ids.error}>
          {tr(fieldError)}
        </span>
      )}
      <div className="hub-invite-options">
        <label htmlFor={ids.role}>
          {tr("Workspace role")}
          <select
            id={ids.role}
            value={workspaceRole}
            disabled={busy}
            onChange={(e) => setWorkspaceRole(e.target.value as WorkspaceRole)}
          >
            <option value="member">{tr("Member")}</option>
            <option value="admin">{tr("Admin")}</option>
          </select>
        </label>
        <label htmlFor={ids.team}>
          {tr("Team (optional)")}
          <select
            id={ids.team}
            value={teamId}
            disabled={busy || !teams.items}
            onChange={(e) => setTeamId(Number(e.target.value))}
          >
            <option value={0}>{tr("No team")}</option>
            {teams.items?.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor={ids.teamRole}>
          {tr("Team role")}
          <select
            id={ids.teamRole}
            value={teamRole}
            disabled={busy}
            aria-invalid={leadWithoutTeam}
            onChange={(e) => setTeamRole(e.target.value as TeamRole)}
          >
            <option value="member">{tr("Member")}</option>
            <option value="lead">{tr("Team Lead")}</option>
          </select>
        </label>
      </div>
      {leadWithoutTeam && <p className="hub-error">{tr("A Team Lead must belong to a team.")}</p>}
      {teams.error && <p className="subtle">{tr("Teams couldn’t load. You can still invite without a team.")}</p>}
      <ErrorText error={error} />
    </Dialog>
  );
}
