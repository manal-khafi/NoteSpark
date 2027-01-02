import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "../App";
import TagChip from "../components/TagChip";
import { t as tr, localNumber, useI18n } from "../i18n";
import * as noteService from "../services/noteService";
import * as tagService from "../services/tagService";
import type { AiLevelInfo } from "../types/aiTypes";
import { MAX_TAGS_PER_NOTE } from "../types/tagTypes";
import type { TagRef, TagSuggestion, TagSuggestions } from "../types/tagTypes";
import { Dialog, ErrorText, Spinner } from "../WorkspacePeople";
import { tooShortForTags } from "./tagSuggestions";

// "Suggest tags", under my tags on a note (backend/TAGS.md, Suggestions). Runs only when asked.
// Nothing is ticked in advance and nothing is added before "Add selected".

const nameOf = (s: TagSuggestion) => (s.kind === "existing" ? s.tag.name : s.name);
const REASONS = {
  too_short: "Nothing to suggest yet. Write a little more first.",
  none: "No tag suggestions for this note.",
};

export default function TagSuggestionsBox({
  workspaceId,
  noteId,
  rawContent,
  noteTags,
  disabled,
  beforeSuggest,
  onLevel,
  onAdded,
  describeError,
  onNotify,
}: {
  workspaceId: number;
  noteId: number;
  rawContent: string;
  noteTags: TagRef[];
  disabled: boolean;
  // Saves pending edits; false stops here (the editor says why).
  beforeSuggest: () => Promise<boolean>;
  onLevel: (level: AiLevelInfo) => void;
  onAdded: (tags: TagRef[], created: boolean) => Promise<void>;
  describeError: (error: unknown) => string;
  onNotify: (text: string) => void;
}) {
  useI18n();
  const titleId = useId();
  const [busy, setBusy] = useState<"suggest" | "add" | null>(null);
  const [notice, setNotice] = useState(false);
  const [result, setResult] = useState<TagSuggestions | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLFieldSetElement>(null);

  // A tag added by hand meanwhile is no longer a suggestion.
  const shown = (result?.suggestions ?? []).filter((s) => !noteTags.some((tag) => tag.name.toLowerCase() === nameOf(s).toLowerCase()));
  const picked = shown.filter((s) => chosen.includes(nameOf(s)));
  const room = MAX_TAGS_PER_NOTE - noteTags.length;

  useEffect(() => {
    if (result) list.current?.querySelector("input")?.focus();
  }, [result]);

  const clear = () => {
    setResult(null);
    setChosen([]);
    setMessage("");
    setError("");
  };
  // After the next render: the button is still disabled while something runs.
  const focusButton = () => window.setTimeout(() => button.current?.focus(), 0);
  const close = () => {
    clear();
    focusButton();
  };
  const full = () => tr("This note already has {p0} of your tags, the most it can have.", { p0: localNumber(MAX_TAGS_PER_NOTE) });

  const fetchSuggestions = async (allowExternal: boolean) => {
    const answer = await tagService.suggestTags(workspaceId, noteId, allowExternal);
    if (answer.suggestions.length) setResult(answer);
    else setMessage(answer.reason === "full" ? full() : tr(REASONS[answer.reason === "too_short" ? "too_short" : "none"]));
  };

  const start = async () => {
    clear();
    if (tooShortForTags(rawContent)) return setMessage(tr(REASONS.too_short));
    if (room <= 0) return setMessage(full());
    setBusy("suggest");
    try {
      if (!(await beforeSuggest())) return;
      // Read again: a setting may have changed since the note was opened.
      const level = await noteService.getAiLevel(workspaceId, noteId);
      onLevel(level);
      if (level.level === "off") return;
      if (level.level === "external") {
        // Unknown: ask without consent, so nothing can go to an external provider.
        const mode = await noteService.getAiStatus().then((status) => status.mode, () => "local");
        if (mode === "external") return setNotice(true);
      }
      await fetchSuggestions(false);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(null);
    }
  };

  const decline = () => {
    setNotice(false);
    focusButton();
  };

  const accept = async () => {
    setNotice(false);
    setBusy("suggest");
    try {
      await fetchSuggestions(true);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(null);
    }
  };

  // One by one, with the same request as a tag typed by hand. If one is refused, the ones already
  // added stay, and the others stay here.
  const add = async () => {
    setBusy("add");
    setError("");
    let tags: TagRef[] | null = null;
    let created = false;
    let problem = "";
    for (const suggestion of picked) {
      try {
        const res = await tagService.attachTagByName(workspaceId, noteId, nameOf(suggestion));
        tags = res.tags;
        created ||= res.created;
      } catch (e) {
        problem = describeError(e);
        break;
      }
    }
    try {
      if (tags) await onAdded(tags, created);
    } catch {
      // Only the list for the tag field: read again the next time the note opens.
    }
    setBusy(null);
    if (problem) return setError(problem);
    onNotify("Tags added");
    close();
  };

  return (
    <div className="tag-suggest">
      <button type="button" className="button" ref={button} disabled={disabled || busy !== null} onClick={() => void start()}>
        {busy === "suggest" ? <Spinner /> : <Icon name="tag" size={15} />}
        {busy === "suggest" ? tr("Looking for tags...") : tr("Suggest tags")}
      </button>
      <p className="tag-suggest-message" role="status">
        {message}
      </p>
      {result && shown.length > 0 && (
        <section className="tag-suggest-panel" aria-labelledby={titleId}>
          <h3 id={titleId}>{tr("Suggested tags")}</h3>
          <p>{tr("Choose the tags to add. Nothing is added until you confirm.")}</p>
          <fieldset ref={list} disabled={busy !== null} aria-labelledby={titleId}>
            {shown.map((s) => {
              const name = nameOf(s);
              const on = chosen.includes(name);
              return (
                <label key={name}>
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={!on && picked.length >= room}
                    onChange={() => setChosen((c) => (on ? c.filter((n) => n !== name) : [...c, name]))}
                  />
                  <TagChip tag={s.kind === "existing" ? s.tag : { name, color: "neutral" }} />
                  {s.kind === "new" && <span className="tag-suggest-new">{tr("New tag")}</span>}
                </label>
              );
            })}
          </fieldset>
          {result.source === "llm" && <p>{tr("Some suggestions come from an external AI provider. Check them before adding.")}</p>}
          {result.fallbackUsed && <p>{tr("The external provider didn’t answer, so these come from NoteSpark’s own rules.")}</p>}
          <div className="tag-suggest-actions">
            <button type="button" className="button primary" disabled={!picked.length || busy !== null} onClick={() => void add()}>
              {busy === "add" && <Spinner />}
              {tr("Add selected")}
            </button>
            <button type="button" className="button" disabled={busy !== null} onClick={close}>
              {tr("Dismiss")}
            </button>
          </div>
        </section>
      )}
      <ErrorText error={error} />
      {notice && (
        <Dialog
          title={tr("Before we suggest tags")}
          busy={false}
          onClose={decline}
          onSubmit={() => void accept()}
          actions={
            <>
              <button type="button" className="button" onClick={decline} autoFocus>
                {tr("Cancel")}
              </button>
              <button type="submit" className="button primary">
                {tr("Continue")}
              </button>
            </>
          }
        >
          <p>{tr("Your note’s title and text will be sent to an external AI provider to suggest tags. Your list of tags is never sent.")}</p>
        </Dialog>
      )}
    </div>
  );
}
