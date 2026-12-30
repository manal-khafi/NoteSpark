import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useWorkspace } from "./WorkspaceHub";
import { LanguageSelector, getLocale, t as tr, useI18n } from "./i18n";
import * as twoFactorService from "./services/twoFactorService";
import type { TwoFactorLink } from "./twoFactorLink";
import type { ResetStatus } from "./types/twoFactorTypes";

// The login screens of two-factor authentication: the code after the password or Google, the
// reset for someone who lost everything, and the pages its emails open.

export const resetDate = (iso: string) =>
  new Date(iso).toLocaleString(getLocale(), { dateStyle: "long", timeStyle: "short" });

function Frame({
  brand,
  title,
  text,
  busy,
  onSubmit,
  children,
}: {
  brand: ReactNode;
  title: string;
  text: string;
  busy: boolean;
  onSubmit: () => void;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [title]);
  return (
    <form
      className="auth-flow"
      noValidate
      aria-busy={busy}
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) onSubmit();
      }}
    >
      <div className="auth-language">
        <LanguageSelector />
      </div>
      <div className="mobile-brand">{brand}</div>
      <span className="eyebrow teal">{tr("TWO-FACTOR AUTHENTICATION")}</span>
      <h1 ref={heading} tabIndex={-1}>
        {tr(title)}
      </h1>
      <p>{tr(text)}</p>
      {children}
    </form>
  );
}

const ErrorLine = ({ error }: { error: string }) =>
  error ? (
    <p className="settings-error" role="alert">
      {tr(error)}
    </p>
  ) : null;

const Submit = ({ busy, disabled = false, label }: { busy: boolean; disabled?: boolean; label: string }) => (
  <button type="submit" className="button primary" disabled={busy || disabled}>
    {busy && <span className="auth-spinner" aria-hidden="true" />}
    {tr(busy ? "One moment..." : label)}
  </button>
);

export function TwoFactorLogin({ brand, reset: initialReset }: { brand: ReactNode; reset: ResetStatus }) {
  useI18n();
  const hub = useWorkspace();
  const codeId = useId();
  const [screen, setScreen] = useState<"code" | "recovery" | "lost" | "sent">("code");
  const [reset, setReset] = useState(initialReset);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const go = (next: typeof screen) => {
    setScreen(next);
    setCode("");
    setError("");
  };
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (caught) {
      setError(twoFactorService.twoFactorErrorMessage(caught));
    }
    setBusy(false);
  };
  const backToLogin = (
    <button type="button" className="text-button" disabled={busy} onClick={() => hub.setAuthMode("Login")}>
      {tr("Back to login")}
    </button>
  );

  if (screen === "sent") {
    return (
      <Frame brand={brand} title="Check your email." text="We sent a link that starts the 7-day wait. It works once, for 1 hour." busy={false} onSubmit={() => hub.setAuthMode("Login")}>
        <Submit busy={false} label="Back to login" />
      </Frame>
    );
  }
  if (screen === "lost") {
    const waiting = reset.state === "waiting";
    const ready = reset.state === "ready";
    return (
      <Frame
        brand={brand}
        title={ready ? "Your reset is ready." : waiting ? "Your reset is running." : "Lost your phone and recovery codes?"}
        text={
          ready
            ? "Two-factor authentication will be turned off and you’ll be logged in. You can turn it on again in Settings."
            : waiting
              ? "Nothing more to do for now. We’ll email you reminders. Asking again doesn’t change the date."
              : "We can turn off two-factor authentication after a 7-day wait. The wait gives you time to stop it if someone else asked."
        }
        busy={busy}
        onSubmit={() =>
          run(async () => {
            if (ready) {
              await hub.finishTwoFactor(await twoFactorService.completeReset());
              return;
            }
            const answer = await twoFactorService.requestReset();
            setReset(answer.reset);
            if (answer.sent) go("sent");
          })
        }
      >
        {waiting && (
          <p className="settings-success" role="status">
            {tr("Log in again after {date} to finish.", { date: resetDate(reset.availableAt) })}
          </p>
        )}
        {reset.state === "none" && (
          <ol className="two-factor-steps">
            <li>{tr("Open the link we email you.")}</li>
            <li>{tr("Wait 7 days. We’ll send two reminders, each with a cancel link.")}</li>
            <li>{tr("Log in again with your password or Google. No code is needed.")}</li>
          </ol>
        )}
        <ErrorLine error={error} />
        {!waiting && <Submit busy={busy} label={ready ? "Turn it off and log in" : "Email me the link"} />}
        <div className="two-factor-links">
          <button type="button" className="text-button" disabled={busy} onClick={() => go("code")}>
            {tr("Enter a code instead")}
          </button>
          {backToLogin}
        </div>
      </Frame>
    );
  }
  const recovery = screen === "recovery";
  return (
    <Frame
      brand={brand}
      title={recovery ? "Use a recovery code." : "Enter your code."}
      text={
        recovery
          ? "Enter one of the codes you saved when you turned this on. Each works once."
          : "Open your authenticator app and enter the 6-digit code for NoteSpark."
      }
      busy={busy}
      onSubmit={() => {
        if (code.trim()) void run(async () => hub.finishTwoFactor(await twoFactorService.enterCode(code)));
      }}
    >
      {reset.state !== "none" && (
        <p className="settings-success" role="status">
          {tr(
            reset.state === "ready"
              ? "Your two-factor reset is ready."
              : "A two-factor reset is running. Logging in with a code cancels it.",
          )}
        </p>
      )}
      <label htmlFor={codeId}>
        {tr(recovery ? "Recovery code" : "6-digit code")}
        <input
          key={screen}
          id={codeId}
          className="two-factor-code"
          dir="ltr"
          autoFocus
          autoComplete={recovery ? "off" : "one-time-code"}
          inputMode={recovery ? "text" : "numeric"}
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={recovery ? 32 : 10}
          placeholder={recovery ? "XXXX-XXXX-XXXX-XXXX" : "123456"}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          aria-invalid={!!error}
        />
      </label>
      <ErrorLine error={error} />
      <Submit busy={busy} disabled={!code.trim()} label="Log in" />
      <div className="two-factor-links">
        <button type="button" className="text-button" disabled={busy} onClick={() => go(recovery ? "code" : "recovery")}>
          {tr(recovery ? "Use my authenticator app" : "Use a recovery code")}
        </button>
        <button type="button" className="text-button" disabled={busy} onClick={() => go("lost")}>
          {tr(reset.state === "ready" ? "Finish my reset" : "I lost my phone and recovery codes")}
        </button>
        {backToLogin}
      </div>
    </Frame>
  );
}

