import { useCallback, useEffect, useId, useState } from "react";
import { OwnershipBlockers } from "./AccountSettings";
import { useWorkspace } from "./WorkspaceHub";
import { Dialog, Spinner } from "./WorkspacePeople";
import GoogleSignInButton, { googleClientId } from "./components/GoogleSignInButton";
import { PasswordInput } from "./components/PasswordFields";
import { localNumber, t } from "./i18n";
import * as userService from "./services/userService";
import type { BlockingWorkspace, DeletionPreview, IdentityInput, UserProfile } from "./types/userTypes";

// Settings > Account: "Download my data" and permanent deletion (backend/ACCOUNT_DATA.md). Both
// ask for the password again, or a fresh Google sign-in for an account without one, and for a code
// when two-factor is on.

// Typed exactly, the same in every language (the server checks it too).
const DELETE_WORD = "DELETE";

// code: an app code or a recovery code, when two-factor is on.
type Identity = { password: string; credential: string; code: string };
export const NO_IDENTITY: Identity = { password: "", credential: "", code: "" };
export const isConfirmed = (profile: UserProfile, identity: Identity) =>
  !!(profile.hasPassword ? identity.password : identity.credential) && (!profile.twoFactorEnabled || !!identity.code.trim());
export const toInput = (profile: UserProfile, identity: Identity): IdentityInput => ({
  ...(profile.hasPassword ? { password: identity.password } : { credential: identity.credential }),
  ...(profile.twoFactorEnabled ? { code: identity.code } : {}),
});

type ConfirmProps = {
  profile: UserProfile;
  identity: Identity;
  onChange: (identity: Identity) => void;
  busy: boolean;
};

export function ConfirmIdentity(props: ConfirmProps) {
  const codeId = useId();
  const { profile, identity, onChange } = props;
  return (
    <>
      <FirstStep {...props} />
      {profile.twoFactorEnabled && (
        <label htmlFor={codeId}>
          {t("Code from your authenticator app, or a recovery code")}
          <input
            id={codeId}
            className="two-factor-code"
            dir="ltr"
            autoComplete="one-time-code"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={32}
            value={identity.code}
            onChange={(e) => onChange({ ...identity, code: e.target.value })}
          />
        </label>
      )}
    </>
  );
}

function FirstStep({
  profile,
  identity,
  onChange,
  busy,
}: ConfirmProps) {
  const [unavailable, setUnavailable] = useState(!googleClientId);
  const onLoadError = useCallback(() => setUnavailable(true), []);
  if (profile.hasPassword) {
    return (
      <PasswordInput
        current
        label="Confirm your password"
        value={identity.password}
        onChange={(password) => onChange({ ...identity, password, credential: "" })}
      />
    );
  }
  if (identity.credential) {
    return (
      <p className="settings-success" role="status">
        {t("Google sign-in confirmed.")}
      </p>
    );
  }
  return (
    <div className="hub-stack">
      <p>{t("Continue with your connected Google account to confirm it’s you.")}</p>
      {unavailable ? (
        <p className="settings-error" role="alert">
          {t("Google sign-in is not available right now.")}
        </p>
      ) : (
        <GoogleSignInButton
          busy={busy}
          onCredential={(credential) => onChange({ ...identity, password: "", credential })}
          onLoadError={onLoadError}
        />
      )}
    </div>
  );
}

