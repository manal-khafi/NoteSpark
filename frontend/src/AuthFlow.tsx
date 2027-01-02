import { AUTH_PATHS, authScreenHere, showAuthPath } from "./address";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { LanguageSelector, t as tr, useI18n } from "./i18n";
import { passwordRules } from "./accountSecurity";
import type { AuthCandidate, AuthOutcome } from "./WorkspaceHub";
import GoogleSignInButton, { googleClientId } from "./components/GoogleSignInButton";
import * as authService from "./services/authService";
import type { VerifyLinkError } from "./services/authService";
import { verifyEmailOnce } from "./verifyEmailLink";
import { resetPasswordOnce } from "./resetPasswordLink";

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

type Screen =
  | "Login"
  | "Register"
  | "Forgot"
  | "Check"
  | "Reset"
  | "Success"
  | "Invalid"
  // Email verification
  | "VerifySent"
  | "Verifying"
  | "Verified"
  | "VerifyFailed";
const RESEND_SECONDS = 60;
const VERIFY_SCREENS: Screen[] = ["VerifySent", "Verifying", "Verified", "VerifyFailed"];
const verifyFailedCopy: Record<VerifyLinkError, { title: string; description: string }> = {
  expired: {
    title: "This link has expired.",
    description: "Verification links are valid for 24 hours. Enter your email to get a new one.",
  },
  used: {
    title: "This link was already used.",
    description: "Your email may already be verified. Try logging in, or request a new link.",
  },
  invalid: {
    title: "This link isn’t valid.",
    description:
      "The link may be incomplete or replaced by a newer one. Enter your email to get a new one.",
  },
  network: {
    title: "We couldn’t verify your email.",
    description: "We couldn’t reach the server. Check your connection and try again.",
  },
};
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
  onGoogleCredential,
  brand,
  invitedEmail = "",
  verifyToken = null,
  resetToken = null,
  notice = "",
  onReactivate,
}: {
  initialMode: string;
  onComplete: (account: AuthCandidate) => Promise<AuthOutcome>;
  onGoogleCredential: (credential: string) => Promise<AuthOutcome>;
  // Reactivates a deactivated account (the user's own choice), then logs in. "" or an error key.
  onReactivate: (input: { email: string; password: string } | { credential: string }) => Promise<string>;
  // A message for the login screen, such as "Your account is deactivated".
  notice?: string;
  brand: ReactNode;
  invitedEmail?: string;
  // Token from a verification link, when the app was opened from one.
  verifyToken?: string | null;
  // Token from a password reset link, when the app was opened from one.
  resetToken?: string | null;
}) {
  const { language } = useI18n();
  const [screen, setScreen] = useState<Screen>(
    initialMode === "VerifyEmail"
      ? "Verifying"
      : initialMode === "ResetPassword"
        ? resetToken
          ? "Reset"
          : "Invalid"
        : initialMode === "Register"
          ? "Register"
          : initialMode === "Forgot"
            ? "Forgot"
            : "Login",
  );
  // Set when a login (password or Google) found a deactivated account. Kept in memory only:
  // the password stays in its field, the Google credential is a few minutes old at most.
  const [deactivated, setDeactivated] = useState<
    { canReactivate: boolean; credential?: string } | null
  >(null);
  const [reactivating, setReactivating] = useState(false);
  const [reactivateError, setReactivateError] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState(invitedEmail);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleError, setGoogleError] = useState("");
  const [loginError, setLoginError] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [emailTouched, setEmailTouched] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [deadline, setDeadline] = useState(0);
  const [remaining, setRemaining] = useState(0);
  const [resetStatus, setResetStatus] = useState("");
  // Email verification
  const [notVerified, setNotVerified] = useState(false);
  const [verifyError, setVerifyError] = useState<VerifyLinkError>("invalid");
  const [resendBusy, setResendBusy] = useState(false);
  const [resendStatus, setResendStatus] = useState("");
  const [resendError, setResendError] = useState("");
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
  const lockedEmail = screen === "Register" && !!invitedEmail;
  const credentialsValid = passwordValid && confirm === password;

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    heading.current?.focus();
  }, [screen]);
  // The address follows the screen, and the screen follows Back and Forward.
  const addressSet = useRef(false);
  useEffect(() => {
    const path = AUTH_PATHS[screen];
    if (path) showAuthPath(path, !addressSet.current);
    addressSet.current = true;
  }, [screen]);
  useEffect(() => {
    const onPop = () => {
      const next = authScreenHere();
      showAuthPath(AUTH_PATHS[next]!, true);
      navigate(next);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  useEffect(() => {
    if (!deadline) return;
    const update = () => setRemaining(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    update();
    const interval = window.setInterval(update, 1000);
    return () => window.clearInterval(interval);
  }, [deadline]);

  const navigate = (next: Screen) => {
    setLoading(false);
    setPassword("");
    setConfirm("");
    setSubmitted(false);
    setEmailTouched(false);
    setGoogleError("");
    setLoginError("");
    setNotVerified(false);
    setDeactivated(null);
    setReactivateError("");
    setResendStatus("");
    setResendError("");
    setResetStatus("");
    setScreen(next);
  };
  const startResendTimer = () => {
    setDeadline(Date.now() + RESEND_SECONDS * 1000);
    setRemaining(RESEND_SECONDS);
  };
  const resendVerification = async () => {
    if (resendBusy || remaining > 0) return;
    if (!validEmail(email)) {
      setSubmitted(true);
      return;
    }
    setResendBusy(true);
    setResendStatus("");
    setResendError("");
    try {
      await authService.resendVerification(email.trim().toLowerCase());
      setResendStatus(
        "If an account needs verification, we’ve sent a new link to that email address.",
      );
      startResendTimer();
    } catch (error) {
      setResendError(authService.resendErrorMessage(error));
    }
    setResendBusy(false);
  };
  const runVerification = useCallback(
    (retry = false) => {
      setScreen("Verifying");
      verifyEmailOnce(verifyToken ?? "", retry)
        .then(() => setScreen("Verified"))
        .catch((error: unknown) => {
          setVerifyError(authService.verifyLinkError(error));
          setScreen("VerifyFailed");
        });
    },
    [verifyToken],
  );
  useEffect(() => {
    // Only when the app opens from a verification link.
    if (initialMode === "VerifyEmail") runVerification();
  }, []);
  // Asks for a reset link. The API answers the same way whether or not the account exists,
  // so the Check screen always says the same thing.
  const sendReset = async (resend = false) => {
    setSubmitted(true);
    if (!validEmail(email) || loading || (resend && remaining > 0)) return;
    setLoading(true);
    setLoginError("");
    setResetStatus("");
    try {
      await authService.forgotPassword(email.trim().toLowerCase(), language);
      startResendTimer();
      setScreen("Check");
      setSubmitted(false);
      if (resend) setResetStatus("If an account exists for this email, we have sent a new reset link.");
    } catch (error) {
      setLoginError(authService.resendErrorMessage(error));
    }
    setLoading(false);
  };
  const submitReset = async () => {
    setSubmitted(true);
    if (!credentialsValid || loading) return;
    setLoading(true);
    setLoginError("");
    try {
      await resetPasswordOnce(resetToken ?? "", password, confirm);
      navigate("Success");
    } catch (error) {
      if (authService.isResetLinkError(error)) {
        navigate("Invalid");
        return;
      }
      setLoginError(authService.resetErrorMessage(error));
      setLoading(false);
    }
  };
  const titles: Record<Screen, string> = {
    VerifySent: "Check your email.",
    Verifying: "Verifying your email…",
    Verified: "Email verified.",
    VerifyFailed: verifyFailedCopy[verifyError].title,
    Login: "Welcome back.",
    Register: "Make room for clarity.",
    Forgot: "Let’s get you back in.",
    Check: "Check your email.",
    Reset: "A fresh start.",
    Success: "You’re all set.",
    Invalid: "This link needs a refresh.",
  };
  const descriptions: Record<Screen, string> = {
    VerifySent: "We sent a verification link to {email}. Open it to activate your account.",
    Verifying: "This only takes a moment.",
    Verified: "Your email address is verified. You can now log in.",
    VerifyFailed: verifyFailedCopy[verifyError].description,
    Login: "Pick up where your last good idea left off.",
    Register: "Create your account and turn your notes into next steps.",
    Forgot: "Enter your email and we’ll help you reset your password.",
    Check: "If an account exists for this email, we have sent a reset link.",
    Reset: "Choose a new password to keep your bright ideas safe.",
    Success: "Your password has been reset. Log in with your new password.",
    Invalid: "This reset link has expired or is invalid. Request a new link to try again.",
  };
  const resendFeedback = (resendStatus || resendError) && (
    <p
      className={resendError ? "settings-error" : "auth-resend-status"}
      role={resendError ? "alert" : "status"}
    >
      {tr(resendError || resendStatus)}
    </p>
  );
  const canResendFromLink = screen === "VerifyFailed" && verifyError !== "network";
  const showEmail = ["Login", "Register", "Forgot"].includes(screen) || canResendFromLink;
  const showPassword = ["Login", "Register", "Reset"].includes(screen);
  const showRules = screen === "Register" || screen === "Reset";
  const continueWithGoogle = useCallback(
    async (credential: string) => {
      setGoogleLoading(true);
      setGoogleError("");
      setLoginError("");
      setDeactivated(null);
      setReactivateError("");
      const outcome = await onGoogleCredential(credential);
      if (outcome.code === "ACCOUNT_DEACTIVATED") {
        setDeactivated({ canReactivate: outcome.canReactivate !== false, credential });
      } else {
        setGoogleError(outcome.error ?? "");
      }
      setGoogleLoading(false);
    },
    [onGoogleCredential],
  );
  const googleLoadFailed = useCallback(
    () => setGoogleError("Google sign-in couldn’t load. Check your connection and try again."),
    [],
  );

  return (
    <form
      className="auth-flow"
      noValidate
      aria-busy={loading}
      onSubmit={async (e) => {
        e.preventDefault();
        if (googleLoading) return;
        if (screen === "Verifying") return;
        if (screen === "Verified") {
          navigate("Login");
          return;
        }
        if (screen === "VerifySent") {
          resendVerification();
          return;
        }
        if (screen === "VerifyFailed") {
          if (verifyError === "network") runVerification(true);
          else resendVerification();
          return;
        }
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
        if (screen === "Reset") {
          submitReset();
          return;
        }
        setSubmitted(true);
        if (
          !validEmail(email) ||
          !password ||
          (screen === "Register" && (!firstName.trim() || !lastName.trim() || !credentialsValid))
        )
          return;
        setLoading(true);
        const result = await onComplete({
          name: `${firstName.trim()} ${lastName.trim()}`.trim() || email.split("@")[0],
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          email,
          password,
          confirmPassword: confirm,
          intent: screen === "Register" ? "register" : "login",
        });
        if (result.verificationSentTo) {
          // Registered: not logged in until the email is verified.
          navigate("VerifySent");
          setEmail(result.verificationSentTo);
          startResendTimer();
          return;
        }
        const isDeactivated = result.code === "ACCOUNT_DEACTIVATED";
        setLoginError(isDeactivated ? "" : (result.error ?? ""));
        setDeactivated(isDeactivated ? { canReactivate: result.canReactivate !== false } : null);
        setReactivateError("");
        setNotVerified(result.code === "EMAIL_NOT_VERIFIED");
        setResendStatus("");
        setResendError("");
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
          : VERIFY_SCREENS.includes(screen)
            ? tr("ONE LAST STEP")
            : tr("A LITTLE HELP GETTING BACK")}
      </span>
      <h1 ref={heading} tabIndex={-1}>
        {tr(titles[screen])}
      </h1>
      <p>{tr(descriptions[screen], screen === "VerifySent" ? { email } : {})}</p>
      {notice && screen === "Login" && !deactivated && (
        <p className="settings-success" role="status">
          {tr(notice)}
        </p>
      )}
      {loginError && (
        <p className="settings-error" role="alert">
          {tr(loginError)}
        </p>
      )}
      {(screen === "Login" || screen === "Register") && deactivated && (
        <div className="auth-deactivated" role="alert">
          <strong>{tr("This account is deactivated.")}</strong>
          {deactivated.canReactivate ? (
            <>
              <p>{tr("Your notes, tasks and workspaces were kept. Reactivate your account to pick up where you left off.")}</p>
              <button
                type="button"
                className="button primary"
                disabled={reactivating}
                onClick={async () => {
                  setReactivating(true);
                  setReactivateError("");
                  const error = await onReactivate(
                    deactivated.credential ? { credential: deactivated.credential } : { email, password },
                  );
                  setReactivating(false);
                  if (error) setReactivateError(error);
                }}
              >
                {reactivating && <span className="auth-spinner" aria-hidden="true" />}
                {reactivating ? tr("Reactivating...") : tr("Reactivate my account")}
              </button>
              {reactivateError && (
                <p className="settings-error" role="alert">
                  {tr(reactivateError)}
                </p>
              )}
            </>
          ) : (
            <p>{tr("This account was deactivated by an administrator. Contact them to restore access.")}</p>
          )}
        </div>
      )}
      {screen === "Login" && notVerified && (
        <div className="auth-verify-resend">
          <button
            type="button"
            className="button"
            onClick={resendVerification}
            disabled={resendBusy || remaining > 0}
          >
            {resendBusy && <span className="auth-spinner" aria-hidden="true" />}
            {resendBusy
              ? tr("Sending...")
              : remaining > 0
                ? tr("Resend verification email in {p0}s", { p0: remaining })
                : tr("Resend verification email")}
          </button>
          {resendFeedback}
        </div>
      )}
      {screen === "Verifying" && (
        <div className="auth-state-card" role="status">
          <span className="auth-spinner" aria-hidden="true" />
          <span>{tr("Verifying your email…")}</span>
        </div>
      )}
      {screen === "Verified" && (
        <div className="auth-state-card auth-state-success" role="status">
          <Tick complete />
          <span>{tr("Email verified. Welcome to NoteSpark!")}</span>
        </div>
      )}
      {screen === "VerifyFailed" && (
        <div className="auth-state-card auth-state-invalid" role="alert">
          <span aria-hidden="true">!</span>
          <p>{tr(verifyFailedCopy[verifyError].title)}</p>
        </div>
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
      {(screen === "Check" || screen === "VerifySent") && (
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
            // An invitation is for one address: registering through it keeps that address.
            readOnly={lockedEmail}
            aria-readonly={lockedEmail || undefined}
            onChange={(e) => {
              if (!lockedEmail) setEmail(e.target.value);
            }}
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
      {screen === "Verifying" ? null : screen === "VerifySent" || canResendFromLink ? (
        <>
          <button type="submit" className="button primary" disabled={resendBusy || remaining > 0}>
            {resendBusy && <span className="auth-spinner" aria-hidden="true" />}
            {resendBusy
              ? tr("Sending...")
              : screen === "VerifySent"
                ? remaining > 0
                  ? tr("Resend email in {p0}s", { p0: remaining })
                  : tr("Resend email")
                : remaining > 0
                  ? tr("Resend verification email in {p0}s", { p0: remaining })
                  : tr("Resend verification email")}
          </button>
          {resendFeedback}
        </>
      ) : screen === "Check" ? (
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
            {resetStatus && tr(resetStatus)}
          </span>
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
          {tr(
            loading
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
                    Verified: "Go to login",
                    VerifyFailed: "Try again",
                  } as Partial<Record<Screen, string>>
                )[screen] || "",
          )}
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
          {googleClientId ? (
            <GoogleSignInButton
              onCredential={continueWithGoogle}
              onLoadError={googleLoadFailed}
              busy={googleLoading || loading}
            />
          ) : (
            <>
              <button type="button" className="google-signin" disabled>
                <GoogleMark />
                {tr("Continue with Google")}
              </button>
              <div className="google-feedback" role="status">
                {tr("Google sign-in isn’t set up yet.")}
              </div>
            </>
          )}
          {googleLoading && (
            <div className="google-loading" role="status">
              <span className="auth-spinner" aria-hidden="true" />
              {tr("Signing in with Google...")}
            </div>
          )}
          {googleError && (
            <div className="google-feedback" role="alert">
              {tr(googleError)}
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
        screen !== "Success" &&
        screen !== "Verified" &&
        screen !== "Verifying" && (
          <button
            type="button"
            className="text-button auth-back-link"
            onClick={() => navigate("Login")}
          >
            {tr("Back to login")}
          </button>
        )
      )}
    </form>
  );
}