// Opened from an email. Nothing happens until the button is pressed: some mail programs open
// links by themselves.
export function TwoFactorLinkPage({ brand, link }: { brand: ReactNode; link: TwoFactorLink }) {
  useI18n();
  const hub = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ availableAt?: string } | null>(null);
  const start = link.action === "start";
  if (done) {
    return (
      <Frame
        brand={brand}
        title={start ? "The 7-day wait has started." : "Reset cancelled."}
        text={
          start
            ? "We sent you an email with a cancel link."
            : "Two-factor authentication stays on. If you didn’t ask for the reset, someone may know your password: change it now, and your email password too."
        }
        busy={false}
        onSubmit={() => hub.setAuthMode("Login")}
      >
        {done.availableAt && (
          <p className="settings-success" role="status">
            {tr("Log in again after {date} to finish.", { date: resetDate(done.availableAt) })}
          </p>
        )}
        <Submit busy={false} label="Back to login" />
      </Frame>
    );
  }
  return (
    <Frame
      brand={brand}
      title={start ? "Start the 7-day wait?" : "Cancel the reset?"}
      text={
        start
          ? "After 7 days you can log in without a code, and two-factor authentication is turned off."
          : "Two-factor authentication stays on, and logging in keeps asking for a code."
      }
      busy={busy}
      onSubmit={async () => {
        setBusy(true);
        setError("");
        try {
          if (start) setDone(await twoFactorService.startReset(link.token));
          else {
            await twoFactorService.cancelResetWithLink(link.token);
            setDone({});
          }
        } catch (caught) {
          setError(twoFactorService.twoFactorErrorMessage(caught));
        }
        setBusy(false);
      }}
    >
      <ErrorLine error={error} />
      <Submit busy={busy} label={start ? "Start the 7-day wait" : "Cancel the reset"} />
      <div className="two-factor-links">
        <button type="button" className="text-button" disabled={busy} onClick={() => hub.setAuthMode("Login")}>
          {tr("Back to login")}
        </button>
      </div>
    </Frame>
  );
}
