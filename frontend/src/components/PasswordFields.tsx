import { useId, useState } from "react";
import { t } from "../i18n";
import { passwordRules } from "../accountSecurity";

// Password field with the show/hide eye, and the live list of password rules (the same rules as
// registration). Used by Settings.

export function PasswordInput({
  label,
  value,
  onChange,
  current = false,
  error,
  describedBy,
  autoFocus = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  current?: boolean;
  error?: string;
  describedBy?: string;
  autoFocus?: boolean;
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
          autoFocus={autoFocus}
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
