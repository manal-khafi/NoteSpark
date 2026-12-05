import { useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { t as tr } from "../i18n";
import { normalizeTagName, tagNameError } from "../services/tagService";
import { MAX_TAGS_PER_NOTE } from "../types/tagTypes";
import type { TagRef } from "../types/tagTypes";
import TagChip from "./TagChip";
import "../tags.css";

// Chips for the selected tags and an input with suggestions from my tags (an ARIA combobox).
// Enter or a comma adds the highlighted suggestion, or the typed name (an existing tag in any
// case, or a new one); x or Backspace in the empty input removes; arrows move in the list;
// Escape closes it. Saving is up to the parent (see backend/TAGS.md for the notes editor):
//
//   <TagPicker
//     label={tr("Tags")}
//     options={myTags}                  // TagRef[] from tagService.listTags
//     value={noteTags}                  // TagRef[] on this note
//     onAdd={async ({ tag, name }) => { // tag: an existing one; otherwise create `name`
//       const res = await tagService.attachTagByName(workspaceId, noteId, tag?.name ?? name);
//       setNoteTags(res.tags);
//     }}
//     onRemove={async (tag) => setNoteTags(await tagService.setNoteTags(workspaceId, noteId, ids without tag))}
//     error={error}                     // a translation key, shown under the input
//   />
//
// If onAdd or onRemove throws, the typed text stays so the person can try again.

type AddRequest = { tag?: TagRef; name: string };
type Option = { kind: "tag"; tag: TagRef } | { kind: "create"; name: string };

const MAX_SUGGESTIONS = 8;
const sameName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "accent" }) === 0;

