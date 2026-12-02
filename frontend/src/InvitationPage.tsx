import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import GoogleSignInButton, { googleClientId } from "./components/GoogleSignInButton";
import { LanguageSelector, getLocale, t as tr, useI18n } from "./i18n";
import { forgetInvitationToken, previewOnce } from "./invitationLink";
import { useWorkspace } from "./WorkspaceHub";
import * as invitationService from "./services/invitationService";
import type { InvitationErrorState } from "./services/invitationService";
import type { InvitationPreview } from "./types/invitationTypes";

// The page an invitation email opens (FRONTEND_URL/invitation?token=...). It shows the
// invitation, then lets the right account accept or decline it. Logged-out visitors log in,
// register or continue with Google, and come back here afterwards (see invitationLink.ts).

type State =
  | { kind: "loading" }
  | { kind: "ready"; preview: InvitationPreview }
  | { kind: "declinedNow" }
  | { kind: "failed"; reason: InvitationErrorState };

const finalCopy: Record<string, { title: string; text: string }> = {
  invalid: {
    title: "This invitation link isn’t valid.",
    text: "The link may be incomplete, or a newer invitation replaced it. Ask the person who invited you to send it again.",
  },
  expired: {
    title: "This invitation has expired.",
    text: "Invitations are valid for 7 days. Ask the person who invited you to send a new one.",
  },
  cancelled: {
    title: "This invitation was cancelled.",
    text: "The person who invited you cancelled it. Ask them if you still need access.",
  },
  accepted: {
    title: "This invitation was already used.",
    text: "It has already been accepted. If it was you, the workspace is in your workspace list.",
  },
  declined: {
    title: "This invitation was declined.",
    text: "It can’t be used anymore. Ask the person who invited you to send a new one.",
  },
  declinedNow: {
    title: "Invitation declined.",
    text: "You won’t join this workspace. Nothing else changed.",
  },
  error: {
    title: "Something went wrong.",
    text: "We couldn’t complete this. Please try again in a moment.",
  },
};

const sameEmail = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// Shown over the app or the login screens while an invitation is open.
export function ServerInvitation() {
  const hub = useWorkspace();
  return hub.serverInvite.open ? <InvitationPage key={hub.serverInvite.token} /> : null;
}

