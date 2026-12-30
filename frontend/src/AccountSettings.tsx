import { useEffect, useId, useState } from "react";
import { useWorkspace } from "./WorkspaceHub";
import { Dialog, Spinner } from "./WorkspacePeople";
import { t, useI18n } from "./i18n";
import { strongPassword } from "./accountSecurity";
import AiLevelForm from "./components/AiLevelForm";
import { parseAiLevel } from "./aiLevel";
import { PasswordInput, PasswordRules } from "./components/PasswordFields";
import * as authService from "./services/authService";
import * as userService from "./services/userService";
import type { Language } from "./types/authTypes";
import type { BlockingWorkspace, UserProfile } from "./types/userTypes";
import { AccountActivity } from "./ActivityLog";
import { DeleteAccount, ExportData } from "./AccountData";
import TwoFactorSettings from "./TwoFactorSettings";
import InstallApp from "./pwa/InstallApp";

// Settings for a real account (server session): profile, password, language and deactivation.
// Every change goes through /api/users/me; the email address is read-only.

const TABS = ["Profile", "Password", "Language", "AI", "Account"] as const;
type Tab = (typeof TABS)[number];
const NAME_MAX = 100;
const LANGUAGES: { code: Language; label: string }[] = [
  { code: "en", label: "English" },
  { code: "fr", label: "Français" },
  { code: "ar", label: "العربية" },
];

function Feedback({ message, error }: { message: string; error: string }) {
  return (
    <>
      {message && (
        <div className="settings-success" role="status">
          {t(message)}
        </div>
      )}
      {error && (
        <div className="settings-error" role="alert">
          {t(error)}
        </div>
      )}
    </>
  );
}