export default function TagPicker({
  label,
  options,
  value,
  onAdd,
  onRemove,
  max = MAX_TAGS_PER_NOTE,
  disabled = false,
  canCreate = true,
  error = "",
  hint,
}: {
  label: string;
  options: TagRef[];
  value: TagRef[];
  onAdd: (request: AddRequest) => Promise<void> | void;
  onRemove: (tag: TagRef) => Promise<void> | void;
  max?: number;
  disabled?: boolean;
  canCreate?: boolean;
  error?: string;
  hint?: string;
}) {
  const ids = { input: useId(), list: useId(), hint: useId(), error: useId(), limit: useId() };
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState("");
  const [announcement, setAnnouncement] = useState("");

  const full = value.length >= max;
  const query = normalizeTagName(text);
  const chosen = useMemo(() => new Set(value.map((tag) => tag.id)), [value]);

  const choices: Option[] = useMemo(() => {
    const lower = query.toLocaleLowerCase();
    const matches = options
      .filter((tag) => !chosen.has(tag.id) && tag.name.toLocaleLowerCase().includes(lower))
      .slice(0, MAX_SUGGESTIONS)
      .map((tag): Option => ({ kind: "tag", tag }));
    const exists = options.some((tag) => sameName(tag.name, query));
    if (canCreate && query && !exists) matches.push({ kind: "create", name: query });
    return matches;
  }, [options, chosen, query, canCreate]);

  const listOpen = open && !full && !disabled && choices.length > 0;
  const activeOption = listOpen && active >= 0 ? choices[active] : undefined;

  async function add(request: AddRequest, keepText = false) {
    if (busy || disabled) return;
    if (full) {
      setLocalError(`A note can have up to ${max} of your tags.`);
      return;
    }
    const name = request.tag?.name ?? request.name;
    if (request.tag && chosen.has(request.tag.id)) {
      setText("");
      return;
    }
    if (!request.tag) {
      const problem = tagNameError(name);
      if (problem) {
        setLocalError(problem);
        return;
      }
    }
    setBusy(true);
    setLocalError("");
    try {
      await onAdd(request);
      if (!keepText) setText("");
      setActive(-1);
      setAnnouncement(tr("{p0} added", { p0: name }));
    } catch {
      // The parent shows the error; the text stays so it can be fixed.
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  // The typed name: my tag with that name in any case if there is one, otherwise a new one.
  function commitTyped(raw = text, keepText = false) {
    const name = normalizeTagName(raw);
    if (!name) return;
    const existing = options.find((tag) => sameName(tag.name, name));
    if (existing) void add({ tag: existing, name: existing.name }, keepText);
    else if (canCreate) void add({ name }, keepText);
    else setLocalError("Choose one of your tags.");
  }

  async function remove(tag: TagRef) {
    if (busy || disabled) return;
    setBusy(true);
    setLocalError("");
    try {
      await onRemove(tag);
      setAnnouncement(tr("{p0} removed", { p0: tag.name }));
    } catch {
      // Shown by the parent.
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (!choices.length) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((current) => (current + step + choices.length) % choices.length);
    } else if (event.key === "Enter" || event.key === ",") {
      if (event.nativeEvent.isComposing) return;
      event.preventDefault();
      if (activeOption?.kind === "tag") void add({ tag: activeOption.tag, name: activeOption.tag.name });
      else if (activeOption?.kind === "create") void add({ name: activeOption.name });
      else commitTyped();
    } else if (event.key === "Escape" && listOpen) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setActive(-1);
    } else if (event.key === "Backspace" && !text && value.length) {
      void remove(value[value.length - 1]);
    }
  }

  const message = localError || error;
  const describedBy = [hint ? ids.hint : "", full ? ids.limit : "", message ? ids.error : ""].filter(Boolean).join(" ");

  return (
    <div className="tag-picker" aria-busy={busy}>
      <label htmlFor={ids.input} className="tag-picker-label">
        {label}
      </label>
      <div className={`tag-picker-box ${disabled ? "disabled" : ""}`} onClick={() => inputRef.current?.focus()}>
        {value.length > 0 && (
          <ul className="tag-picker-chips" aria-label={tr("Selected tags")}>
            {value.map((tag) => (
              <li key={tag.id}>
                <TagChip tag={tag} disabled={busy || disabled} onRemove={() => void remove(tag)} />
              </li>
            ))}
          </ul>
        )}
        <input
          ref={inputRef}
          id={ids.input}
          dir="auto"
          type="text"
          role="combobox"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={listOpen}
          aria-controls={ids.list}
          aria-activedescendant={activeOption ? `${ids.list}-${active}` : undefined}
          aria-describedby={describedBy || undefined}
          aria-invalid={message ? true : undefined}
          readOnly={full}
          disabled={disabled}
          value={text}
          placeholder={full ? tr("Tag limit reached") : tr("Add a tag…")}
          onChange={(e) => {
            const next = e.target.value;
            setLocalError("");
            // A pasted comma ends a tag: the first name is added, the rest stays in the input
            // (Enter or a comma adds the next one). A typed comma is handled in onKeyDown.
            if (next.includes(",")) {
              const parts = next.split(",");
              const index = parts.findIndex((part) => normalizeTagName(part));
              const isLast = index === parts.length - 1;
              setText(index < 0 || isLast ? (parts.pop() ?? "") : parts.slice(index + 1).join(",").trimStart());
              if (index >= 0 && !isLast) commitTyped(parts[index], true);
              return;
            }
            setText(next);
            setOpen(true);
            setActive(-1);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
        />
      </div>
      <ul id={ids.list} role="listbox" aria-label={tr("Your tags")} className="tag-picker-list" hidden={!listOpen}>
        {listOpen &&
          choices.map((option, index) => (
            <li
              key={option.kind === "tag" ? option.tag.id : "create"}
              id={`${ids.list}-${index}`}
              role="option"
              aria-selected={index === active}
              className={index === active ? "active" : ""}
              // Keeps the focus in the input.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() =>
                option.kind === "tag"
                  ? void add({ tag: option.tag, name: option.tag.name })
                  : void add({ name: option.name })
              }
            >
              {option.kind === "tag" ? (
                <TagChip tag={option.tag} />
              ) : (
                <span className="tag-picker-create" dir="auto">
                  {tr("Create “{p0}”", { p0: option.name })}
                </span>
              )}
            </li>
          ))}
      </ul>
      {hint && (
        <p id={ids.hint} className="tag-picker-hint">
          {hint}
        </p>
      )}
      {full && (
        <p id={ids.limit} className="tag-picker-hint" role="status">
          {tr("A note can have up to {p0} of your tags.", { p0: max })}
        </p>
      )}
      {message && (
        <p id={ids.error} className="hub-error" role="alert">
          {tr(message)}
        </p>
      )}
      <span className="sr-only" aria-live="polite">
        {announcement}
      </span>
    </div>
  );
}