export function saveFile(name: string, content: string | Blob, type = "application/json") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function ExportData({ profile }: { profile: UserProfile }) {
  const [open, setOpen] = useState(false);
  const [identity, setIdentity] = useState(NO_IDENTITY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const close = () => {
    setOpen(false);
    setIdentity(NO_IDENTITY);
    setError("");
  };
  return (
    <section className="settings-data">
      <h3>{t("Download my data")}</h3>
      <p>
        {t(
          "One JSON file with your profile, every note and comment you wrote, your tasks, tags, workspaces and activity. Other people’s notes, comments, names and addresses are not in it.",
        )}
      </p>
      <button
        type="button"
        className="button"
        onClick={() => {
          setDone(false);
          setOpen(true);
        }}
      >
        {t("Download my data")}
      </button>
      <p role="status">{done ? t("Your file was downloaded. Keep it somewhere private: it holds your notes.") : ""}</p>
      {open && (
        <Dialog
          title={t("Download my data")}
          busy={busy}
          onClose={close}
          onSubmit={async () => {
            if (!isConfirmed(profile, identity)) return;
            setBusy(true);
            setError("");
            try {
              const data = await userService.exportData(toInput(profile, identity));
              saveFile(`notespark-export-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 2));
              close();
              setDone(true);
            } catch (caught) {
              setError(userService.settingsErrorMessage(caught));
              setIdentity((now) => ({ ...now, credential: "", code: "" }));
            }
            setBusy(false);
          }}
          actions={
            <>
              <button type="button" className="button" disabled={busy} onClick={close}>
                {t("Cancel")}
              </button>
              <button type="submit" className="button primary" disabled={busy || !isConfirmed(profile, identity)}>
                {busy && <Spinner />}
                {t(busy ? "Preparing your file..." : "Download")}
              </button>
            </>
          }
        >
          <ConfirmIdentity profile={profile} identity={identity} onChange={setIdentity} busy={busy} />
          {error && (
            <p className="settings-error" role="alert">
              {t(error)}
            </p>
          )}
        </Dialog>
      )}
    </section>
  );
}

function Consequences({ preview }: { preview: DeletionPreview }) {
  const n = localNumber;
  return (
    <div className="settings-consequences">
      <strong>{t("Deleted for good")}</strong>
      <ul>
        <li>{t("Your profile, your Personal space and everything in it")}</li>
        {preview.deletedWorkspaces.map((workspace) => (
          <li key={workspace.id} dir="auto">
            {workspace.otherPeoplesNotes
              ? t("The workspace “{name}” with everything in it, including notes by former members: {count}", {
                  name: workspace.name,
                  count: n(workspace.otherPeoplesNotes),
                })
              : t("The workspace “{name}” with everything in it", { name: workspace.name })}
          </li>
        ))}
        <li>{t("Your private notes in other workspaces: {count}", { count: n(preview.privateNotesDeleted) })}</li>
        <li>{t("Your tasks there that only you can see: {count}", { count: n(preview.tasksDeleted) })}</li>
        <li>{t("Your comments on those notes and tasks: {count}", { count: n(preview.commentsDeleted) })}</li>
      </ul>
      <strong>{t("Kept without your name, for your teams")}</strong>
      <ul>
        <li>{t("Notes you shared with a team: {count}", { count: n(preview.teamNotesKept) })}</li>
        <li>{t("Tasks you created that others can see: {count}", { count: n(preview.tasksKept) })}</li>
        <li>{t("Your comments on notes and tasks that stay: {count}", { count: n(preview.commentsKept) })}</li>
      </ul>
      <p>{t("Your name stays wherever it was typed inside those notes and tasks. Edit or delete them first if you don’t want that.")}</p>
    </div>
  );
}

export function DeleteAccount({ profile }: { profile: UserProfile }) {
  const hub = useWorkspace();
  const wordId = useId();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<DeletionPreview | null>(null);
  const [blockers, setBlockers] = useState<BlockingWorkspace[] | null>(null);
  const [identity, setIdentity] = useState(NO_IDENTITY);
  const [word, setWord] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const close = () => {
    setOpen(false);
    setIdentity(NO_IDENTITY);
    setWord("");
    setError("");
  };
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setPreview(null);
    setBlockers(null);
    userService
      .getDeletionPreview()
      .then((loaded) => {
        if (cancelled) return;
        if (loaded.blockingWorkspaces.length) {
          setBlockers(loaded.blockingWorkspaces);
          close();
        } else setPreview(loaded);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(userService.settingsErrorMessage(caught));
      });
    return () => {
      cancelled = true;
    };
  }, [open]);
  const ready = !!preview && word === DELETE_WORD && isConfirmed(profile, identity);
  return (
    <>
      {blockers && <OwnershipBlockers blockers={blockers} />}
      <div className="settings-danger-zone settings-delete">
        <h3>{t("Delete my account")}</h3>
        <p>
          {t(
            "Permanently deletes your account and your private notes, right away. This can’t be undone. To take a break instead, deactivate your account.",
          )}
        </p>
        <button type="button" className="button danger" onClick={() => setOpen(true)}>
          {t("Delete my account")}
        </button>
      </div>
      {open && (
        <Dialog
          title={t("Delete your account permanently?")}
          alert
          busy={busy}
          onClose={close}
          onSubmit={async () => {
            if (!ready) return;
            setBusy(true);
            setError("");
            try {
              await userService.deleteAccount(toInput(profile, identity), word);
              hub.finishDeletion();
              return;
            } catch (caught) {
              const blocking = userService.ownershipBlockers(caught);
              if (blocking) {
                setBlockers(blocking);
                close();
              } else {
                setError(userService.settingsErrorMessage(caught));
                setIdentity((now) => ({ ...now, credential: "", code: "" }));
              }
            }
            setBusy(false);
          }}
          actions={
            <>
              <button type="button" className="button" disabled={busy} onClick={close} autoFocus>
                {t("Keep my account")}
              </button>
              <button type="submit" className="button danger" disabled={busy || !ready}>
                {busy && <Spinner />}
                {t(busy ? "Deleting..." : "Delete my account forever")}
              </button>
            </>
          }
        >
          <div className="settings-irreversible">
            <strong>{t("This can’t be undone. NoteSpark can’t restore your account or your deleted notes.")}</strong>
            <span>{t("Download your data first if you want a copy.")}</span>
          </div>
          {preview ? (
            <>
              <Consequences preview={preview} />
              <ConfirmIdentity profile={profile} identity={identity} onChange={setIdentity} busy={busy} />
              <label htmlFor={wordId}>
                {t("Type {word} to confirm", { word: DELETE_WORD })}
                <input
                  id={wordId}
                  dir="ltr"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  value={word}
                  onChange={(e) => setWord(e.target.value)}
                />
              </label>
            </>
          ) : (
            !error && (
              <p role="status">
                <Spinner /> {t("Loading...")}
              </p>
            )
          )}
          {error && (
            <p className="settings-error" role="alert">
              {t(error)}
            </p>
          )}
        </Dialog>
      )}
    </>
  );
}
