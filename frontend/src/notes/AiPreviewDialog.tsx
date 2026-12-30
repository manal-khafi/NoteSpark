import { useMemo, useState } from "react";
import { Icon } from "../App";
import { localDate, localNumber, t as tr, useI18n } from "../i18n";
import { Dialog, Spinner } from "../WorkspacePeople";
import type { ApiError } from "../services/api";
import * as noteService from "../services/noteService";
import * as taskService from "../services/taskService";
import { aiSourceLabel } from "./aiSourceLabel";
import type { ApplyStructureResult, NoteItem, StructureMode, StructurePreview } from "../types/noteTypes";

// The "Structure with AI" preview: nothing is saved until the person presses Apply. They can
// untick any suggestion, choose to add or replace, and (replace) confirm losing task links.
// Apply writes everything in one request, all-or-nothing (backend/AI.md).

// The same matching as the server (aiService normalizeKey): a replaced takeaway with the same
// text keeps its id and its task links.
const sameText = (text: string) => text.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();

type Section = "bullets" | "takeaways" | "tasks";

export default function AiPreviewDialog({
  workspaceId,
  noteId,
  preview,
  noteSparkOnly,
  existingTakeaways,
  hasExistingItems,
  onClose,
  onApplied,
  describeError,
}: {
  workspaceId: number;
  noteId: number;
  preview: StructurePreview;
  // The AI level is "local": say so instead of "no AI model is configured".
  noteSparkOnly: boolean;
  existingTakeaways: NoteItem[];
  hasExistingItems: boolean;
  onClose: () => void;
  onApplied: (result: ApplyStructureResult) => void;
  describeError: (error: unknown) => string;
}) {
  useI18n();
  const { bullets, takeaways, tasks } = preview.suggestions;
  const [kept, setKept] = useState<Record<Section, boolean[]>>(() => ({
    bullets: bullets.map(() => true),
    takeaways: takeaways.map(() => true),
    tasks: tasks.map(() => true),
  }));
  const [mode, setMode] = useState<StructureMode>("append");
  const [confirmed, setConfirmed] = useState(false);
  const [serverLinked, setServerLinked] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const pick = <T,>(list: T[], section: Section) => list.filter((_, i) => kept[section][i]);
  const chosenTakeaways = pick(takeaways, "takeaways");
  const count = kept.bullets.filter(Boolean).length + kept.takeaways.filter(Boolean).length + kept.tasks.filter(Boolean).length;

  // Tasks linked to the current takeaways that replace mode would remove.
  const lostLinks = useMemo(() => {
    if (mode !== "replace") return 0;
    const keptText = new Set(chosenTakeaways.map(sameText));
    const local = existingTakeaways
      .filter((t) => !keptText.has(sameText(t.content)))
      .reduce((sum, t) => sum + (preview.linkedTasksByTakeaway[String(t.id)] ?? 0), 0);
    return Math.max(local, serverLinked);
  }, [mode, chosenTakeaways, existingTakeaways, preview.linkedTasksByTakeaway, serverLinked]);

  const needsConfirm = lostLinks > 0 && !confirmed;
  const empty = !bullets.length && !takeaways.length && !tasks.length;
  const canApply = !busy && !needsConfirm && (count > 0 || mode === "replace") && !empty;

  const toggle = (section: Section, index: number) =>
    setKept((k) => ({ ...k, [section]: k[section].map((on, i) => (i === index ? !on : on)) }));
  const toggleAll = (section: Section) =>
    setKept((k) => {
      const all = k[section].every(Boolean);
      return { ...k, [section]: k[section].map(() => !all) };
    });

  const submit = async () => {
    if (!canApply) return;
    setBusy(true);
    setError("");
    try {
      const result = await noteService.applyStructure(workspaceId, noteId, {
        mode,
        expectedUpdatedAt: preview.noteUpdatedAt,
        bullets: pick(bullets, "bullets"),
        takeaways: chosenTakeaways,
        tasks: pick(tasks, "tasks"),
        ...(mode === "replace" ? { confirmReplace: confirmed } : {}),
      });
      onApplied(result);
    } catch (e) {
      const apiError = (e ?? {}) as Partial<ApiError>;
      const details = apiError.details ?? {};
      if (apiError.code === "AI_REPLACE_CONFIRMATION_REQUIRED") {
        setServerLinked(Number(details.linkedTasks) || 1);
        setConfirmed(false);
      } else if (apiError.code === "NOTE_CONFLICT") {
        setError("This note changed after the suggestions were made. Nothing was saved. Close this and try again.");
      } else if (typeof details.failedTaskIndex === "number") {
        const task = pick(tasks, "tasks")[details.failedTaskIndex];
        setError(
          tr("Nothing was saved. The task “{p0}” couldn’t be added: {p1}", {
            p0: task?.title ?? "",
            p1: tr(taskService.taskErrorMessage(e)),
          }),
        );
      } else {
        const message = describeError(e);
        setError(message ? tr("Nothing was saved. {p0}", { p0: tr(message) }) : "");
      }
    } finally {
      setBusy(false);
    }
  };

  const section = (key: Section, title: string, icon: "list" | "spark" | "check", items: { text: string; extra?: string }[]) =>
    items.length > 0 && (
      <fieldset className="ai-preview-section">
        <legend>
          <Icon name={icon} size={15} />
          {tr(title)}{" "}
          <span>
            {tr("{p0} of {p1}", { p0: localNumber(kept[key].filter(Boolean).length), p1: localNumber(items.length) })}
          </span>
        </legend>
        {items.length > 1 && (
          <button type="button" className="text-button ai-preview-all" onClick={() => toggleAll(key)}>
            {kept[key].every(Boolean) ? tr("Untick all") : tr("Tick all")}
          </button>
        )}
        <ul>
          {items.map((item, i) => (
            <li key={i}>
              <label className="ai-preview-item">
                <input type="checkbox" checked={kept[key][i]} onChange={() => toggle(key, i)} disabled={busy} />
                <span dir="auto">{item.text}</span>
                {item.extra && <small>{item.extra}</small>}
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
    );

  return (
    <Dialog
      title={tr("Review the suggestions")}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <button type="button" className="button" onClick={onClose} disabled={busy} autoFocus={empty}>
            {tr("Cancel")}
          </button>
          {!empty && (
            <button type="submit" className="button primary" disabled={!canApply} aria-disabled={!canApply}>
              {busy ? <Spinner /> : <Icon name="check" size={15} />}
              {tr("Apply")}
            </button>
          )}
        </>
      }
    >
      <div className="ai-preview">
        <p className={`ai-source ${preview.source}`}>
          <Icon name="spark" size={15} />
          {tr(aiSourceLabel(preview, noteSparkOnly))}
        </p>
        <p className="subtle">{tr("Nothing is saved until you apply. Your rough notes are never changed.")}</p>
        {preview.truncated && (
          <p className="ai-preview-note" role="note">
            {tr("Your note is long: only its first {p0} characters were used.", { p0: localNumber(preview.contentLimit) })}
          </p>
        )}
        {empty ? (
          <p>{tr("No suggestions this time. Try adding a few more notes.")}</p>
        ) : (
          <>
            {hasExistingItems && (
              <fieldset className="ai-preview-mode">
                <legend>{tr("Your current bullets and takeaways")}</legend>
                <label>
                  <input
                    type="radio"
                    name="ai-mode"
                    checked={mode === "append"}
                    onChange={() => setMode("append")}
                    disabled={busy}
                    autoFocus
                  />
                  {tr("Keep them and add the new items")}
                </label>
                <label>
                  <input type="radio" name="ai-mode" checked={mode === "replace"} onChange={() => setMode("replace")} disabled={busy} />
                  {tr("Replace them with the selected items")}
                </label>
              </fieldset>
            )}
            {section("bullets", "Bullet points", "list", bullets.map((text) => ({ text })))}
            {section("takeaways", "Key takeaways", "spark", takeaways.map((text) => ({ text })))}
            {section(
              "tasks",
              "Suggested tasks",
              "check",
              tasks.map((task) => ({
                text: task.title,
                extra: task.dueDate ? tr("Due {p0}", { p0: localDate(task.dueDate, { day: "numeric", month: "short", year: "numeric" }) }) : undefined,
              })),
            )}
            {preview.skippedDuplicateTasks > 0 && (
              <p className="subtle">
                {tr("{p0} suggested tasks were left out: this note already has them.", { p0: localNumber(preview.skippedDuplicateTasks) })}
              </p>
            )}
            {lostLinks > 0 && (
              <div className="ai-preview-warning" role="alert">
                <strong>
                  <Icon name="bolt" size={15} />
                  {tr("{p0} tasks are linked to takeaways that will be replaced.", { p0: localNumber(lostLinks) })}
                </strong>
                <p>{tr("Those links will be lost. The tasks themselves stay.")}</p>
                <label>
                  <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} disabled={busy} />
                  {tr("I understand. Replace anyway.")}
                </label>
              </div>
            )}
          </>
        )}
        {error && (
          <p className="hub-error" role="alert">
            {tr(error)}
          </p>
        )}
      </div>
    </Dialog>
  );
}
