import { useEffect, useId, useState } from "react";
import { ConfirmIdentity, NO_IDENTITY, isConfirmed, saveFile, toInput } from "./AccountData";
import { resetDate } from "./TwoFactorAuth";
import { Dialog, Spinner } from "./WorkspacePeople";
import QrCode from "./components/QrCode";
import { getLocale, localNumber, t } from "./i18n";
import * as twoFactorService from "./services/twoFactorService";
import { settingsErrorMessage } from "./services/userService";
import type { TwoFactorStatus } from "./types/twoFactorTypes";
import type { UserProfile } from "./types/userTypes";

// Settings > Account: two-factor authentication with an authenticator app (backend/TWO_FACTOR.md).

type Step =
  | { kind: "confirm"; action: "setup" | "disable" | "codes" }
  | { kind: "scan"; secret: string; uri: string }
  | { kind: "codes"; codes: string[] };

const FEW_CODES = 3;
const titles = {
  setup: "Turn on two-factor authentication",
  disable: "Turn off two-factor authentication?",
  codes: "Create new recovery codes?",
};
const texts = {
  setup: "You’ll need an authenticator app on your phone, such as Google Authenticator, 1Password or Aegis.",
  disable: "Logging in will only need your password or Google. Your other devices will be logged out.",
  codes: "Your old recovery codes will stop working.",
};

