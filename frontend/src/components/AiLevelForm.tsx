import { useEffect, useId, useState } from "react";
import { AI_LEVELS, AI_LEVEL_DESCRIPTIONS, AI_LEVEL_LABELS } from "../aiLevel";
import { t, useI18n } from "../i18n";
import type { AiLevel } from "../types/aiTypes";

// The three AI levels with a Save button (Settings and Workspace settings). Saved only on Save, so
// moving through the options with the arrow keys never changes anything. value null: the current
// level couldn't be read, so none is shown as selected.
export default function AiLevelForm({
  value,
  labelledBy,
  onSave,
}: {
  value: AiLevel | null;
  labelledBy: string;
  // Resolves to an error message, or "" once saved.
  onSave: (level: AiLevel) => Promise<string>;
}) {
  useI18n();
  const name = useId();
  const [choice, setChoice] = useState(value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  useEffect(() => setChoice(value), [value]);
  return (
    <form
      className="ai-level-form"
      aria-busy={busy}
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy || !choice || choice === value) return;
        setBusy(true);
        setError("");
        setDone(false);
        const result = await onSave(choice);
        setBusy(false);
        setError(result);
        setDone(!result);
      }}
    >
      {value === null && (
        <p className="settings-error" role="alert">
          {t("The current AI level couldn’t be read. Choose one and save it.")}
        </p>
      )}
      <div className="ai-level-options" role="radiogroup" aria-labelledby={labelledBy}>
        {AI_LEVELS.map((level) => (
          <label key={level} className={choice === level ? "selected" : ""}>
            <input
              type="radio"
              name={name}
              value={level}
              checked={choice === level}
              disabled={busy}
              onChange={() => {
                setChoice(level);
                setDone(false);
                setError("");
              }}
            />
            <span>
              <strong>{t(AI_LEVEL_LABELS[level])}</strong>
              <span>{t(AI_LEVEL_DESCRIPTIONS[level])}</span>
            </span>
          </label>
        ))}
      </div>
      {error && (
        <p className="settings-error" role="alert">
          {t(error)}
        </p>
      )}
      <div className="ai-level-actions">
        <button type="submit" className="button primary" disabled={busy || !choice || choice === value}>
          {t(busy ? "Saving..." : "Save changes")}
        </button>
        <span role="status">{done ? t("Saved") : ""}</span>
      </div>
    </form>
  );
}
