import { useCallback, useEffect, useState } from "react";
import { Icon } from "../App";
import { t as tr, useI18n } from "../i18n";
import { useWorkspace } from "../WorkspaceHub";
import { DEFAULT_NOTE_FILTERS, NOTE_SEARCH_MAX, NOTE_TYPES } from "../types/noteTypes";
import type { NoteFilters } from "../types/noteTypes";
import NoteEditor from "./NoteEditor";
import NoteList from "./NoteList";

// The Notes page for real accounts: the list, or the editor of one note (or of a new one).
// The demo account keeps its own notes in App.tsx. See backend/NOTES.md.

type View = { mode: "list" } | { mode: "edit"; noteId: number | null; session: number; noteDate?: string; commentId?: number | null };

// The search and filters are kept for the tab's session, per workspace, so they are still there
// after opening a note or another page. Storage can be full or blocked: then they live in memory.
const storageKey = (workspaceId: number) => `notespark.noteFilters.${workspaceId}`;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function readFilters(workspaceId: number): NoteFilters {
  try {
    const raw = JSON.parse(sessionStorage.getItem(storageKey(workspaceId)) ?? "null") as Partial<NoteFilters> | null;
    if (!raw || typeof raw !== "object") return DEFAULT_NOTE_FILTERS;
    const d = DEFAULT_NOTE_FILTERS;
    const pick = <T,>(value: unknown, ok: (v: unknown) => boolean, fallback: T): T => (ok(value) ? (value as T) : fallback);
    const id = (v: unknown) => Number.isInteger(v) && (v as number) > 0;
    return {
      q: pick(raw.q, (v) => typeof v === "string" && v.length <= NOTE_SEARCH_MAX, d.q),
      visibility: pick(raw.visibility, (v) => v === "" || v === "private" || v === "team", d.visibility),
      teamId: pick(raw.teamId, (v) => v === null || id(v), d.teamId),
      noteType: pick(raw.noteType, (v) => v === "" || (NOTE_TYPES as readonly unknown[]).includes(v), d.noteType),
      authorId: pick(raw.authorId, (v) => v === null || v === "me" || id(v), d.authorId),
      archived: pick(raw.archived, (v) => v === "false" || v === "true" || v === "all", d.archived),
      pinned: pick(raw.pinned, (v) => v === "" || v === "true" || v === "false", d.pinned),
      taskStatus: pick(raw.taskStatus, (v) => v === "" || v === "open" || v === "completed" || v === "none", d.taskStatus),
      createdFrom: pick(raw.createdFrom, (v) => v === "" || (typeof v === "string" && DAY.test(v)), d.createdFrom),
      createdTo: pick(raw.createdTo, (v) => v === "" || (typeof v === "string" && DAY.test(v)), d.createdTo),
      tagIds: pick(raw.tagIds, (v) => Array.isArray(v) && v.length <= 10 && v.every(id), d.tagIds),
      tagMatch: pick(raw.tagMatch, (v) => v === "any" || v === "all", d.tagMatch),
      sort: pick(raw.sort, (v) => v === "relevance" || v === "updatedAt" || v === "createdAt" || v === "title", d.sort),
    };
  } catch {
    return DEFAULT_NOTE_FILTERS;
  }
}

function saveFilters(workspaceId: number, filters: NoteFilters) {
  try {
    sessionStorage.setItem(storageKey(workspaceId), JSON.stringify(filters));
  } catch {
    // Kept in memory only.
  }
}

export default function ServerNotes({
  startNew,
  newNoteDate = null,
  onStarted,
  openNoteId = null,
  openCommentId = null,
  onOpenedNote,
  showTagId = null,
  onShownTag,
  onNotify,
}: {
  // A note to open (from a task's panel); onOpenedNote is called once it is taken.
  openNoteId?: number | null;
  // With openNoteId: the comment to show (from a mention).
  openCommentId?: number | null;
  onOpenedNote?: () => void;
  // Show the list filtered by one of the caller's tags (from the dashboard); onShownTag is
  // called once it is applied.
  showTagId?: number | null;
  onShownTag?: () => void;
  // "New note" was pressed elsewhere in the app: open a new note, then call onStarted.
  startNew: boolean;
  // With startNew: the new note's day (from the calendar).
  newNoteDate?: string | null;
  onStarted: () => void;
  onNotify: (text: string) => void;
}) {
  useI18n();
  const workspaceId = useWorkspace().space.serverId!;
  const [view, setView] = useState<View>({ mode: "list" });
  // Kept while a note is open, so the list comes back as it was.
  const [filters, setFilters] = useState<NoteFilters>(() => readFilters(workspaceId));
  const changeFilters = useCallback(
    (next: NoteFilters) => {
      setFilters(next);
      saveFilters(workspaceId, next);
    },
    [workspaceId],
  );
  const open = (noteId: number | null, noteDate?: string, commentId?: number | null) =>
    setView({ mode: "edit", noteId, session: Date.now(), noteDate, commentId });

  useEffect(() => {
    if (!startNew) return;
    open(null, newNoteDate ?? undefined);
    onStarted();
  }, [startNew, newNoteDate, onStarted]);

  useEffect(() => {
    if (openNoteId === null) return;
    open(openNoteId, undefined, openCommentId);
    onOpenedNote?.();
  }, [openNoteId, openCommentId, onOpenedNote]);

  useEffect(() => {
    if (showTagId === null) return;
    setView({ mode: "list" });
    changeFilters({ ...DEFAULT_NOTE_FILTERS, tagIds: [showTagId] });
    onShownTag?.();
  }, [showTagId, onShownTag, changeFilters]);

  if (view.mode === "edit") {
    return (
      <NoteEditor
        // A new session for each note opened; a new note keeps its session when it is created,
        // so typing during the first save isn't lost.
        key={view.session}
        noteId={view.noteId}
        newNoteDate={view.noteDate}
        commentId={view.commentId}
        onBack={() => setView({ mode: "list" })}
        onDeleted={() => setView({ mode: "list" })}
        onCreated={(noteId) => setView((current) => (current.mode === "edit" ? { ...current, noteId } : current))}
        onOpen={(noteId) => open(noteId)}
        onNotify={onNotify}
      />
    );
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <h1>{tr("Your notes")}</h1>
          <p>{tr("From a passing thought to your next big thing. It all starts here.")}</p>
        </div>
        <button type="button" className="button primary" onClick={() => open(null)}>
          <Icon name="plus" size={17} />
          {tr("New note")}
        </button>
      </div>
      <NoteList filters={filters} onFilters={changeFilters} onOpen={(id) => open(id)} onNew={() => open(null)} />
    </>
  );
}