export default function AccountSettings() {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<Tab>("Profile");

  useEffect(() => {
    let cancelled = false;
    setLoadError("");
    userService
      .getProfile()
      .then((loaded) => {
        if (!cancelled) setProfile(loaded);
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(userService.settingsErrorMessage(error));
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return (
    <div className="settings-page">
      <div className="page-heading">
        <div>
          <span className="eyebrow teal">{t("MAKE YOURSELF AT HOME")}</span>
          <h1>{t("Settings")}</h1>
          <p>{t("Your profile, your preferences, your peace of mind.")}</p>
        </div>
      </div>
      <div className="settings-tabs" role="tablist" aria-label={t("Settings sections")}>
        {TABS.map((item) => (
          <button
            key={item}
            role="tab"
            type="button"
            aria-selected={tab === item}
            aria-controls={`settings-${item}`}
            id={`settings-tab-${item}`}
            className={tab === item ? "selected" : ""}
            onClick={() => setTab(item)}
          >
            {t(item === "AI" ? "AI & privacy" : item)}
          </button>
        ))}
      </div>
      <section
        className="panel settings-panel"
        id={`settings-${tab}`}
        role="tabpanel"
        aria-labelledby={`settings-tab-${tab}`}
        aria-busy={!profile && !loadError}
      >
        {!profile ? (
          loadError ? (
            <div className="hub-stack">
              <div className="settings-error" role="alert">
                {t(loadError)}
              </div>
              <div>
                <button type="button" className="button" onClick={() => setAttempt((n) => n + 1)}>
                  {t("Try again")}
                </button>
              </div>
            </div>
          ) : (
            <p className="invitation-status" role="status">
              <Spinner /> {t("Loading...")}
            </p>
          )
        ) : tab === "Profile" ? (
          <ProfileSection profile={profile} onSaved={setProfile} />
        ) : tab === "Password" ? (
          <PasswordSection profile={profile} />
        ) : tab === "Language" ? (
          <LanguageSection />
        ) : tab === "AI" ? (
          <AiSection profile={profile} onSaved={setProfile} />
        ) : (
          <AccountSection profile={profile} onProfile={setProfile} />
        )}
      </section>
    </div>
  );
}

function ProfileSection({ profile, onSaved }: { profile: UserProfile; onSaved: (profile: UserProfile) => void }) {
  const hub = useWorkspace();
  const [first, setFirst] = useState(profile.firstName);
  const [last, setLast] = useState(profile.lastName);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const errorId = useId();
  const firstTrim = first.trim();
  const lastTrim = last.trim();
  const changed = firstTrim !== profile.firstName || lastTrim !== profile.lastName;
  // Only a changed field is sent, so an account with no last name (some Google accounts) can
  // still change its first name.
  const invalid =
    !firstTrim ||
    (lastTrim !== profile.lastName && !lastTrim) ||
    firstTrim.length > NAME_MAX ||
    lastTrim.length > NAME_MAX;
  const initials = `${profile.firstName[0] ?? ""}${profile.lastName[0] ?? ""}`.toUpperCase();

  return (
    <form
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy || invalid || !changed) return;
        setBusy(true);
        setMessage("");
        setError("");
        try {
          const saved = await userService.updateProfile({
            ...(firstTrim !== profile.firstName ? { firstName: firstTrim } : {}),
            ...(lastTrim !== profile.lastName ? { lastName: lastTrim } : {}),
          });
          onSaved(saved);
          setFirst(saved.firstName);
          setLast(saved.lastName);
          // Shows the new name across the app (top bar, member lists in this session).
          hub.saveProfile(saved.firstName, saved.lastName, saved.avatarUrl ?? "");
          setMessage("Profile updated. Looking good!");
        } catch (caught) {
          setError(userService.settingsErrorMessage(caught));
        }
        setBusy(false);
      }}
    >
      <div className="settings-section-heading">
        <h2>{t("A little more you.")}</h2>
        <p>{t("Keep your profile up to date across all your spaces.")}</p>
      </div>
      <Feedback message={message} error={error} />
      <div className="settings-photo-row">
        <span className="settings-photo">
          {profile.avatarUrl ? (
            <img src={profile.avatarUrl} alt={t("Your profile photo")} referrerPolicy="no-referrer" />
          ) : (
            <span aria-hidden="true">{initials}</span>
          )}
        </span>
        <p className="settings-help">
          {t(
            profile.avatarUrl
              ? "Your photo comes from your Google account."
              : "Your initials are shown in place of a photo.",
          )}
        </p>
      </div>
      <div className="settings-name-grid">
        <label>
          {t("First name")}
          <input
            dir="auto"
            required
            maxLength={NAME_MAX}
            autoComplete="given-name"
            value={first}
            aria-invalid={!firstTrim}
            aria-describedby={invalid ? errorId : undefined}
            onChange={(e) => {
              setFirst(e.target.value);
              setMessage("");
            }}
          />
        </label>
        <label>
          {t("Last name")}
          <input
            dir="auto"
            required
            maxLength={NAME_MAX}
            autoComplete="family-name"
            value={last}
            aria-invalid={lastTrim !== profile.lastName && !lastTrim}
            aria-describedby={invalid ? errorId : undefined}
            onChange={(e) => {
              setLast(e.target.value);
              setMessage("");
            }}
          />
        </label>
      </div>
      {invalid && (
        <p className="settings-error" id={errorId}>
          {t("First and last names are required (up to 100 characters each).")}
        </p>
      )}
      <label>
        <span className="settings-email-label">
          {t("Email address")}
          {profile.emailVerified ? (
            <span className="type-label green">{t("Verified")}</span>
          ) : (
            <span className="type-label gray">{t("Not verified")}</span>
          )}
        </span>
        <input type="email" readOnly aria-readonly="true" value={profile.email} dir="ltr" />
        <span className="settings-help">
          {t("Your email is linked to your account and cannot be edited here.")}
        </span>
      </label>
      <div className="settings-actions">
        <button
          type="button"
          className="button"
          disabled={busy || !changed}
          onClick={() => {
            setFirst(profile.firstName);
            setLast(profile.lastName);
            setError("");
            setMessage("");
          }}
        >
          {t("Cancel")}
        </button>
        <button type="submit" className="button primary" disabled={busy || invalid || !changed}>
          {busy && <Spinner />}
          {t(busy ? "Saving..." : "Save changes")}
        </button>
      </div>
    </form>
  );
}

function PasswordSection({ profile }: { profile: UserProfile }) {
  const { language } = useI18n();
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const rulesId = useId();
  const mismatch = confirm.length > 0 && confirm !== password ? "Passwords do not match" : "";
  const clear = () => {
    setCurrent("");
    setPassword("");
    setConfirm("");
  };

  const connection = (
    <div className="settings-connection">
      <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
        <path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2" />
      </svg>
      <div>
        <strong>{t("Google connection")}</strong>
        <span>{t(profile.hasGoogle ? "You can sign in with Google." : "You don’t sign in with Google.")}</span>
      </div>
      <span className={`type-label ${profile.hasGoogle ? "green" : "gray"}`}>
        {t(profile.hasGoogle ? "Connected" : "Not connected")}
      </span>
    </div>
  );

  if (!profile.hasPassword) {
    return (
      <div>
        <div className="settings-section-heading">
          <h2>{t("You sign in with Google")}</h2>
          <p>{t("Your account has no password yet. We can email you a link to set one; Google sign-in keeps working.")}</p>
        </div>
        <Feedback message={message} error={error} />
        {connection}
        <div className="settings-actions">
          <button
            type="button"
            className="button primary"
            disabled={busy || !!message}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await authService.forgotPassword(profile.email, language);
                setMessage("Check your inbox: we sent you a link to set a password. It expires in 1 hour.");
              } catch (caught) {
                setError(authService.resendErrorMessage(caught));
              }
              setBusy(false);
            }}
          >
            {busy && <Spinner />}
            {t(busy ? "Sending..." : "Send me a link to set a password")}
          </button>
        </div>
      </div>
    );
  }

  const ready = !!current && strongPassword(password) && confirm === password;
  return (
    <form
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy || !ready) return;
        setBusy(true);
        setMessage("");
        setError("");
        try {
          await userService.changePassword(current, password);
          clear();
          setMessage("Your password was changed. You’re still logged in here; other devices were logged out.");
        } catch (caught) {
          setError(userService.settingsErrorMessage(caught));
        }
        setBusy(false);
      }}
    >
      <div className="settings-section-heading">
        <h2>{t("Change password")}</h2>
        <p>{t("A little extra peace of mind for your ideas.")}</p>
      </div>
      <Feedback message={message} error={error} />
      {connection}
      <PasswordInput current label="Current password" value={current} onChange={setCurrent} />
      <PasswordInput label="New password" value={password} onChange={setPassword} describedBy={rulesId} />
      <PasswordInput label="Confirm new password" value={confirm} onChange={setConfirm} error={mismatch} />
      <PasswordRules value={password} id={rulesId} />
      <div className="settings-actions">
        <button
          type="button"
          className="button"
          disabled={busy}
          onClick={() => {
            clear();
            setMessage("");
            setError("");
          }}
        >
          {t("Cancel")}
        </button>
        <button type="submit" className="button primary" disabled={busy || !ready}>
          {busy && <Spinner />}
          {t(busy ? "Saving..." : "Change password")}
        </button>
      </div>
    </form>
  );
}

