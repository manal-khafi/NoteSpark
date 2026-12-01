import { useId, useState } from "react";
import { useWorkspace } from "./WorkspaceHub";
import { LanguageSelector, t, useI18n } from "./i18n";
import { ownerBlockers, passwordRules, strongPassword } from "./accountSecurity";

export function PasswordInput({
  label,
  value,
  onChange,
  current = false,
  error,
  describedBy,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  current?: boolean;
  error?: string;
  describedBy?: string;
}) {
  const [show, setShow] = useState(false);
  const id = useId();
  return (
    <div className="settings-password">
      <label htmlFor={id}>{t(label)}</label>
      <div className="auth-password-input">
        <input
          id={id}
          type={show ? "text" : "password"}
          autoComplete={current ? "current-password" : "new-password"}
          required
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={!!error}
          aria-describedby={
            [describedBy, error ? `${id}-error` : ""].filter(Boolean).join(" ") || undefined
          }
        />
        <button
          type="button"
          className="icon-button auth-eye"
          onClick={() => setShow((v) => !v)}
          aria-label={t(show ? "Hide {field}" : "Show {field}", { field: t(label) })}
          aria-pressed={show}
        >
          <svg
            width="19"
            height="19"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            aria-hidden="true"
          >
            <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
            <circle cx="12" cy="12" r="3" />
            {show && <path d="m3 3 18 18" />}
          </svg>
        </button>
      </div>
      {error && (
        <p className="settings-error" id={`${id}-error`} role="alert">
          {t(error)}
        </p>
      )}
    </div>
  );
}
export function PasswordRules({ value, id }: { value: string; id: string }) {
  return (
    <div className="auth-password-rules" id={id}>
      <span>{t("Password must include:")}</span>
      <ul>
        {passwordRules.map((rule) => (
          <li key={rule.label} className={rule.test(value) ? "rule-complete" : ""}>
            <svg width="14" height="14" viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <circle cx="10" cy="10" r="8" stroke="currentColor" />
              {rule.test(value) && (
                <path d="m6 10 2.5 2.5L14 7" stroke="currentColor" strokeWidth="1.5" />
              )}
            </svg>
            <span>
              {t(rule.label)}
              <span className="sr-only">
                {t(rule.test(value) ? "Requirement met" : "Requirement not yet met")}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
function GoogleReconfirm({
  confirmed,
  onConfirm,
}: {
  confirmed: boolean;
  onConfirm: (value: boolean) => void;
}) {
  const { user } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <div className="settings-google-confirm">
      <p>
        {t(
          "Confirm your identity with your connected Google account. This is a demo; Google is not contacted.",
        )}
      </p>
      <button className="button" type="button" disabled={confirmed} onClick={() => setOpen(true)}>
        {t(confirmed ? "Google identity confirmed" : "Re-confirm with Google")}
      </button>
      {open && (
        <div className="settings-google-picker">
          <strong>{t("Demo Google re-confirmation")}</strong>
          <p dir="auto">{user.email}</p>
          <div className="hub-inline-actions">
            <button
              className="button primary"
              type="button"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                window.setTimeout(() => {
                  onConfirm(true);
                  setOpen(false);
                  setBusy(false);
                }, 650);
              }}
            >
              {t(busy ? "Confirming..." : "Confirm this account")}
            </button>
            <button
              className="text-button"
              type="button"
              disabled={busy}
              onClick={() => {
                setOpen(false);
                onConfirm(false);
              }}
            >
              {t("Cancel")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
export default function Settings() {
  const hub = useWorkspace();
  const { user, account } = hub;
  const { language } = useI18n();
  const [tab, setTab] = useState("Profile");
  const [first, setFirst] = useState(account.firstName);
  const [last, setLast] = useState(account.lastName);
  const [photo, setPhoto] = useState(account.photo);
  const [photoError, setPhotoError] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [googleConfirmed, setGoogleConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deactivate, setDeactivate] = useState(false);
  const [deactivatePassword, setDeactivatePassword] = useState("");
  const [deactivateGoogle, setDeactivateGoogle] = useState(false);
  const rulesId = useId();
  const blockers = ownerBlockers(hub.spaces, user.email);
  const validNames =
    first.trim().length > 0 &&
    last.trim().length > 0 &&
    first.trim().length <= 50 &&
    last.trim().length <= 50;
  const mismatch = confirm.length > 0 && confirm !== password ? "Passwords do not match" : "";
  const resetProfile = () => {
    setFirst(account.firstName);
    setLast(account.lastName);
    setPhoto(account.photo);
    setPhotoError("");
    setError("");
    setMessage("");
  };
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
        {["Profile", "Security", "Language", "Account"].map((item) => (
          <button
            key={item}
            role="tab"
            type="button"
            aria-selected={tab === item}
            aria-controls={`settings-${item}`}
            id={`settings-tab-${item}`}
            className={tab === item ? "selected" : ""}
            onClick={() => {
              setTab(item);
              setMessage("");
              setError("");
              setGoogleConfirmed(false);
            }}
          >
            {t(item)}
          </button>
        ))}
      </div>
      <section
        className="panel settings-panel"
        id={`settings-${tab}`}
        role="tabpanel"
        aria-labelledby={`settings-tab-${tab}`}
      >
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
        {tab === "Profile" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!validNames || photoError) return;
              hub.saveProfile(first.trim(), last.trim(), photo);
              setMessage("Profile updated. Looking good!");
            }}
          >
            <div className="settings-section-heading">
              <h2>{t("A little more you.")}</h2>
              <p>{t("Keep your profile up to date across all your spaces.")}</p>
            </div>
            <div className="settings-photo-row">
              <span className="settings-photo">
                {photo ? (
                  <img src={photo} alt={t("Profile photo preview")} />
                ) : (
                  <span>
                    {first[0]}
                    {last[0]}
                  </span>
                )}
              </span>
              <div>
                <label className="button settings-upload">
                  {t("Upload photo")}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      e.target.value = "";
                      if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
                        setPhotoError("Choose a PNG, JPEG, or WebP image.");
                        return;
                      }
                      if (file.size > 2 * 1024 * 1024) {
                        setPhotoError("Choose an image smaller than 2 MB.");
                        return;
                      }
                      const reader = new FileReader();
                      reader.onload = () => {
                        setPhoto(String(reader.result));
                        setPhotoError("");
                        setMessage("");
                      };
                      reader.onerror = () =>
                        setPhotoError("We couldn’t read this image. Please try another one.");
                      reader.readAsDataURL(file);
                    }}
                  />
                </label>
                <button
                  type="button"
                  className="text-button"
                  disabled={!photo}
                  onClick={() => {
                    setPhoto("");
                    setPhotoError("");
                  }}
                >
                  {t("Remove photo")}
                </button>
                <p className="settings-help">
                  {t("PNG, JPEG or WebP. Up to 2 MB. Stored in this demo session only.")}
                </p>
              </div>
            </div>
            {photoError && (
              <p className="settings-error" role="alert">
                {t(photoError)}
              </p>
            )}
            <div className="settings-name-grid">
              <label>
                {t("First name")}
                <input
                  dir="auto"
                  required
                  maxLength={50}
                  value={first}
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
                  maxLength={50}
                  value={last}
                  onChange={(e) => {
                    setLast(e.target.value);
                    setMessage("");
                  }}
                />
              </label>
            </div>
            {!validNames && (
              <p className="settings-error">
                {t("First and last names are required (up to 50 characters each).")}
              </p>
            )}
            <label>
              {t("Email address")}
              <input type="email" readOnly value={user.email} dir="ltr" />
              <span className="settings-help">
                {t("Your email is linked to your account and cannot be edited here.")}
              </span>
            </label>
            <div className="settings-actions">
              <button type="button" className="button" onClick={resetProfile}>
                {t("Cancel")}
              </button>
              <button
                type="submit"
                className="button primary"
                disabled={!validNames || !!photoError}
              >
                {t("Save changes")}
              </button>
            </div>
          </form>
        )}
        {tab === "Security" && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy || !strongPassword(password) || password !== confirm) return;
              if (!account.hasPassword && !googleConfirmed) {
                setError("Re-confirm your Google account first.");
                return;
              }
              setBusy(true);
              setError("");
              const result = await hub.changePassword(current, password, googleConfirmed);
              setBusy(false);
              if (result) {
                setError(result);
                return;
              }
              setCurrent("");
              setPassword("");
              setConfirm("");
              setGoogleConfirmed(false);
              setMessage("Your password has been updated for this demo session.");
            }}
          >
            <div className="settings-section-heading">
              <h2>{t(account.hasPassword ? "Change password" : "Set a password")}</h2>
              <p>{t("A little extra peace of mind for your ideas.")}</p>
            </div>
            <div className="settings-connection">
              <svg
                width="21"
                height="21"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                aria-hidden="true"
              >
                <path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2" />
              </svg>
              <div>
                <strong>{t("Google connection")}</strong>
                <span>{t(account.googleConnected ? "Connected" : "Not connected")}</span>
              </div>
              <span className={`type-label ${account.googleConnected ? "green" : "gray"}`}>
                {t(account.googleConnected ? "Connected" : "Not connected")}
              </span>
            </div>
            {account.hasPassword ? (
              <>
                <PasswordInput
                  current
                  label="Current password"
                  value={current}
                  onChange={setCurrent}
                />
                <p className="settings-help">
                  {t("Existing demo accounts start with the password NoteSpark1.")}
                </p>
              </>
            ) : (
              <GoogleReconfirm confirmed={googleConfirmed} onConfirm={setGoogleConfirmed} />
            )}
            <PasswordInput
              label="New password"
              value={password}
              onChange={setPassword}
              describedBy={rulesId}
            />
            <PasswordInput
              label="Confirm new password"
              value={confirm}
              onChange={setConfirm}
              error={mismatch}
            />
            <PasswordRules value={password} id={rulesId} />
            <div className="settings-actions">
              <button
                type="button"
                className="button"
                onClick={() => {
                  setCurrent("");
                  setPassword("");
                  setConfirm("");
                  setGoogleConfirmed(false);
                  setMessage("");
                  setError("");
                }}
              >
                {t("Cancel")}
              </button>
              <button
                type="submit"
                className="button primary"
                disabled={
                  busy ||
                  !strongPassword(password) ||
                  confirm !== password ||
                  (account.hasPassword ? !current : !googleConfirmed)
                }
              >
                {t(busy ? "Saving..." : account.hasPassword ? "Change password" : "Set a password")}
              </button>
            </div>
          </form>
        )}
        {tab === "Language" && (
          <div>
            <div className="settings-section-heading">
              <h2>{t("Clarity, in your language.")}</h2>
              <p>
                {t(
                  "Choose the language that feels most like you. Your notes and tags stay exactly as you wrote them.",
                )}
              </p>
            </div>
            <LanguageSelector />
            <div className="settings-language-cards">
              {[
                ["en", "English"],
                ["fr", "Français"],
                ["ar", "العربية"],
              ].map(([code, label]) => (
                <div key={code} className={language === code ? "selected" : ""}>
                  <strong lang={code} dir={code === "ar" ? "rtl" : "ltr"}>
                    {label}
                  </strong>
                  <span>{language === code ? t("Selected") : ""}</span>
                </div>
              ))}
            </div>
            <p className="settings-help">
              {t(
                "Applied instantly and remembered in this browser, including on login and invitation pages.",
              )}
            </p>
          </div>
        )}
        {tab === "Account" && (
          <div>
            <div className="settings-section-heading">
              <h2>{t("Your account, your choice.")}</h2>
              <p>{t("You stay in control of your place in NoteSpark.")}</p>
            </div>
            <div className="settings-danger-zone">
              <span className="eyebrow">{t("DANGER ZONE")}</span>
              <h3>{t("Deactivate account")}</h3>
              <p>
                {t(
                  "Deactivation signs you out and pauses access to all your spaces. Your notes are kept in this demo session. You can request reactivation at your next login, unless an administrator deactivated your account.",
                )}
              </p>
              {blockers.length > 0 && (
                <div className="settings-owner-block" role="alert">
                  <strong>{t("Transfer ownership before you go.")}</strong>
                  <p>
                    {t(
                      "You own a team workspace with other members. Transfer ownership or delete the workspace before deactivating your account.",
                    )}
                  </p>
                  <ul>
                    {blockers.map((s) => (
                      <li key={s.id} dir="auto">
                        {s.name}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <button
                className="button danger"
                disabled={blockers.length > 0}
                onClick={() => {
                  setDeactivate(true);
                  setError("");
                  setDeactivatePassword("");
                  setDeactivateGoogle(false);
                }}
              >
                {t("Deactivate account")}
              </button>
            </div>
          </div>
        )}
      </section>
      {deactivate && (
        <div className="modal-backdrop">
          <form
            className="modal hub-stack"
            role="dialog"
            aria-modal="true"
            aria-labelledby="deactivate-title"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              const result = await hub.deactivateAccount(deactivatePassword, deactivateGoogle);
              setBusy(false);
              if (result) setError(result);
            }}
          >
            <h2 id="deactivate-title">{t("Pause your account?")}</h2>
            <p>
              {t(
                "You’ll be logged out of all spaces in this demo. Your notes will be kept. You may reactivate at your next login. Administrator-deactivated accounts require an administrator to restore access.",
              )}
            </p>
            {account.hasPassword ? (
              <PasswordInput
                current
                label="Confirm your password"
                value={deactivatePassword}
                onChange={setDeactivatePassword}
              />
            ) : (
              <GoogleReconfirm confirmed={deactivateGoogle} onConfirm={setDeactivateGoogle} />
            )}{" "}
            {error && (
              <p className="settings-error" role="alert">
                {t(error)}
              </p>
            )}
            <div className="modal-actions">
              <button
                type="button"
                className="button"
                disabled={busy}
                onClick={() => {
                  setDeactivate(false);
                  setError("");
                }}
              >
                {t("Keep my account")}
              </button>
              <button
                type="submit"
                className="button danger"
                disabled={busy || (account.hasPassword ? !deactivatePassword : !deactivateGoogle)}
              >
                {t(busy ? "Deactivating..." : "Confirm deactivation")}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
