import { useEffect, useState } from "react";
import { Icon } from "../App";
import { t as tr, useI18n } from "../i18n";
import { DEFAULT_NOTE_FILTERS } from "../types/noteTypes";
import type { NoteFilters } from "../types/noteTypes";
import NoteEditor from "./NoteEditor";
import NoteList from "./NoteList";
import "../notes.css";

// The Notes page for real accounts: the list, or the editor of one note (or of a new one).
// The demo account keeps its own notes in App.tsx. See backend/NOTES.md.

type View = { mode: "list" } | { mode: "edit"; noteId: number | null; session: number };

export default function ServerNotes({
  startNew,
  onStarted,
  onNotify,
}: {
  // "New note" was pressed elsewhere in the app: open a new note, then call onStarted.
  startNew: boolean;
  onStarted: () => void;
  onNotify: (text: string) => void;
}) {
  useI18n();
  const [view, setView] = useState<View>({ mode: "list" });
  // Kept while a note is open, so the list comes back as it was.
  const [filters, setFilters] = useState<NoteFilters>(DEFAULT_NOTE_FILTERS);
  const open = (noteId: number | null) => setView({ mode: "edit", noteId, session: Date.now() });

  useEffect(() => {
    if (!startNew) return;
    open(null);
    onStarted();
  }, [startNew, onStarted]);

  if (view.mode === "edit") {
    return (
      <NoteEditor
        // A new session for each note opened; a new note keeps its session when it is created,
        // so typing during the first save isn't lost.
        key={view.session}
        noteId={view.noteId}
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
      <NoteList filters={filters} onFilters={setFilters} onOpen={(id) => open(id)} onNew={() => open(null)} />
    </>
  );
}