function LanguageSection() {
  const hub = useWorkspace();
  const { language, setLanguage } = useI18n();
  const headingId = useId();
  return (
    <div>
      <div className="settings-section-heading">
        <h2 id={headingId}>{t("Clarity, in your language.")}</h2>
        <p>
          {t(
            "Choose the language that feels most like you. Your notes and tags stay exactly as you wrote them.",
          )}
        </p>
      </div>
      <div className="settings-language-cards" role="radiogroup" aria-labelledby={headingId}>
        {LANGUAGES.map(({ code, label }) => (
          <label key={code} className={language === code ? "selected" : ""}>
            <input
              type="radio"
              className="sr-only"
              name="settings-language"
              value={code}
              checked={language === code}
              onChange={() => setLanguage(code)}
            />
            <strong lang={code} dir={code === "ar" ? "rtl" : "ltr"}>
              {label}
            </strong>
            <span>{language === code ? t("Selected") : ""}</span>
          </label>
        ))}
      </div>
      <p className="settings-help" role="status">
        {hub.languageStatus === "saving"
          ? t("Saving...")
          : hub.languageStatus === "saved"
            ? t("Saved to your account. It’s used when you log in and for your emails.")
            : hub.languageStatus === "idle"
              ? t("Applied instantly and saved to your account, for every device and for your emails.")
              : ""}
      </p>
      {hub.languageStatus === "error" && (
        <div className="settings-error" role="alert">
          {t("We couldn’t save your language to your account.")}{" "}
          <button type="button" className="text-button" onClick={hub.retryLanguage}>
            {t("Try again")}
          </button>
        </div>
      )}
    </div>
  );
}

