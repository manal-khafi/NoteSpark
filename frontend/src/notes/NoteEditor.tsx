import { personName } from "../personName";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Icon } from "../App";
import { localDate, localNumber, t as tr, useI18n } from "../i18n";
import { localToday } from "../calendar/calendarDates";
import { relativeTime } from "../notificationText";
import { useWorkspace } from "../WorkspaceHub";
import NotFound from "../NotFound";
import { Dialog, ErrorText, LoadState, Spinner } from "../WorkspacePeople";
import TagPicker from "../components/TagPicker";
import * as memberService from "../services/memberService";
import * as noteService from "../services/noteService";
import * as tagService from "../services/tagService";
import * as taskService from "../services/taskService";
import {
  MAX_BULLETS,
  MAX_TAKEAWAYS,
  NOTE_CONTENT_MAX,
  NOTE_TITLE_MAX,
  NOTE_TYPES,
  NOTE_TYPE_LABELS,
} from "../types/noteTypes";
import type { NoteChanges, NoteDetail, NoteItem, NoteType, StructurePreview, Visibility } from "../types/noteTypes";
import type { TagRef } from "../types/tagTypes";
import type { NoteTask } from "../types/taskTypes";
import Comments from "../Comments";
import NoteTasks from "../tasks/NoteTasks";
import { AI_LEVEL_DESCRIPTIONS, AI_LEVEL_LABELS, aiLevelReason } from "../aiLevel";
import type { AiLevelInfo } from "../types/aiTypes";
import AiPreviewDialog from "./AiPreviewDialog";
import ExportDialog from "./ExportDialog";
import ItemList, { type DraftItem } from "./ItemList";
import TagSuggestionsBox from "./TagSuggestionsBox";
import TemplateDialog from "./TemplateDialog";
import { applyTemplate, baseOf, canUndo, onlyHeadings, type Applied, type TemplateLanguage } from "./noteTemplates";

// The editor for real accounts. Changes are saved about 2 seconds after the last keystroke,
// with expectedUpdatedAt; a 409 NOTE_CONFLICT opens a dialog (reload theirs or keep mine).
// Pin, archive and visibility save at once. Leaving with unsaved changes asks first (and the
// browser warns when the tab is closed). Text is always plain text.

const AUTOSAVE_MS = 2000;
const LOST_ACCESS = "You no longer have access to this workspace.";

type Draft = { title: string; noteType: NoteType; rawContent: string; bullets: DraftItem[]; takeaways: DraftItem[] };
type Status = "idle" | "saving" | "error" | "conflict";

const toItems = (items: NoteItem[]): DraftItem[] => items.map((i) => ({ key: `id-${i.id}`, id: i.id, content: i.content }));
const toDraft = (note: NoteDetail): Draft => ({
  title: note.title,
  noteType: note.noteType,
  rawContent: note.rawContent,
  bullets: toItems(note.bullets),
  takeaways: toItems(note.takeaways),
});
const emptyDraft: Draft = { title: "", noteType: "general", rawContent: "", bullets: [], takeaways: [] };

// The same clean-up as the server, so "dirty" means "the server would store something else".
const cleanTitle = (title: string) => title.replace(/\s+/g, " ").trim();
const filled = (items: DraftItem[]) =>
  items.filter((i) => i.content.trim()).map((i) => ({ key: i.key, id: i.id, content: i.content.trim() }));
const sameItems = (draft: DraftItem[], saved: NoteItem[]) => {
  const list = filled(draft);
  return list.length === saved.length && list.every((item, i) => item.id === saved[i].id && item.content === saved[i].content);
};
const toInput = (items: DraftItem[]) => filled(items).map((i) => (i.id ? { id: i.id, content: i.content } : i.content));

function changesOf(draft: Draft, saved: NoteDetail): NoteChanges {
  return {
    ...(cleanTitle(draft.title) !== saved.title ? { title: cleanTitle(draft.title) } : {}),
    ...(draft.noteType !== saved.noteType ? { noteType: draft.noteType } : {}),
    ...(draft.rawContent.trim() !== saved.rawContent ? { rawContent: draft.rawContent.trim() } : {}),
    ...(!sameItems(draft.bullets, saved.bullets) ? { bullets: toInput(draft.bullets) } : {}),
    ...(!sameItems(draft.takeaways, saved.takeaways) ? { takeaways: toInput(draft.takeaways) } : {}),
  };
}

// New items get their server ids (in the order they were sent), so the next save keeps them.
function withIds(items: DraftItem[], sentKeys: string[], saved: NoteItem[]): DraftItem[] {
  const ids = new Map(sentKeys.map((key, i) => [key, saved[i]?.id]));
  return items.map((item) => (item.id || !ids.get(item.key) ? item : { ...item, id: ids.get(item.key) }));
}

