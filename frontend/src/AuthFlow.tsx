import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { LanguageSelector, t as tr } from "./i18n";
import { passwordRules } from "./accountSecurity";
import type { AuthCandidate, DemoUser } from "./WorkspaceHub";

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5Z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6C44.4 38.02 46.98 31.87 46.98 24.55Z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59A14.4 14.4 0 0 1 9.75 24c0-1.59.27-3.13.77-4.59l-7.98-6.19A23.72 23.72 0 0 0 0 24c0 3.87.93 7.52 2.56 10.78l7.97-6.19Z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.91-5.8l-7.73-6c-2.15 1.45-4.92 2.3-8.18 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48Z"
      />
    </svg>
  );
}

type Screen = "Login" | "Register" | "Forgot" | "Check" | "Reset" | "Success" | "Invalid";
const validEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

function Tick({ complete }: { complete: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <circle cx="10" cy="10" r="8" stroke="currentColor" strokeWidth="1.4" />
      {complete && (
        <path
          d="m6 10 2.5 2.5L14 7"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

function PasswordField({
  label,
  value,
  onChange,
  autoComplete = "new-password",
  describedBy,
  error,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete?: string;
  describedBy?: string;
  error?: string;
}) {
  const [visible, setVisible] = useState(false);
  const id = useId();
  return (
    <div className="auth-password-field">
      <label htmlFor={id}>{tr(label)}</label>
      <div className="auth-password-input">
        <input
          id={id}
          type={visible ? "text" : "password"}
          required
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          placeholder={
            autoComplete === "current-password"
              ? tr("Enter your password")
              : tr("Create a strong password")
          }
          aria-invalid={!!error}
          aria-describedby={
            [describedBy, error ? `${id}-error` : ""].filter(Boolean).join(" ") || undefined
          }
        />
        <button
          type="button"
          className="icon-button auth-eye"
          aria-label={tr(visible ? "Hide {field}" : "Show {field}", { field: tr(label) })}
          aria-pressed={visible}
          onClick={() => setVisible((v) => !v)}
        >
          <svg
            width="19"
            height="19"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
            <circle cx="12" cy="12" r="3" />
            {visible && <path d="m3 3 18 18" />}
          </svg>
        </button>
      </div>
      {error && (
        <p className="auth-field-error" id={`${id}-error`} aria-live="polite">
          {tr(error)}
        </p>
      )}
    </div>
  );
}

export default function AuthFlow({
  initialMode,
  onComplete,
  onExplore,
  brand,
  invitedEmail = "",
  existingEmails = ["alex@notespark.demo", "maya@notespark.demo"],
}: {
  initialMode: string;
  onComplete: (account: AuthCandidate) => Promise<string>;
  onExplore: () => void;
  brand: ReactNode;
  invitedEmail?: string;
  existingEmails?: string[];
}) {
  const [screen, setScreen] = useState<Screen>(initialMode === "Register" ? "Register" : "Login");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState(invitedEmail);
  const [googleState, setGoogleState] = useState<
    "idle" | "picker" | "loading" | "cancelled" | "error"
  >("idle");
  const [googleFail, setGoogleFail] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [emailTouched, setEmailTouched] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [deadline, setDeadline] = useState(0);
  const [remaining, setRemaining] = useState(0);
  const [resent, setResent] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);
  const rulesId = useId();
  const emailId = useId();
  const firstNameId = useId();
  const lastNameId = useId();
  const emailError =
    (emailTouched || submitted) && !validEmail(email)
      ? "Enter a valid email address, such as alex@example.com."
      : "";
  const mismatch = confirm.length > 0 && password !== confirm ? "Passwords do not match" : "";
  const passwordValid = passwordRules.every((rule) => rule.test(password));
  const credentialsValid = passwordValid && confirm === password;

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    heading.current?.focus();
  }, [screen]);
  useEffect(() => {
    if (!deadline) return;
    const update = () => setRemaining(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    update();
    const interval = window.setInterval(update, 1000);
    return () => window.clearInterval(interval);
  }, [deadline]);

  const navigate = (next: Screen) => {
    if (timer.current) clearTimeout(timer.current);
    setLoading(false);
    setPassword("");
    setConfirm("");
    setSubmitted(false);
    setEmailTouched(false);
    setGoogleState("idle");
    setLoginError("");
    setScreen(next);
  };
  const sendReset = (resend = false) => {
    setSubmitted(true);
    if (!validEmail(email) || loading || (resend && remaining > 0)) return;
    setLoading(true);
    timer.current = setTimeout(() => {
      setLoading(false);
      setDeadline(Date.now() + 60_000);
      setRemaining(60);
      setResent(resend);
      setScreen("Check");
      setSubmitted(false);
    }, 900);
  };
  const titles: Record<Screen, string> = {
    Login: "Welcome back.",
    Register: "Make room for clarity.",
    Forgot: "Let’s get you back in.",
    Check: "Check your email.",
    Reset: "A fresh start.",
    Success: "You’re all set.",
    Invalid: "This link needs a refresh.",
  };
  const descriptions: Record<Screen, string> = {
    Login: "Pick up where your last good idea left off.",
    Register: "Create your account and turn your notes into next steps.",
    Forgot: "Enter your email and we’ll help you reset your password.",
    Check: "If an account exists for this email, we have sent a reset link.",
    Reset: "Choose a new password to keep your bright ideas safe.",
    Success: "Your password has been reset in this demo. You can now return to login.",
    Invalid: "This reset link has expired or is invalid. Request a new link to try again.",
  };
  const showEmail = ["Login", "Register", "Forgot"].includes(screen);
  const showPassword = ["Login", "Register", "Reset"].includes(screen);
  const showRules = screen === "Register" || screen === "Reset";
  const googleAccounts = [
    { name: "Alex Morgan", email: "alex@notespark.demo", existing: true },
    { name: "Maya Chen", email: "maya@notespark.demo", existing: true },
    { name: "Taylor Brooks", email: "taylor@notespark.demo", existing: false },
    ...(invitedEmail &&
    !["alex@notespark.demo", "maya@notespark.demo", "taylor@notespark.demo"].includes(invitedEmail)
      ? [{ name: invitedEmail.split("@")[0], email: invitedEmail, existing: false }]
      : []),
  ].map((account) => ({ ...account, existing: existingEmails.includes(account.email) }));
  const chooseGoogle = (account: DemoUser & { existing: boolean }) => {
    setGoogleState("loading");
    timer.current = setTimeout(async () => {
      if (googleFail) {
        setGoogleState("error");
        return;
      }
      const error = await onComplete({ ...account, provider: "google" });
      setLoginError(error);
      setGoogleState(error ? "error" : "idle");
    }, 1100);
  };

  return (
    <form
      className="auth-flow"
      noValidate
      aria-busy={loading}
      onSubmit={async (e) => {
        e.preventDefault();
        if (googleState === "picker" || googleState === "loading") return;
        if (screen === "Forgot") {
          sendReset();
          return;
        }
        if (screen === "Check") {
          sendReset(true);
          return;
        }
        if (screen === "Success") {
          navigate("Login");
          return;
        }
        if (screen === "Invalid") {
          navigate("Forgot");
          return;
        }
        setSubmitted(true);
        if (screen === "Reset") {
          if (!credentialsValid || loading) return;
          setLoading(true);
          timer.current = setTimeout(() => {
            setLoading(false);
            navigate("Success");
          }, 900);
          return;
        }
        if (
          !validEmail(email) ||
          !password ||
          (screen === "Register" && (!firstName.trim() || !lastName.trim() || !credentialsValid))
        )
          return;
        const known = googleAccounts.find((a) => a.email === email.trim().toLowerCase());
        setLoading(true);
        const error = await onComplete({
          name:
            `${firstName.trim()} ${lastName.trim()}`.trim() || known?.name || email.split("@")[0],
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          email,
          password,
          confirmPassword: confirm,
          intent: screen === "Register" ? "register" : "login",
          provider: "password",
        });
        setLoginError(error);
        setLoading(false);
      }}
    >
      <div className="auth-language">
        <LanguageSelector />
      </div>
      <div className="mobile-brand">{brand}</div>
      <span className="eyebrow teal">
        {screen === "Login" || screen === "Register"
          ? tr("YOUR IDEAS BELONG HERE")
          : tr("A LITTLE HELP GETTING BACK")}
      </span>
      <h1 ref={heading} tabIndex={-1}>
        {tr(titles[screen])}
      </h1>
      <p>{tr(descriptions[screen])}</p>
      {loginError && (
        <p className="settings-error" role="alert">
          {tr(loginError)}
        </p>
      )}
      {(screen === "Login" || screen === "Register") && (
        <>
          {invitedEmail && (
            <div className="auth-invited-email">
              {tr("Continue with ")}
              <strong>{invitedEmail}</strong>
              {tr("to return to your workspace invitation.")}
            </div>
          )}
        </>
      )}
      {screen === "Check" && (
        <div className="auth-state-card">
          <span className="auth-state-icon" aria-hidden="true">
            <svg
              width="25"
              height="25"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            >
              <rect x="3" y="5" width="18" height="14" rx="3" />
              <path d="m3 6 9 7 9-7" />
            </svg>
          </span>
          <div>
            <strong>{tr("No email yet?")}</strong>
            <p>{tr("Check your spam folder, or request another link when the timer ends.")}</p>
          </div>
        </div>
      )}
      {screen === "Success" && (
        <div className="auth-state-card auth-state-success" role="status">
          <Tick complete />
          <span>{tr("Password reset complete. A fresh start for your next bright idea.")}</span>
        </div>
      )}
      {screen === "Invalid" && (
        <div className="auth-state-card auth-state-invalid" role="alert">
          <span aria-hidden="true">!</span>
          <p>{tr("Expired or invalid link. Reset links can only be used once.")}</p>
        </div>
      )}
      {screen === "Register" && (
        <>
          <label htmlFor={firstNameId}>
            {tr("First name")}
            <input
              id={firstNameId}
              required
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              placeholder={tr("Alex")}
              autoComplete="given-name"
            />
          </label>
          <label htmlFor={lastNameId}>
            {tr("Last name")}
            <input
              id={lastNameId}
              required
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              placeholder={tr("Morgan")}
              autoComplete="family-name"
            />
          </label>
        </>
      )}
      {showEmail && (
        <label htmlFor={emailId}>
          {tr("Email address")}
          <input
            id={emailId}
            required
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onBlur={() => setEmailTouched(true)}
            placeholder={tr("alex@example.com")}
            autoComplete="email"
            aria-invalid={!!emailError}
            aria-describedby={emailError ? `${emailId}-error` : undefined}
          />
          {emailError && (
            <span className="auth-field-error" id={`${emailId}-error`} aria-live="polite">
              {tr(emailError)}
            </span>
          )}
        </label>
      )}
      {showPassword && (
        <PasswordField
          key={`${screen}-password`}
          label={screen === "Reset" ? tr("New password") : tr("Password")}
          value={password}
          onChange={setPassword}
          autoComplete={screen === "Login" ? "current-password" : "new-password"}
          describedBy={showRules ? rulesId : undefined}
          error={screen === "Login" && submitted && !password ? "Enter your password." : undefined}
        />
      )}
      {showRules && (
        <>
          <PasswordField
            key={`${screen}-confirm`}
            label={screen === "Reset" ? tr("Confirm new password") : tr("Confirm password")}
            value={confirm}
            onChange={setConfirm}
            error={mismatch}
          />
          <div className="auth-password-rules" id={rulesId}>
            <span>{tr("Password must include:")}</span>
            <ul>
              {passwordRules.map((rule) => {
                const complete = rule.test(password);
                return (
                  <li key={rule.label} className={complete ? "rule-complete" : ""}>
                    <Tick complete={complete} />
                    <span>
                      {tr(rule.label)}
                      <span className="sr-only"> — {complete ? tr("met") : tr("not yet met")}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        </>
      )}
      {screen === "Login" && (
        <div className="auth-forgot-link">
          <button type="button" className="text-button" onClick={() => navigate("Forgot")}>
            {tr("Forgot password?")}
          </button>
        </div>
      )}
      {screen === "Check" ? (
        <>
          <button type="submit" className="button primary" disabled={loading || remaining > 0}>
            {loading ? (
              <>
                <span className="auth-spinner" aria-hidden="true" />
                {tr("Sending reset link...")}
              </>
            ) : remaining > 0 ? (
              tr("Resend link in {p0}s", { p0: remaining })
            ) : (
              tr("Resend link")
            )}
          </button>
          <span className="auth-resend-status" role="status">
            {resent
              ? tr("Another reset link has been simulated. No email was sent.")
              : tr("Demo only — no actual email will be sent.")}
          </span>
          <button
            type="button"
            className="button auth-demo-button"
            onClick={() => navigate("Reset")}
          >
            {tr("Demo: open reset link")}
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              aria-hidden="true"
            >
              <path d="M4 12h16m-6-6 6 6-6 6" />
            </svg>
          </button>
        </>
      ) : (
        <button
          type="submit"
          className="button primary"
          disabled={
            loading ||
            (screen === "Register" &&
              (!firstName.trim() || !lastName.trim() || !validEmail(email) || !credentialsValid)) ||
            (screen === "Reset" && !credentialsValid)
          }
        >
          {loading && <span className="auth-spinner" aria-hidden="true" />}
          {tr(loading
            ? screen === "Reset"
              ? tr("Resetting password...")
              : screen === "Login" || screen === "Register"
                ? tr("Signing in...")
                : tr("Sending reset link...")
            : (
                {
                  Login: "Log in",
                  Register: "Create account",
                  Forgot: "Send reset link",
                  Reset: "Reset password",
                  Success: "Go to login",
                  Invalid: "Request a new link",
                } as Partial<Record<Screen, string>>
              )[screen] || "")}
          {!loading && (
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              aria-hidden="true"
            >
              <path d="M4 12h16m-6-6 6 6-6 6" />
            </svg>
          )}
        </button>
      )}
      {(screen === "Login" || screen === "Register") && (
        <>
          <div className="auth-or">{tr("or")}</div>
          <button
            type="button"
            className="google-signin"
            disabled={googleState === "loading"}
            onClick={() => setGoogleState("picker")}
          >
            <GoogleMark />
            {tr("Continue with Google (demo)")}
          </button>
          {(googleState === "picker" || googleState === "loading") && (
            <section className="google-picker" aria-label={tr("Demo Google account picker")}>
              <span className="eyebrow">{tr("SIMULATED GOOGLE SIGN-IN · DEMO ONLY")}</span>
              <h2>{tr("Choose a demo account")}</h2>
              <p>{tr("No connection to Google. No password needed.")}</p>
              {googleState === "loading" ? (
                <div className="google-loading" role="status">
                  <span className="auth-spinner" aria-hidden="true" />
                  {tr("Signing in and preparing your Personal space...")}
                </div>
              ) : (
                googleAccounts.map((account) => (
                  <button
                    type="button"
                    className="google-account"
                    key={account.email}
                    onClick={() => chooseGoogle(account)}
                  >
                    <span className="avatar small">
                      {account.name
                        .split(" ")
                        .map((n) => n[0])
                        .join("")}
                    </span>
                    <div>
                      <strong>{account.name}</strong>
                      <small>{account.email}</small>
                    </div>
                    <span>{account.existing ? tr("Existing user") : tr("New user")}</span>
                  </button>
                ))
              )}
              <label className="hub-checkbox">
                <input
                  type="checkbox"
                  disabled={googleState === "loading"}
                  checked={googleFail}
                  onChange={(e) => setGoogleFail(e.target.checked)}
                />
                {tr("Demo: simulate Google sign-in error")}
              </label>
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  if (timer.current) clearTimeout(timer.current);
                  setGoogleState("cancelled");
                }}
              >
                {tr("Cancel Google sign-in")}
              </button>
            </section>
          )}
          {googleState === "cancelled" && (
            <div className="google-feedback" role="status">
              {tr(
                "Google sign-in was cancelled. Nothing changed. Try again or continue with email.",
              )}
            </div>
          )}
          {googleState === "error" && (
            <div className="google-feedback" role="alert">
              {tr(
                "We couldn’t sign you in. No account was changed. Try again and turn off the demo error.",
              )}
              <button
                type="button"
                className="text-button"
                onClick={() => setGoogleState("picker")}
              >
                {tr("Try Google again")}
              </button>
            </div>
          )}
        </>
      )}
      {screen === "Login" || screen === "Register" ? (
        <div className="auth-switch">
          {screen === "Register" ? tr("Already have an account?") : tr("New to NoteSpark?")}{" "}
          <button
            type="button"
            onClick={() => navigate(screen === "Register" ? "Login" : "Register")}
          >
            {screen === "Register" ? tr("Sign in") : tr("Create an account")}
          </button>
        </div>
      ) : (
        screen !== "Success" && (
          <button
            type="button"
            className="text-button auth-back-link"
            onClick={() => navigate("Login")}
          >
            {tr("Back to login")}
          </button>
        )
      )}
      {screen === "Reset" && (
        <button
          type="button"
          className="text-button auth-invalid-demo"
          onClick={() => navigate("Invalid")}
        >
          {tr("Demo: view expired or invalid link")}
        </button>
      )}
      {screen !== "Login" && screen !== "Register" && (
        <div className="demo-disclaimer">
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            aria-hidden="true"
          >
            <rect x="5" y="10" width="14" height="11" rx="2" />
            <path d="M8 10V7a4 4 0 0 1 8 0v3" />
          </svg>
          {tr("This is a demo. No information is sent or stored.")}
        </div>
      )}
      <button type="button" className="text-button" onClick={onExplore}>
        {tr("Explore the demo instead ")}
        <span aria-hidden="true">→</span>
      </button>
    </form>
  );
}