function AiSection({ profile, onSaved }: { profile: UserProfile; onSaved: (profile: UserProfile) => void }) {
  const headingId = useId();
  return (
    <div>
      <div className="settings-section-heading">
        <h2 id={headingId}>{t("How AI may use your notes")}</h2>
        <p>
          {t(
            "This applies when you use “Structure with AI”, and to notes you wrote when a workspace admin uses it. A workspace can be stricter: the strictest setting always applies.",
          )}
        </p>
      </div>
      <AiLevelForm
        value={parseAiLevel(profile.aiLevel)}
        labelledBy={headingId}
        onSave={async (aiLevel) => {
          try {
            onSaved(await userService.updateProfile({ aiLevel }));
            return "";
          } catch (error) {
            return userService.settingsErrorMessage(error);
          }
        }}
      />
    </div>
  );
}

function AccountSection({ profile, onProfile }: { profile: UserProfile; onProfile: (profile: UserProfile) => void }) {
  const hub = useWorkspace();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [typedEmail, setTypedEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [blockers, setBlockers] = useState<BlockingWorkspace[] | null>(null);
  const emailId = useId();
  const confirmed = profile.hasPassword
    ? !!password
    : typedEmail.trim().toLowerCase() === profile.email.toLowerCase();
  const close = () => {
    setOpen(false);
    setPassword("");
    setTypedEmail("");
    setError("");
  };

  return (
    <div>
      <div className="settings-section-heading">
        <h2>{t("Your account, your choice.")}</h2>
        <p>{t("You stay in control of your place in NoteSpark.")}</p>
      </div>
      <InstallApp />
      <AccountActivity />
      <TwoFactorSettings profile={profile} onProfile={onProfile} />
      <ExportData profile={profile} />
      {blockers && <OwnershipBlockers blockers={blockers} />}
      <div className="settings-danger-zone">
        <span className="eyebrow">{t("DANGER ZONE")}</span>
        <h3>{t("Deactivate my account")}</h3>
        <p>
          {t(
            "Deactivating logs you out everywhere and pauses your access. Nothing is deleted: your notes, tasks and workspaces are kept, and you can reactivate your account by logging in again.",
          )}
        </p>
        <button type="button" className="button danger" onClick={() => setOpen(true)}>
          {t("Deactivate my account")}
        </button>
      </div>
      <DeleteAccount profile={profile} />
      {open && (
        <Dialog
          title={t("Deactivate your account?")}
          alert
          busy={busy}
          onClose={close}
          onSubmit={async () => {
            if (!confirmed) return;
            setBusy(true);
            setError("");
            try {
              await userService.deactivateAccount(
                profile.hasPassword ? { password } : { confirmEmail: typedEmail.trim() },
              );
              hub.finishDeactivation();
              return;
            } catch (caught) {
              const blocking = userService.ownershipBlockers(caught);
              if (blocking) {
                setBlockers(blocking);
                close();
              } else {
                setError(userService.settingsErrorMessage(caught));
              }
            }
            setBusy(false);
          }}
          actions={
            <>
              <button type="button" className="button" disabled={busy} onClick={close}>
                {t("Keep my account")}
              </button>
              <button type="submit" className="button danger" disabled={busy || !confirmed}>
                {busy && <Spinner />}
                {t(busy ? "Deactivating..." : "Deactivate my account")}
              </button>
            </>
          }
        >
          <p>
            {t(
              "You’ll be logged out on every device. Your notes, tasks and workspaces are kept, and other members still see you, marked as deactivated. Log in again any time to reactivate your account.",
            )}
          </p>
          {profile.hasPassword ? (
            <PasswordInput current autoFocus label="Confirm your password" value={password} onChange={setPassword} />
          ) : (
            <label htmlFor={emailId}>
              {t("Type your email address to confirm: {p0}", { p0: profile.email })}
              <input
                id={emailId}
                type="email"
                dir="ltr"
                autoFocus
                autoComplete="off"
                value={typedEmail}
                onChange={(e) => setTypedEmail(e.target.value)}
              />
            </label>
          )}
          {error && (
            <p className="settings-error" role="alert">
              {t(error)}
            </p>
          )}
        </Dialog>
      )}
    </div>
  );
}

export function OwnershipBlockers({ blockers }: { blockers: BlockingWorkspace[] }) {
  return (
    <div className="settings-owner-block" role="alert">
      <strong>{t("Transfer ownership before you go.")}</strong>
      <p>
        {t(
          "You own team workspaces that still have other members. In each one, transfer ownership to another member (Workspace → Your membership) or remove the other members, then try again.",
        )}
      </p>
      <ul>
        {blockers.map((workspace) => (
          <li key={workspace.id} dir="auto">
            {workspace.name}
          </li>
        ))}
      </ul>
    </div>
  );
}