export default function NoteEditor({
  noteId,
  onBack,
  onCreated,
  onOpen,
  onDeleted,
  onNotify,
  newNoteDate,
  commentId = null,
}: {
  noteId: number | null;
  // A new note's day (from the calendar); the user's today when left out.
  newNoteDate?: string;
  // A comment to show (from a mention).
  commentId?: number | null;
  onBack: () => void;
  onCreated: (id: number) => void;
  onOpen: (id: number) => void;
  onDeleted: () => void;
  onNotify: (text: string) => void;
}) {
  useI18n();
  const hub = useWorkspace();
  const workspaceId = hub.space.serverId!;
  const personal = hub.space.personal;
  const ids = { title: useId(), type: useId(), visibility: useId(), raw: useId() };

  const [saved, setSaved] = useState<NoteDetail | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(noteId !== null);
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState("");
  const [gone, setGone] = useState(false);
  // Visibility of a note that isn't created yet.
  const [newVisibility, setNewVisibility] = useState<{ visibility: Visibility; teamId: number | null }>({
    visibility: "private",
    teamId: null,
  });
  const [myTags, setMyTags] = useState<TagRef[]>([]);
  const [noteTags, setNoteTags] = useState<TagRef[]>([]);
  const [tagError, setTagError] = useState("");
  const [dialog, setDialog] = useState<"delete" | "leave" | "ai-notice" | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  // Sharing would show existing comments to a team: nothing is saved until this is confirmed.
  const [shareWarning, setShareWarning] = useState<{ teamId: number; comments: number } | null>(null);
  const [aiState, setAiState] = useState<"idle" | "loading" | "error">("idle");
  const [aiError, setAiError] = useState("");
  // The AI level in effect and whose setting decided it; null until read, or when it can't be.
  const [aiLevel, setAiLevel] = useState<AiLevelInfo | null>(null);
  // Suggestions waiting for review: nothing is saved until the person applies them.
  const [preview, setPreview] = useState<StructurePreview | null>(null);
  const [tasksReloadKey, setTasksReloadKey] = useState(0);
  // A takeaway whose "Create a task" button was pressed.
  // Templates: the picker, and what the last one did (for Undo, until the next change).
  const [choosing, setChoosing] = useState(false);
  const [template, setTemplate] = useState<Applied | null>(null);
  // Export: "loading" while the note is saved and read again, then what goes in the file.
  const [exporting, setExporting] = useState<"loading" | { note: NoteDetail; tasks: NoteTask[] } | null>(null);
  const exportRun = useRef(0);
  const rawText = useRef<HTMLTextAreaElement>(null);
  const [taskFrom, setTaskFrom] = useState<{ id: number; content: string } | null>(null);
  const clearTaskFrom = useCallback(() => setTaskFrom(null), []);

  const handleError = useCallback(
    (e: unknown): string => {
      if (memberService.lostAccess(e)) {
        hub.dropWorkspace(LOST_ACCESS);
        return "";
      }
      if (noteService.isNotFound(e)) {
        setGone(true);
        return "This note is no longer available. It may have been deleted, or you no longer have access to it.";
      }
      return noteService.noteErrorMessage(e);
    },
    [hub],
  );

  const load = useCallback(async () => {
    if (noteId === null) return;
    setLoading(true);
    try {
      const note = await noteService.getNote(workspaceId, noteId);
      setSaved(note);
      setDraft(toDraft(note));
      setNoteTags(note.tags);
      setLoadError("");
    } catch (e) {
      setLoadError(handleError(e));
    } finally {
      setLoading(false);
    }
    // Only when the note changes; a new note keeps its draft when it gets an id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);

  useEffect(() => {
    void load();
    tagService
      .listTags(workspaceId)
      .then((res) => setMyTags(res.tags))
      .catch(() => setMyTags([]));
  }, [load, workspaceId]);

  // A 404 for the note itself (deleted, or no longer readable) is shown by the editor.
  const tagError404 = (e: unknown) => (noteService.isNotFound(e) || memberService.lostAccess(e) ? handleError(e) : null);

  const canEdit = saved ? saved.permissions.edit : true;
  const savedId = saved?.id ?? null;
  useEffect(() => {
    if (loading || !canEdit) return;
    let cancelled = false;
    setAiLevel(null);
    noteService
      .getAiLevel(workspaceId, savedId)
      .then((info) => {
        if (!cancelled) setAiLevel(info);
      })
      // Nothing is shown; the button reads the level again and says so if it still can't.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [workspaceId, savedId, loading, canEdit]);
  const changes = useMemo(() => (saved ? changesOf(draft, saved) : {}), [draft, saved]);
  const isNew = saved === null;
  const hasTitle = cleanTitle(draft.title).length > 0;
  const dirty = isNew
    ? hasTitle || draft.rawContent.trim() !== "" || filled(draft.bullets).length > 0 || filled(draft.takeaways).length > 0
    : Object.keys(changes).length > 0;

  // One save at a time; a change made during a save is saved right after it.
  const saving = useRef(false);
  const again = useRef(false);
  const latest = useRef({ draft, saved, changes, newVisibility, dirty, canEdit, status });
  latest.current = { draft, saved, changes, newVisibility, dirty, canEdit, status };

  const save = useCallback(
    async (extra: NoteChanges = {}): Promise<boolean> => {
      const { draft: current, saved: base, changes: diff, newVisibility: vis } = latest.current;
      if (!latest.current.canEdit || latest.current.status === "conflict") return false;
      if (saving.current) {
        again.current = true;
        return false;
      }
      if (!cleanTitle(current.title)) {
        setError(base ? "Use a title between 1 and 200 characters." : "");
        return false;
      }
      const sentBullets = filled(current.bullets).map((i) => i.key);
      const sentTakeaways = filled(current.takeaways).map((i) => i.key);
      saving.current = true;
      setStatus("saving");
      setError("");
      try {
        let note: NoteDetail;
        if (!base) {
          note = await noteService.createNote(workspaceId, {
            title: cleanTitle(current.title),
            noteType: current.noteType,
            rawContent: current.rawContent.trim(),
            visibility: vis.visibility,
            ...(vis.visibility === "team" && vis.teamId ? { teamId: vis.teamId } : {}),
            bullets: toInput(current.bullets),
            takeaways: toInput(current.takeaways),
            // The user's own day, not the server's (UTC) one.
            noteDate: newNoteDate ?? localToday(),
          });
          onCreated(note.id);
        } else {
          const body = { ...diff, ...extra };
          if (!Object.keys(body).length) {
            setStatus("idle");
            return true;
          }
          note = await noteService.updateNote(workspaceId, base.id, { ...body, expectedUpdatedAt: base.updatedAt });
        }
        setSaved(note);
        latest.current.saved = note;
        latest.current.dirty = false;
        setDraft((d) => ({
          ...d,
          bullets: withIds(d.bullets, sentBullets, note.bullets),
          takeaways: withIds(d.takeaways, sentTakeaways, note.takeaways),
        }));
        setStatus("idle");
        return true;
      } catch (e) {
        const comments = noteService.commentsToShare(e);
        if (comments !== null && extra.teamId) {
          // The server saved nothing, and the note is still shown as it was.
          setStatus("idle");
          setShareWarning({ teamId: extra.teamId, comments });
        } else if (noteService.isConflict(e)) {
          setStatus("conflict");
        } else {
          setStatus("error");
          setError(handleError(e));
        }
        return false;
      } finally {
        saving.current = false;
        if (again.current) {
          again.current = false;
          window.setTimeout(() => void saveRef.current(), 0);
        }
      }
    },
    [workspaceId, onCreated, handleError],
  );
  const saveRef = useRef(save);
  saveRef.current = save;
  // After a failed save, autosave waits for the next change (no retry loop on a 400).
  const failedDraft = useRef<Draft | null>(null);
  useEffect(() => {
    if (status === "error") failedDraft.current = latest.current.draft;
  }, [status]);

  // Autosave about 2 seconds after the last change.
  useEffect(() => {
    if (!canEdit || !dirty || status === "conflict" || gone) return;
    if (status === "error" && failedDraft.current === draft) return;
    const timer = window.setTimeout(() => void save(), AUTOSAVE_MS);
    return () => window.clearTimeout(timer);
  }, [draft, dirty, canEdit, status, gone, save]);

  // The browser asks before closing or reloading the tab with unsaved changes.
  useEffect(() => {
    if (!dirty && status !== "saving") return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, status]);

  // Set when the person chose to lose the changes, or deleted the note.
  const discarded = useRef(false);
  // Leaving the screen another way (the sidebar): one last save of what is there.
  useEffect(
    () => () => {
      const { dirty: unsaved, canEdit: editable, status: state } = latest.current;
      if (!discarded.current && unsaved && editable && state !== "conflict" && !saving.current) void saveRef.current();
    },
    [],
  );

  // Saves, then leaves: to the list, or where Back or Forward was going.
  const leaveTo = useRef(onBack);
  const leave = async (next: () => void = onBack) => {
    while (saving.current) await new Promise((done) => window.setTimeout(done, 50));
    if (!latest.current.dirty || !latest.current.canEdit || gone) return next();
    if (await save()) return next();
    leaveTo.current = next;
    setDialog("leave");
  };
  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  const goneRef = useRef(gone);
  goneRef.current = gone;
  const { guardLeaving } = hub;
  useEffect(
    () =>
      guardLeaving((proceed) => {
        const { dirty: unsaved, canEdit: editable } = latest.current;
        if (discarded.current || goneRef.current || !editable || !(unsaved || saving.current)) return false;
        void leaveRef.current(proceed);
        return true;
      }),
    [guardLeaving],
  );

  const resolveConflict = async (keepMine: boolean) => {
    if (!saved) return;
    setBusyAction(true);
    try {
      const theirs = await noteService.getNote(workspaceId, saved.id);
      setSaved(theirs);
      setNoteTags(theirs.tags);
      if (!keepMine) setDraft(toDraft(theirs));
      setStatus("idle");
      latest.current.status = "idle";
      latest.current.saved = theirs;
      latest.current.changes = keepMine ? changesOf(latest.current.draft, theirs) : {};
      if (keepMine) await save();
      onNotify(keepMine ? "Your version was saved" : "Their version is loaded");
    } catch (e) {
      setError(handleError(e));
    } finally {
      setBusyAction(false);
    }
  };

  // Pin, archive and visibility: saved at once, with any pending edits.
  const act = async (extra: NoteChanges, done: string): Promise<boolean> => {
    setBusyAction(true);
    try {
      const ok = await save(extra);
      if (ok) onNotify(done);
      return ok;
    } finally {
      setBusyAction(false);
    }
  };

  // "Structure with AI": save pending edits, then (external provider) show the notice, then
  // fetch a preview. Nothing changes until the person applies it in AiPreviewDialog.
  const startStructure = async () => {
    const current = latest.current;
    if (!current.canEdit || aiState === "loading") return;
    if (onlyHeadings(current.draft.rawContent)) {
      onNotify("Add a few rough notes first.");
      return;
    }
    if (!current.saved || current.dirty) {
      if (!cleanTitle(current.draft.title)) {
        setError(current.saved ? "Use a title between 1 and 200 characters." : "Add a title to save this note");
        return;
      }
      const savedOk = await save();
      if (!savedOk || !latest.current.saved) return;
    }
    setAiError("");
    setAiState("loading");
    // Read again: a setting may have changed since the note was opened. If it can't be read, stop.
    let level: AiLevelInfo;
    try {
      level = await noteService.getAiLevel(workspaceId, latest.current.saved!.id);
    } catch (e) {
      setAiLevel(null);
      setAiState("error");
      setAiError(handleError(e));
      return;
    }
    setAiLevel(level);
    if (level.level === "off") {
      setAiState("idle");
      return;
    }
    if (level.level === "local") {
      await runPreview(false);
      return;
    }
    let external = false;
    try {
      external = (await noteService.getAiStatus()).mode === "external";
    } catch {
      // Unknown: ask for suggestions without consent, so nothing can go to an external provider.
      external = false;
    }
    if (external) {
      setAiState("idle");
      setDialog("ai-notice");
      return;
    }
    await runPreview(false);
  };

  const runPreview = async (allowExternal: boolean) => {
    setDialog(null);
    const base = latest.current.saved;
    if (!base) return;
    setAiState("loading");
    setAiError("");
    try {
      setPreview(await noteService.structureNote(workspaceId, base.id, { allowExternal }));
      setAiState("idle");
    } catch (e) {
      setAiState("error");
      setAiError(handleError(e));
    }
  };

  const applied = (result: { note: NoteDetail; createdTasks: unknown[] }) => {
    setPreview(null);
    setSaved(result.note);
    latest.current.saved = result.note;
    // Only bullets and takeaways change; draft.rawContent is never overwritten.
    setDraft((d) => ({ ...d, bullets: toItems(result.note.bullets), takeaways: toItems(result.note.takeaways) }));
    if (result.createdTasks.length) setTasksReloadKey((k) => k + 1);
    onNotify("A little more clarity. Your structured notes are ready.");
  };

  // Export: save pending edits, then read the note and its tasks again, so the file holds what is
  // stored now and only what the person can still see.
  const startExport = async () => {
    const run = ++exportRun.current;
    setError("");
    setExporting("loading");
    try {
      if (latest.current.canEdit && latest.current.dirty && !(await save())) {
        if (run === exportRun.current) setExporting(null);
        return;
      }
      const id = latest.current.saved!.id;
      const [note, tasks] = await Promise.all([noteService.getNote(workspaceId, id), taskService.listNoteTasks(workspaceId, id)]);
      if (run === exportRun.current) setExporting({ note, tasks });
    } catch (e) {
      if (run !== exportRun.current) return;
      setExporting(null);
      setError(handleError(e));
    }
  };
  const closeExport = () => {
    exportRun.current++;
    setExporting(null);
  };

  const focusText = (caret: number) =>
    window.setTimeout(() => {
      rawText.current?.focus();
      rawText.current?.setSelectionRange(caret, caret);
    }, 0);
  const addTemplate = (type: NoteType, language: TemplateLanguage) => {
    setChoosing(false);
    const base = baseOf(template, draft);
    const { caret, ...after } = applyTemplate(base, type, language);
    if (after.rawContent.length > NOTE_CONTENT_MAX) {
      onNotify("This note is too long to add a template.");
      return;
    }
    setTemplate({ before: { rawContent: base.rawContent, noteType: base.noteType }, after });
    setDraft((d) => ({ ...d, ...after }));
    focusText(caret);
  };
  const undoTemplate = () => {
    if (!canUndo(template, draft)) return;
    setDraft((d) => ({ ...d, ...template.before }));
    setTemplate(null);
    focusText(template.before.rawContent.length);
  };

  // A link to a note that doesn't exist, or that this account can't see.
  if (gone && !saved && noteId !== null) return <NotFound />;

  if (loading || loadError) {
    return (
      <div className="editor-page">
        <div className="editor-top">
          <button type="button" className="text-button" onClick={onBack}>
            <Icon name="chevron" size={14} className="rotate-180" />
            {tr("Back to notes")}
          </button>
        </div>
        <LoadState error={loadError} onRetry={load} />
      </div>
    );
  }

  const myTeams = hub.access?.teams ?? [];
  const visibilityValue = saved
    ? saved.visibility === "team" && saved.team
      ? `team:${saved.team.id}`
      : "private"
    : newVisibility.visibility === "team" && newVisibility.teamId
      ? `team:${newVisibility.teamId}`
      : "private";
  const canChangeVisibility = saved ? saved.permissions.changeVisibility : true;
  const words = draft.rawContent.trim() ? draft.rawContent.trim().split(/\s+/).length : 0;

  const statusText =
    status === "saving"
      ? tr("Saving…")
      : status === "conflict"
        ? tr("Edit conflict")
        : status === "error"
          ? tr("Not saved")
          : !canEdit
            ? tr("Read only")
            : isNew && !hasTitle
              ? tr("Add a title to save this note")
              : dirty
                ? tr("Unsaved changes")
                : tr("Saved");

  return (
    <div className="editor-page server-editor">
      <div className="editor-top">
        <button type="button" className="text-button" onClick={() => void leave()}>
          <Icon name="chevron" size={14} className="rotate-180" />
          {tr("Back to notes")}
        </button>
        <span className={`saved-status note-save-${status === "idle" ? (dirty ? "dirty" : "saved") : status}`} role="status" aria-live="polite">
          <span aria-hidden="true" />
          {statusText}
        </span>
        {saved && (
          <div className="editor-actions">
            {canEdit && (
              <>
                <button
                  type="button"
                  className={`icon-button ${saved.isPinned ? "is-pinned" : ""}`}
                  aria-label={saved.isPinned ? tr("Unpin note") : tr("Pin note")}
                  aria-pressed={saved.isPinned}
                  disabled={busyAction || status === "saving"}
                  onClick={() => void act({ isPinned: !saved.isPinned }, saved.isPinned ? "Note unpinned" : "Note pinned")}
                >
                  <Icon name="pin" size={19} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={saved.isArchived ? tr("Unarchive note") : tr("Archive note")}
                  aria-pressed={saved.isArchived}
                  disabled={busyAction || status === "saving"}
                  onClick={() => void act({ isArchived: !saved.isArchived }, saved.isArchived ? "Note restored" : "Note archived")}
                >
                  <Icon name="archive" size={19} />
                </button>
              </>
            )}
            <button
              type="button"
              className="icon-button"
              aria-label={tr("Export this note")}
              title={tr("Export this note")}
              disabled={busyAction || status === "saving" || status === "conflict" || gone}
              onClick={() => void startExport()}
            >
              <Icon name="export" size={18} />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label={tr("Make a private copy")}
              title={tr("Make a private copy")}
              disabled={busyAction}
              onClick={async () => {
                setBusyAction(true);
                try {
                  if (dirty && canEdit) await save();
                  const copy = await noteService.duplicateNote(workspaceId, saved.id);
                  onNotify("Private copy created");
                  onOpen(copy.id);
                } catch (e) {
                  setError(handleError(e));
                } finally {
                  setBusyAction(false);
                }
              }}
            >
              <Icon name="note" size={18} />
            </button>
            {saved.permissions.delete && (
              <button
                type="button"
                className="icon-button danger-text"
                aria-label={tr("Delete note")}
                disabled={busyAction}
                onClick={() => setDialog("delete")}
              >
                <Icon name="trash" size={18} />
              </button>
            )}
          </div>
        )}
      </div>

      {(saved?.isArchived || !canEdit) && (
        <div className="note-banners">
          {saved?.isArchived && <span className="type-label gray">{tr("Archived")}</span>}
          {!canEdit && (
            <p className="subtle">{tr("You can read this note and add your own tags, but only its author or an admin can edit it.")}</p>
          )}
        </div>
      )}

      <label htmlFor={ids.title} className="sr-only">
        {tr("Note title")}
      </label>
      <input
        id={ids.title}
        dir="auto"
        type="text"
        className="note-title-input"
        placeholder={tr("Give your idea a name...")}
        value={draft.title}
        maxLength={NOTE_TITLE_MAX}
        readOnly={!canEdit}
        autoFocus={isNew}
        aria-invalid={!hasTitle && !isNew ? true : undefined}
        onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
      />

      {(saved || newNoteDate) && (
        <p className="subtle note-date">
          <Icon name="calendar" size={14} />
          {tr("Note date: {p0}", { p0: localDate(saved?.noteDate ?? newNoteDate!, { dateStyle: "long" }) })}
        </p>
      )}

      <div className="editor-metadata">
        <label htmlFor={ids.type} className="sr-only">
          {tr("Note type")}
        </label>
        <select
          id={ids.type}
          value={draft.noteType}
          disabled={!canEdit}
          onChange={(e) => setDraft((d) => ({ ...d, noteType: e.target.value as NoteType }))}
        >
          {NOTE_TYPES.map((type) => (
            <option key={type} value={type}>
              {tr(NOTE_TYPE_LABELS[type])}
            </option>
          ))}
        </select>
        {!personal &&
          (canChangeVisibility ? (
            <>
              <label htmlFor={ids.visibility} className="sr-only">
                {tr("Who can see this note")}
              </label>
              <select
                id={ids.visibility}
                value={visibilityValue}
                disabled={busyAction || status === "saving"}
                onChange={(e) => {
                  const value = e.target.value;
                  const next =
                    value === "private"
                      ? { visibility: "private" as const, teamId: null }
                      : { visibility: "team" as const, teamId: Number(value.slice(5)) };
                  if (!saved) setNewVisibility(next);
                  else
                    void act(
                      next.visibility === "private"
                        ? { visibility: "private", teamId: null }
                        : { visibility: "team", teamId: next.teamId },
                      next.visibility === "private" ? "Note is now private" : "Note shared with the team",
                    );
                }}
              >
                <option value="private">{tr("Private: only me")}</option>
                {myTeams.map((team) => (
                  <option key={team.id} value={`team:${team.id}`}>
                    {tr("Team: {p0}", { p0: team.name })}
                  </option>
                ))}
                {saved?.team && !myTeams.some((team) => team.id === saved.team!.id) && (
                  <option value={`team:${saved.team.id}`} disabled>
                    {tr("Team: {p0}", { p0: saved.team.name })}
                  </option>
                )}
              </select>
            </>
          ) : (
            <span className={`type-label ${saved?.visibility === "team" ? "blue" : "gray"}`}>
              <Icon name={saved?.visibility === "team" ? "users" : "lock"} size={13} />
              {saved?.team ? tr("Shared with {p0}", { p0: saved.team.name }) : tr("Private note")}
            </span>
          ))}
        {saved && (
          <span className="subtle note-meta">
            <span dir="auto">{tr("By {p0}", { p0: personName(saved.author.name, tr) })}</span>
            {" · "}
            <time dateTime={saved.updatedAt}>{tr("updated {p0}", { p0: relativeTime(saved.updatedAt) })}</time>
          </span>
        )}
      </div>
      {!personal && canChangeVisibility && !myTeams.length && (
        <p className="subtle note-hint">{tr("Join a team to share notes with it.")}</p>
      )}

      <div className="note-tags-row">
        {saved ? (
          <TagPicker
            label={tr("Your tags on this note")}
            hint={tr("Only you see your tags.")}
            options={myTags}
            value={noteTags}
            error={tagError}
            onAdd={async ({ tag, name }) => {
              setTagError("");
              try {
                const res = await tagService.attachTagByName(workspaceId, saved.id, tag?.name ?? name);
                setNoteTags(res.tags);
                if (res.created) setMyTags((await tagService.listTags(workspaceId)).tags);
              } catch (e) {
                setTagError(tagError404(e) ?? tagService.tagErrorMessage(e));
                throw e;
              }
            }}
            onRemove={async (tag) => {
              setTagError("");
              try {
                const next = noteTags.filter((t) => t.id !== tag.id).map((t) => t.id);
                setNoteTags(await tagService.setNoteTags(workspaceId, saved.id, next));
              } catch (e) {
                setTagError(tagError404(e) ?? tagService.tagErrorMessage(e));
                throw e;
              }
            }}
          />
        ) : (
          <p className="subtle">{tr("Tags can be added once the note is saved.")}</p>
        )}
        {saved && canEdit && !gone && aiLevel && aiLevel.level !== "off" && (
          <TagSuggestionsBox
            key={saved.id}
            workspaceId={workspaceId}
            noteId={saved.id}
            rawContent={draft.rawContent}
            noteTags={noteTags}
            disabled={busyAction || status === "saving" || status === "conflict"}
            beforeSuggest={async () => !latest.current.dirty || save()}
            onLevel={setAiLevel}
            onAdded={async (tags, created) => {
              setNoteTags(tags);
              if (created) setMyTags((await tagService.listTags(workspaceId)).tags);
            }}
            describeError={(e) => tagError404(e) ?? tagService.tagErrorMessage(e)}
            onNotify={onNotify}
          />
        )}
      </div>

      {error && (
        <div className="hub-load-error note-save-error" role="alert">
          <p className="hub-error">{tr(error)}</p>
          {!gone && status === "error" && (
            <button type="button" className="button" onClick={() => void save()}>
              {tr("Try again")}
            </button>
          )}
          {gone && (
            <button type="button" className="button" onClick={onDeleted}>
              {tr("Back to notes")}
            </button>
          )}
        </div>
      )}

      <div className="editor-columns">
        <section className="panel raw-panel" aria-labelledby={`${ids.raw}-title`}>
          <div className="editor-panel-title">
            <span className="editor-heading-icon">
              <Icon name="note" size={19} />
            </span>
            <div>
              <h2 id={`${ids.raw}-title`}>{tr("The rough notes")}</h2>
              <p>{tr("No perfect sentences needed. Just get it down.")}</p>
            </div>
          </div>
          {canEdit && (
            <div className="template-bar">
              <button type="button" className="button" disabled={gone || status === "conflict"} onClick={() => setChoosing(true)}>
                <Icon name="list" size={16} />
                {tr("Use a template")}
              </button>
              {canUndo(template, draft) && (
                <>
                  <span role="status">{tr("Template added")}</span>
                  <button type="button" className="text-button" onClick={undoTemplate}>
                    {tr("Undo")}
                  </button>
                </>
              )}
            </div>
          )}
          <textarea
            id={ids.raw}
            ref={rawText}
            dir="auto"
            className="raw-textarea"
            aria-label={tr("Raw notes")}
            placeholder={tr("A thought, a conversation, a whole lecture. Start anywhere...")}
            value={draft.rawContent}
            maxLength={NOTE_CONTENT_MAX}
            readOnly={!canEdit}
            onChange={(e) => setDraft((d) => ({ ...d, rawContent: e.target.value }))}
          />
          <div className="raw-footer">
            <span>
              {tr("{p0} words", { p0: localNumber(words) })}{" "}
              <span>{tr("· Your original is always kept")}</span>
            </span>
            {canEdit && aiLevel?.level !== "off" && (
              <button
                type="button"
                className="button primary"
                disabled={aiState === "loading" || busyAction || status === "saving" || status === "conflict" || gone}
                onClick={() => void startStructure()}
              >
                <Icon name="spark" size={17} />
                {aiState === "loading" ? tr("Finding the clarity...") : tr("Structure with AI")}
              </button>
            )}
          </div>
          {canEdit && aiLevel && (
            <p className="ai-level-note" role="status">
              <strong>{tr(AI_LEVEL_LABELS[aiLevel.level])}</strong> · {tr(aiLevelReason(aiLevel))}{" "}
              {tr(AI_LEVEL_DESCRIPTIONS[aiLevel.level])}
            </p>
          )}
        </section>
        <section className="panel structured-panel">
          <div className="editor-panel-title">
            <span className="editor-heading-icon ai">
              <Icon name="spark" size={19} />
            </span>
            <div>
              <h2>{tr("A little more clarity")}</h2>
              <p>{tr("Your thinking, organized. Always yours to edit.")}</p>
            </div>
          </div>
          {aiState === "loading" ? (
            <div className="ai-loading" role="status">
              <span className="loading-spark">
                <Icon name="spark" size={30} />
              </span>
              <h3>{tr("Connecting the dots...")}</h3>
              <p>{tr("Your original notes are safe and sound.")}</p>
              {[85, 100, 65, 90, 75].map((w, i) => (
                <div className="skeleton" key={i} style={{ width: `${w}%` }} />
              ))}
            </div>
          ) : (
            <>
              {aiError && (
                <div className="ai-error" role="alert">
                  <strong>{tr("A small spark, not quite a flame.")}</strong>
                  <p>{tr(aiError)}</p>
                  <div>
                    <button type="button" onClick={() => void startStructure()}>
                      {tr("Try again")}
                    </button>
                  </div>
                </div>
              )}
              <div className="structured-section">
            <h3>
              <Icon name="list" size={17} />
              {tr("Bullet points ")}
              <span>{localNumber(filled(draft.bullets).length)}</span>
            </h3>
            <ItemList
              kind="bullets"
              items={draft.bullets}
              max={MAX_BULLETS}
              readOnly={!canEdit}
              onChange={(bullets) => setDraft((d) => ({ ...d, bullets }))}
            />
          </div>
          <div className="structured-section">
            <h3>
              <Icon name="spark" size={17} />
              {tr("Key takeaways ")}
              <span>{localNumber(filled(draft.takeaways).length)}</span>
            </h3>
            <ItemList
              kind="takeaways"
              items={draft.takeaways}
              max={MAX_TAKEAWAYS}
              readOnly={!canEdit}
              onChange={(takeaways) => setDraft((d) => ({ ...d, takeaways }))}
              onCreateTask={saved ? (item) => setTaskFrom({ id: item.id, content: item.content }) : undefined}
            />
          </div>
          {saved && (
            <NoteTasks
              workspaceId={workspaceId}
              note={{ id: saved.id, title: saved.title, visibility: saved.visibility }}
              fromTakeaway={taskFrom}
              onTakeawayHandled={clearTaskFrom}
              onNotify={onNotify}
              reloadKey={tasksReloadKey}
            />
          )}
            </>
          )}
        </section>
      </div>

      {saved && (
        <Comments
          workspaceId={workspaceId}
          target={{ kind: "note", id: saved.id }}
          audience={
            saved.visibility === "team" ? "Everyone who can see this note can read its comments." : "Only you can see these comments."
          }
          focusId={commentId}
          onNotify={onNotify}
        />
      )}

      {exporting && <ExportDialog source={exporting === "loading" ? null : exporting} onClose={closeExport} />}
      {choosing && <TemplateDialog hasText={baseOf(template, draft).rawContent.trim() !== ""} onChoose={addTemplate} onClose={() => setChoosing(false)} />}
      {shareWarning && (
        <Dialog
          alert
          title={tr("Share the comments too?")}
          busy={busyAction}
          onClose={() => setShareWarning(null)}
          onSubmit={async () => {
            const { teamId, comments } = shareWarning;
            // If comments were added meanwhile, the server asks again with the new number.
            if (await act({ visibility: "team", teamId, confirmComments: comments }, "Note shared with the team")) setShareWarning(null);
          }}
          actions={
            <>
              <button type="button" className="button" disabled={busyAction} onClick={() => setShareWarning(null)} autoFocus>
                {tr("Cancel")}
              </button>
              <button type="submit" className="button primary" disabled={busyAction || status === "saving"}>
                {busyAction && <Spinner />}
                {tr("Share note and comments")}
              </button>
            </>
          }
        >
          <p dir="auto">
            {tr("The team “{team}” will be able to read the comments already on this note and its tasks: {count}. If you cancel, nothing changes.", {
              team: myTeams.find((team) => team.id === shareWarning.teamId)?.name ?? "",
              count: localNumber(shareWarning.comments),
            })}
          </p>
          <ErrorText error={error} />
        </Dialog>
      )}

      {status === "conflict" && saved && (
        <Dialog
          alert
          title={tr("Someone else changed this note")}
          busy={busyAction}
          onClose={() => undefined}
          onSubmit={() => void resolveConflict(false)}
          actions={
            <>
              <button type="button" className="button" disabled={busyAction} onClick={() => void resolveConflict(true)}>
                {tr("Keep mine")}
              </button>
              <button type="submit" className="button primary" disabled={busyAction} autoFocus>
                {busyAction && <Spinner />}
                {tr("Reload their version")}
              </button>
            </>
          }
        >
          <p>
            {tr(
              "Their changes were saved while you were editing. Reload their version (your unsaved changes are lost), or keep yours (it replaces theirs).",
            )}
          </p>
        </Dialog>
      )}

      {dialog === "delete" && saved && (
        <DeleteNoteDialog
          note={saved}
          onClose={() => setDialog(null)}
          onDeleted={() => {
            setDialog(null);
            setSaved(null);
            latest.current.dirty = false;
            discarded.current = true;
            onNotify("Note deleted");
            onDeleted();
          }}
          handleError={handleError}
        />
      )}

      {dialog === "ai-notice" && (
        <Dialog
          title={tr("Before we build suggestions")}
          busy={aiState === "loading"}
          onClose={() => setDialog(null)}
          onSubmit={() => void runPreview(true)}
          actions={
            <>
              <button type="button" className="button" onClick={() => setDialog(null)} autoFocus>
                {tr("Cancel")}
              </button>
              <button type="submit" className="button primary">
                {tr("Continue")}
              </button>
            </>
          }
        >
          <p>{tr("Your note’s title and text will be sent to an external AI provider to build suggestions.")}</p>
        </Dialog>
      )}

      {preview && saved && (
        <AiPreviewDialog
          workspaceId={workspaceId}
          noteId={saved.id}
          preview={preview}
          noteSparkOnly={aiLevel?.level === "local"}
          existingTakeaways={saved.takeaways}
          hasExistingItems={saved.bullets.length > 0 || saved.takeaways.length > 0}
          onClose={() => setPreview(null)}
          onApplied={applied}
          describeError={handleError}
        />
      )}

      {dialog === "leave" && (
        <Dialog
          alert
          title={tr("Leave without saving?")}
          busy={false}
          onClose={() => setDialog(null)}
          onSubmit={() => setDialog(null)}
          actions={
            <>
              <button
                type="button"
                className="button danger"
                onClick={() => {
                  latest.current.dirty = false;
                  discarded.current = true;
                  leaveTo.current();
                }}
              >
                {tr("Leave without saving")}
              </button>
              <button type="submit" className="button primary" autoFocus>
                {tr("Stay on this note")}
              </button>
            </>
          }
        >
          <p>{tr("Your latest changes couldn’t be saved yet. If you leave now, they are lost.")}</p>
        </Dialog>
      )}
    </div>
  );
}

function DeleteNoteDialog({
  note,
  onClose,
  onDeleted,
  handleError,
}: {
  note: NoteDetail;
  onClose: () => void;
  onDeleted: () => void;
  handleError: (e: unknown) => string;
}) {
  const hub = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Dialog
      alert
      title={tr("Delete “{p0}”?", { p0: note.title })}
      busy={busy}
      onClose={onClose}
      onSubmit={async () => {
        setBusy(true);
        setError("");
        try {
          await noteService.deleteNote(hub.space.serverId!, note.id);
          onDeleted();
        } catch (e) {
          setError(handleError(e));
          setBusy(false);
        }
      }}
      actions={
        <>
          <button type="button" className="button" disabled={busy} onClick={onClose} autoFocus>
            {tr("Keep note")}
          </button>
          <button type="submit" className="button danger" disabled={busy}>
            {busy && <Spinner />}
            {tr("Delete note")}
          </button>
        </>
      }
    >
      <p>
        {note.visibility === "team"
          ? tr("Its bullet points, takeaways and comments are deleted too, for everyone in the team. This can’t be undone.")
          : tr("Its bullet points, takeaways and comments are deleted too. This can’t be undone.")}
      </p>
      <ErrorText error={error} />
    </Dialog>
  );
}