export default function InvitationPage() {
  useI18n();
  const hub = useWorkspace();
  const token = hub.serverInvite.token ?? "";
  const [state, setState] = useState<State>({ kind: "loading" });
  const [busy, setBusy] = useState<"accept" | "decline" | "switch" | null>(null);
  const [actionError, setActionError] = useState("");
  const [wrongAccount, setWrongAccount] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleError, setGoogleError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);

  const load = useCallback(
    (retry = false) => {
      setState({ kind: "loading" });
      previewOnce(token, retry)
        .then((preview) => setState({ kind: "ready", preview }))
        .catch((error: unknown) => setState({ kind: "failed", reason: invitationService.invitationErrorState(error) }));
    },
    [token],
  );
  useEffect(() => load(), [load]);
  useEffect(() => heading.current?.focus(), [state.kind, wrongAccount]);
  // A link that can never work again is not kept for later (the page stays until closed).
  const isFinal = state.kind === "declinedNow" || (state.kind === "failed" && state.reason !== "network");
  useEffect(() => {
    if (isFinal) forgetInvitationToken();
  }, [isFinal]);

  const close = () => {
    if (!busy) hub.closeInvite();
  };
  const preview = state.kind === "ready" ? state.preview : null;
  const isWrongAccount = !!preview && hub.loggedIn && (wrongAccount || !sameEmail(hub.user.email, preview.email));

  const respond = async (action: "accept" | "decline") => {
    if (!preview || busy) return;
    setBusy(action);
    setActionError("");
    try {
      if (action === "accept") {
        const result = await invitationService.acceptInvitation(token);
        const name = result.workspace.name;
        await hub.joinWorkspace(
          result.workspace,
          result.alreadyMember
            ? tr("You’re already a member of {p0}.", { p0: name })
            : result.teamRemoved
              ? tr("You joined {p0}. The team you were invited to no longer exists.", { p0: name })
              : tr("You joined {p0}.", { p0: name }),
        );
        return;
      }
      await invitationService.declineInvitation(token);
      setState({ kind: "declinedNow" });
    } catch (error) {
      const reason = invitationService.invitationErrorState(error);
      if (reason === "wrongAccount") setWrongAccount(true);
      else if (reason === "needsLogin") hub.inviteToAuth("Login", preview.email);
      else if (reason === "network") setActionError("We couldn’t reach the server. Check your connection and try again.");
      else setState({ kind: "failed", reason });
    }
    setBusy(null);
  };

  const switchAccount = async () => {
    if (!preview) return;
    setBusy("switch");
    await hub.signOut();
    hub.inviteToAuth("Login", preview.email);
    setBusy(null);
  };

  const final =
    state.kind === "declinedNow"
      ? finalCopy.declinedNow
      : state.kind === "failed" && state.reason !== "network"
        ? (finalCopy[state.reason] ?? finalCopy.error)
        : null;

  const title =
    state.kind === "loading"
      ? "Opening your invitation…"
      : state.kind === "failed" && state.reason === "network"
        ? "We couldn’t load this invitation."
        : final
          ? final.title
          : isWrongAccount
            ? "This invitation is for another account."
            : "Good thinking, together.";

  return createPortal(
    <div className="modal-backdrop">
      <section
        className="modal invitation-page"
        role="dialog"
        aria-modal="true"
        aria-labelledby="server-invitation-title"
        aria-busy={state.kind === "loading" || !!busy}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            close();
          }
        }}
      >
        <div className="section-title">
          <span className="eyebrow teal">{tr("A SPACE FOR YOUR IDEAS")}</span>
          <div className="invitation-top-actions">
            <LanguageSelector compact />
            <button className="icon-button" aria-label={tr("Close invitation")} disabled={!!busy} onClick={close}>
              ×
            </button>
          </div>
        </div>
        <h2 id="server-invitation-title" ref={heading} tabIndex={-1}>
          {tr(title)}
        </h2>

        {state.kind === "loading" && (
          <p className="invitation-status" role="status">
            <span className="auth-spinner" aria-hidden="true" /> {tr("Loading...")}
          </p>
        )}

        {state.kind === "failed" && state.reason === "network" && (
          <div className="hub-stack">
            <p className="hub-error" role="alert">
              {tr("Check your connection and try again.")}
            </p>
            <div className="modal-actions">
              <button type="button" className="button" onClick={close}>
                {tr("Close")}
              </button>
              <button type="button" className="button primary" onClick={() => load(true)}>
                {tr("Try again")}
              </button>
            </div>
          </div>
        )}

        {final && (
          <div className="hub-stack">
            <p role="status">{tr(final.text)}</p>
            <div className="modal-actions">
              <button type="button" className="button primary" onClick={close}>
                {hub.loggedIn ? tr("Back to my spaces") : tr("Close")}
              </button>
            </div>
          </div>
        )}

        {preview && (
          <>
            <p>
              {tr("{p0} invited {p1} to join {p2}.", {
                p0: preview.inviterFirstName,
                p1: preview.email,
                p2: preview.workspaceName,
              })}
            </p>
            <dl className="invitation-details">
              <div>
                <dt>{tr("Workspace")}</dt>
                <dd dir="auto">{preview.workspaceName}</dd>
              </div>
              <div>
                <dt>{tr("Workspace role")}</dt>
                <dd>{preview.workspaceRole === "admin" ? tr("Admin") : tr("Member")}</dd>
              </div>
              {preview.team && (
                <div>
                  <dt>{tr("Team")}</dt>
                  <dd dir="auto">
                    {preview.team.name} · {preview.team.role === "lead" ? tr("Team Lead") : tr("Member")}
                  </dd>
                </div>
              )}
              <div>
                <dt>{tr("Expires")}</dt>
                <dd>{new Date(preview.expiresAt).toLocaleDateString(getLocale())}</dd>
              </div>
            </dl>

            {!hub.loggedIn ? (
              <div className="hub-stack invitation-auth">
                <p>{tr("Log in or create an account with {p0} to respond.", { p0: preview.email })}</p>
                <div className="modal-actions">
                  <button type="button" className="button" onClick={() => hub.inviteToAuth("Register", preview.email)}>
                    {tr("Create an account")}
                  </button>
                  <button
                    type="button"
                    className="button primary"
                    onClick={() => hub.inviteToAuth("Login", preview.email)}
                  >
                    {tr("Log in")}
                  </button>
                </div>
                {googleClientId && (
                  <>
                    <div className="auth-or">{tr("or")}</div>
                    <GoogleSignInButton
                      busy={googleBusy}
                      onLoadError={() =>
                        setGoogleError("Google sign-in couldn’t load. Check your connection and try again.")
                      }
                      onCredential={async (credential) => {
                        setGoogleBusy(true);
                        setGoogleError("");
                        // On success the hub logs in and shows this invitation again.
                        setGoogleError(await hub.signInWithGoogleCredential(credential));
                        setGoogleBusy(false);
                      }}
                    />
                  </>
                )}
                {googleError && (
                  <p className="hub-error" role="alert">
                    {tr(googleError)}
                  </p>
                )}
              </div>
            ) : isWrongAccount ? (
              <div className="hub-stack">
                <p className="hub-error" role="alert">
                  {tr("You’re logged in as {p0}. Log in with the invited email address to accept.", {
                    p0: hub.user.email,
                  })}
                </p>
                <div className="modal-actions">
                  <button type="button" className="button" disabled={!!busy} onClick={close}>
                    {tr("Close")}
                  </button>
                  <button type="button" className="button primary" disabled={!!busy} onClick={switchAccount}>
                    {busy === "switch" && <span className="auth-spinner" aria-hidden="true" />}
                    {tr("Log out and switch account")}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <p className="subtle">
                  {tr("Logged in as {p0}. Accepting adds this workspace; your Personal space stays private.", {
                    p0: hub.user.email,
                  })}
                </p>
                {actionError && (
                  <p className="hub-error" role="alert">
                    {tr(actionError)}
                  </p>
                )}
                <div className="modal-actions">
                  <button type="button" className="button" disabled={!!busy} onClick={() => respond("decline")}>
                    {busy === "decline" && <span className="auth-spinner" aria-hidden="true" />}
                    {busy === "decline" ? tr("Declining...") : tr("Decline")}
                  </button>
                  <button
                    type="button"
                    className="button primary"
                    disabled={!!busy}
                    onClick={() => respond("accept")}
                  >
                    {busy === "accept" && <span className="auth-spinner" aria-hidden="true" />}
                    {busy === "accept" ? tr("Joining workspace...") : tr("Accept invitation")}
                  </button>
                </div>
              </>
            )}
          </>
        )}
      </section>
    </div>,
    document.body,
  );
}