export default function TwoFactorSettings({
  profile,
  onProfile,
}: {
  profile: UserProfile;
  onProfile: (profile: UserProfile) => void;
}) {
  const codeId = useId();
  const [status, setStatus] = useState<TwoFactorStatus | null>(null);
  const [step, setStep] = useState<Step | null>(null);
  const [identity, setIdentity] = useState(NO_IDENTITY);
  const [code, setCode] = useState("");
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = () =>
    twoFactorService
      .getStatus()
      .then(setStatus)
      .catch((caught: unknown) => setError(settingsErrorMessage(caught)));
  useEffect(() => {
    void load();
  }, []);

  const open = (action: "setup" | "disable" | "codes") => {
    setIdentity(NO_IDENTITY);
    setCode("");
    setSaved(false);
    setCopied(false);
    setError("");
    setStep({ kind: "confirm", action });
  };
  const close = () => {
    setStep(null);
    setIdentity(NO_IDENTITY);
    setCode("");
    setError("");
  };
  const changed = async (enabled: boolean) => {
    onProfile({ ...profile, twoFactorEnabled: enabled });
    await load();
  };
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (caught) {
      setError(settingsErrorMessage(caught));
      // A Google confirmation and a code work once.
      setIdentity((now) => ({ ...now, credential: "", code: "" }));
    }
    setBusy(false);
  };
  const submit = () => {
    if (!step) return;
    if (step.kind === "codes") {
      if (saved) close();
      return;
    }
    if (step.kind === "scan") {
      if (!code.trim()) return;
      void run(async () => {
        const codes = await twoFactorService.enable(code);
        setStep({ kind: "codes", codes });
        await changed(true);
      });
      return;
    }
    if (!isConfirmed(profile, identity)) return;
    const input = toInput(profile, identity);
    void run(async () => {
      if (step.action === "setup") setStep({ kind: "scan", ...(await twoFactorService.startSetup(input)) });
      else if (step.action === "codes") {
        setStep({ kind: "codes", codes: await twoFactorService.newRecoveryCodes(input) });
        await load();
      } else {
        await twoFactorService.disable(input);
        close();
        await changed(false);
      }
    });
  };

  const on = status?.enabled ?? false;
  const ready =
    step?.kind === "codes" ? saved : step?.kind === "scan" ? !!code.trim() : isConfirmed(profile, identity);
  const danger = step?.kind === "confirm" && step.action === "disable";
  return (
    <section className="settings-data">
      <h3>{t("Two-factor authentication")}</h3>
      <p>
        {t(
          "After your password or Google, NoteSpark also asks for a code from an app on your phone. Someone who learns your password still can’t log in.",
        )}
      </p>
      {status && status.reset.state !== "none" && (
        <div className="settings-irreversible" role="alert">
          <strong>{t("Someone asked to turn off two-factor authentication without a code.")}</strong>
          <span>
            {t("It can be turned off after {date}. If it wasn’t you, cancel it and change your password.", {
              date: resetDate(status.reset.availableAt),
            })}
          </span>
          <button
            type="button"
            className="button danger"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await twoFactorService.cancelReset();
                await load();
              })
            }
          >
            {t("Cancel the reset")}
          </button>
        </div>
      )}
      {status && (
        <p role="status">
          <strong>
            {on && status.enabledAt
              ? t("On since {date}", { date: new Date(status.enabledAt).toLocaleDateString(getLocale(), { dateStyle: "long" }) })
              : t("Off")}
          </strong>
          {on && <> · {t("Recovery codes left: {count}", { count: localNumber(status.recoveryCodesLeft) })}</>}
        </p>
      )}
      {on && status && status.recoveryCodesLeft <= FEW_CODES && (
        <p className="settings-error">{t("You’re running out of recovery codes. Create new ones now.")}</p>
      )}
      {status && !on && !status.available && <p>{t("Two-factor authentication isn’t available right now.")}</p>}
      <div className="two-factor-buttons">
        {on ? (
          <>
            <button type="button" className="button" onClick={() => open("codes")}>
              {t("New recovery codes")}
            </button>
            <button type="button" className="button danger" onClick={() => open("disable")}>
              {t("Turn off")}
            </button>
          </>
        ) : (
          <button type="button" className="button" disabled={!status?.available} onClick={() => open("setup")}>
            {t("Turn on")}
          </button>
        )}
      </div>
      {error && !step && (
        <p className="settings-error" role="alert">
          {t(error)}
        </p>
      )}
      {step && (
        <Dialog
          key={step.kind}
          title={t(step.kind === "confirm" ? titles[step.action] : step.kind === "scan" ? "Scan this code" : "Save your recovery codes")}
          alert={danger}
          // The codes are shown once: Escape doesn't close them.
          onClose={step.kind === "codes" ? () => {} : close}
          busy={busy}
          onSubmit={submit}
          actions={
            <>
              {step.kind !== "codes" && (
                <button type="button" className="button" disabled={busy} onClick={close}>
                  {t("Cancel")}
                </button>
              )}
              <button type="submit" className={`button ${danger ? "danger" : "primary"}`} disabled={busy || !ready}>
                {busy && <Spinner />}
                {t(danger ? "Turn off" : step.kind === "codes" ? "Done" : step.kind === "scan" ? "Turn on" : "Continue")}
              </button>
            </>
          }
        >
          {step.kind === "confirm" && (
            <>
              <p>{t(texts[step.action])}</p>
              <ConfirmIdentity profile={profile} identity={identity} onChange={setIdentity} busy={busy} />
            </>
          )}
          {step.kind === "scan" && (
            <>
              <p>{t("Scan it with your authenticator app, then enter the 6-digit code the app shows.")}</p>
              <QrCode text={step.uri} label={t("QR code for your authenticator app")} />
              <details className="two-factor-manual">
                <summary>{t("Can’t scan it? Type this key into the app")}</summary>
                <code dir="ltr">{step.secret.match(/.{4}/g)?.join(" ")}</code>
              </details>
              <label htmlFor={codeId}>
                {t("6-digit code")}
                <input
                  id={codeId}
                  className="two-factor-code"
                  dir="ltr"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  maxLength={10}
                  placeholder="123456"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </label>
            </>
          )}
          {step.kind === "codes" && (
            <>
              <p>
                {t(
                  "Each code logs you in once if you lose your phone. They’re shown only now. Keep them somewhere safe, away from your phone.",
                )}
              </p>
              <ul className="two-factor-codes" dir="ltr">
                {step.codes.map((item) => (
                  <li key={item}>
                    <code>{item}</code>
                  </li>
                ))}
              </ul>
              <div className="two-factor-buttons">
                <button
                  type="button"
                  className="button"
                  onClick={() =>
                    navigator.clipboard
                      .writeText(step.codes.join("\n"))
                      .then(() => setCopied(true))
                      .catch(() => setError("Copying didn’t work. Download the codes instead."))
                  }
                >
                  {t(copied ? "Copied" : "Copy")}
                </button>
                <button
                  type="button"
                  className="button"
                  onClick={() => saveFile("notespark-recovery-codes.txt", `NoteSpark\n${step.codes.join("\n")}\n`, "text/plain")}
                >
                  {t("Download")}
                </button>
              </div>
              <label className="two-factor-saved">
                <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
                {t("I saved my recovery codes")}
              </label>
            </>
          )}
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
