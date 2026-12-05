import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Icon } from "../App";
import { localNumber, t as tr } from "../i18n";
import { relativeTime } from "../notificationText";
import { useWorkspace } from "../WorkspaceHub";
import { LoadState, Spinner } from "../WorkspacePeople";
import TagChip from "../components/TagChip";
import TagPicker from "../components/TagPicker";
import * as memberService from "../services/memberService";
import * as noteService from "../services/noteService";
import * as tagService from "../services/tagService";
import * as teamService from "../services/teamService";
import { DEFAULT_NOTE_FILTERS, NOTE_TYPES, NOTE_TYPE_LABELS, NOTE_TYPE_STYLES } from "../types/noteTypes";
import type { NoteFilters, NoteListItem, NoteSort } from "../types/noteTypes";
import type { TagRef } from "../types/tagTypes";

// The notes list for real accounts: only notes the server lets me read, with filters (no
// search), sorting and "Load more". Every text is rendered as text.

const LOST_ACCESS = "You no longer have access to this workspace.";
const SORT_LABELS: Record<NoteSort, string> = {
  updatedAt: "Last updated",
  createdAt: "Newest first",
  title: "Title A to Z",
};

function activeFilterCount(filters: NoteFilters) {
  return [
    filters.visibility,
    filters.teamId,
    filters.noteType,
    filters.authorId,
    filters.archived !== "false",
    filters.tagIds.length,
  ].filter(Boolean).length;
}

function NoteCard({ note, onOpen }: { note: NoteListItem; onOpen: () => void }) {
  return (
    <li>
      <article className={`note-card server-note-card ${note.isArchived ? "is-archived" : ""}`}>
        <div className="note-card-top">
          <span className={`type-label ${NOTE_TYPE_STYLES[note.noteType]}`}>{tr(NOTE_TYPE_LABELS[note.noteType])}</span>
          <span className="note-card-flags">
            {note.isPinned && (
              <span className="note-flag pinned">
                <Icon name="pin" size={13} />
                {tr("Pinned")}
              </span>
            )}
            {note.isArchived && <span className="type-label gray">{tr("Archived")}</span>}
          </span>
        </div>
        <h3 dir="auto">
          {/* The title is the card's one control: the whole card is clickable through it. */}
          <button type="button" className="note-card-open" onClick={onOpen}>
            {note.title}
          </button>
        </h3>
        <p dir="auto">{note.preview || tr("A fresh page for your next big thought.")}</p>
        {note.tags.length > 0 && (
          <ul className="tag-row note-card-tags" aria-label={tr("Your tags")}>
            {note.tags.map((tag) => (
              <li key={tag.id}>
                <TagChip tag={tag} />
              </li>
            ))}
          </ul>
        )}
        <p className="note-card-counts">
          {tr("{p0} bullets · {p1} takeaways", { p0: localNumber(note.bulletCount), p1: localNumber(note.takeawayCount) })}
        </p>
        <div className="note-card-footer">
          <span>
            <Icon name="clock" size={13} />
            <time dateTime={note.updatedAt} title={new Date(note.updatedAt).toLocaleString()}>
              {relativeTime(note.updatedAt)}
            </time>
          </span>
          <span className="note-card-who">
            {note.visibility === "team" ? (
              <span className="note-visibility team">
                <Icon name="users" size={12} />
                <span dir="auto">{note.team?.name ?? tr("Team")}</span>
              </span>
            ) : (
              <span className="note-visibility private">
                <Icon name="lock" size={12} />
                {tr("Private")}
              </span>
            )}
            <span className="note-author" dir="auto">
              {note.author.name}
            </span>
          </span>
        </div>
      </article>
    </li>
  );
}

export default function NoteList({
  filters,
  onFilters,
  onOpen,
  onNew,
}: {
  filters: NoteFilters;
  onFilters: (filters: NoteFilters) => void;
  onOpen: (id: number) => void;
  onNew: () => void;
}) {
  const hub = useWorkspace();
  const workspaceId = hub.space.serverId!;
  const personal = hub.space.personal;
  const fieldIds = { visibility: useId(), team: useId(), type: useId(), author: useId(), archived: useId(), sort: useId(), match: useId() };
  const [notes, setNotes] = useState<NoteListItem[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [moreError, setMoreError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [teams, setTeams] = useState<{ id: number; name: string }[]>([]);
  const [members, setMembers] = useState<{ id: number; name: string }[]>([]);
  const [myTags, setMyTags] = useState<TagRef[]>([]);
  const request = useRef(0);

  const failed = useCallback(
    (e: unknown) => {
      if (memberService.lostAccess(e)) {
        hub.dropWorkspace(LOST_ACCESS);
        return "";
      }
      return noteService.noteErrorMessage(e);
    },
    [hub],
  );

  const load = useCallback(async () => {
    const id = (request.current += 1);
    setNotes(null);
    setError("");
    try {
      const page = await noteService.listNotes(workspaceId, filters);
      if (id !== request.current) return;
      setNotes(page.notes);
      setCursor(page.nextCursor);
    } catch (e) {
      if (id === request.current) setError(failed(e));
    }
  }, [workspaceId, filters, failed]);

  useEffect(() => {
    void load();
  }, [load]);

  // Options for the filters: teams and members (team workspaces), and my tags.
  useEffect(() => {
    tagService
      .listTags(workspaceId)
      .then((res) => setMyTags(res.tags))
      .catch(() => setMyTags([]));
    if (personal) return;
    teamService
      .listTeams(workspaceId)
      .then((list) => setTeams(list.map((t) => ({ id: t.id, name: t.name }))))
      .catch(() => setTeams([]));
    memberService
      .listMembers(workspaceId)
      .then((list) => setMembers(list.map((m) => ({ id: m.id, name: `${m.firstName} ${m.lastName}`.trim() }))))
      .catch(() => setMembers([]));
  }, [workspaceId, personal]);

  const loadMore = async () => {
    if (!cursor) return;
    const id = request.current;
    setLoadingMore(true);
    setMoreError("");
    try {
      const page = await noteService.listNotes(workspaceId, filters, cursor);
      if (id !== request.current) return;
      setNotes((current) => [...(current ?? []), ...page.notes]);
      setCursor(page.nextCursor);
    } catch (e) {
      setMoreError(failed(e));
    } finally {
      setLoadingMore(false);
    }
  };

  const set = (patch: Partial<NoteFilters>) => onFilters({ ...filters, ...patch });
  const active = activeFilterCount(filters);
  const selectedTags = filters.tagIds.flatMap((id) => myTags.filter((t) => t.id === id));

  return (
    <section className="server-notes" aria-labelledby="server-notes-heading">
      <h2 id="server-notes-heading" className="sr-only">
        {tr("Notes")}
      </h2>
      <div className="page-toolbar notes-toolbar">
        <div className="filter-group">
          {!personal && (
            <>
              <label htmlFor={fieldIds.visibility} className="sr-only">
                {tr("Filter by visibility")}
              </label>
              <select
                id={fieldIds.visibility}
                value={filters.visibility}
                onChange={(e) =>
                  set({ visibility: e.target.value as NoteFilters["visibility"], ...(e.target.value === "private" ? { teamId: null } : {}) })
                }
              >
                <option value="">{tr("Private and team notes")}</option>
                <option value="private">{tr("Private notes")}</option>
                <option value="team">{tr("Team notes")}</option>
              </select>
              {filters.visibility !== "private" && teams.length > 0 && (
                <>
                  <label htmlFor={fieldIds.team} className="sr-only">
                    {tr("Filter by team")}
                  </label>
                  <select
                    id={fieldIds.team}
                    value={filters.teamId ?? ""}
                    onChange={(e) => set({ teamId: e.target.value ? Number(e.target.value) : null })}
                  >
                    <option value="">{tr("All teams")}</option>
                    {teams.map((team) => (
                      <option key={team.id} value={team.id}>
                        {team.name}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </>
          )}
          <label htmlFor={fieldIds.type} className="sr-only">
            {tr("Filter by note type")}
          </label>
          <select
            id={fieldIds.type}
            value={filters.noteType}
            onChange={(e) => set({ noteType: e.target.value as NoteFilters["noteType"] })}
          >
            <option value="">{tr("All types")}</option>
            {NOTE_TYPES.map((type) => (
              <option key={type} value={type}>
                {tr(NOTE_TYPE_LABELS[type])}
              </option>
            ))}
          </select>
          {!personal && (
            <>
              <label htmlFor={fieldIds.author} className="sr-only">
                {tr("Filter by author")}
              </label>
              <select
                id={fieldIds.author}
                value={filters.authorId ?? ""}
                onChange={(e) =>
                  set({ authorId: e.target.value === "" ? null : e.target.value === "me" ? "me" : Number(e.target.value) })
                }
              >
                <option value="">{tr("Anyone")}</option>
                <option value="me">{tr("Me")}</option>
                {members
                  .filter((m) => m.id !== hub.userId)
                  .map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                    </option>
                  ))}
              </select>
            </>
          )}
          <label htmlFor={fieldIds.archived} className="sr-only">
            {tr("Archived notes")}
          </label>
          <select
            id={fieldIds.archived}
            value={filters.archived}
            onChange={(e) => set({ archived: e.target.value as NoteFilters["archived"] })}
          >
            <option value="false">{tr("Active notes")}</option>
            <option value="true">{tr("Archived")}</option>
            <option value="all">{tr("All notes")}</option>
          </select>
          <label htmlFor={fieldIds.sort} className="sr-only">
            {tr("Sort notes")}
          </label>
          <select id={fieldIds.sort} value={filters.sort} onChange={(e) => set({ sort: e.target.value as NoteSort })}>
            {(Object.keys(SORT_LABELS) as NoteSort[]).map((sort) => (
              <option key={sort} value={sort}>
                {tr(SORT_LABELS[sort])}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="notes-tag-filter">
        <TagPicker
          label={tr("Filter by tags")}
          options={myTags}
          value={selectedTags}
          canCreate={false}
          max={10}
          onAdd={({ tag }) => {
            if (tag) set({ tagIds: [...filters.tagIds, tag.id] });
          }}
          onRemove={(tag) => set({ tagIds: filters.tagIds.filter((id) => id !== tag.id) })}
        />
        {filters.tagIds.length > 1 && (
          <div className="notes-tag-match">
            <label htmlFor={fieldIds.match} className="sr-only">
              {tr("Match")}
            </label>
            <select
              id={fieldIds.match}
              value={filters.tagMatch}
              onChange={(e) => set({ tagMatch: e.target.value as NoteFilters["tagMatch"] })}
            >
              <option value="any">{tr("Notes with any of these tags")}</option>
              <option value="all">{tr("Notes with all of these tags")}</option>
            </select>
          </div>
        )}
      </div>

      <div className="results-label notes-results" role="status">
        {notes &&
          (active
            ? tr("{p0} filters on · {p1} notes shown", { p0: localNumber(active), p1: localNumber(notes.length) })
            : tr("{p0} notes shown", { p0: localNumber(notes.length) }))}
        <span>{tr("· Pinned notes first")}</span>
        {active > 0 && (
          <button type="button" className="text-button" onClick={() => onFilters({ ...DEFAULT_NOTE_FILTERS, sort: filters.sort })}>
            {tr("Clear filters")}
          </button>
        )}
      </div>

      {!notes && <LoadState error={error} onRetry={load} />}
      {notes && !notes.length && (
        <div className="empty">
          <span className="empty-icon">
            <Icon name="note" size={28} />
          </span>
          <h3>{active ? tr("No notes match these filters") : tr("No notes yet")}</h3>
          <p>{active ? tr("Try another filter, or clear them all.") : tr("Your first note is one click away.")}</p>
          {active ? (
            <button type="button" className="button" onClick={() => onFilters({ ...DEFAULT_NOTE_FILTERS, sort: filters.sort })}>
              {tr("Clear filters")}
            </button>
          ) : (
            <button type="button" className="button primary" onClick={onNew}>
              <Icon name="plus" size={17} />
              {tr("New note")}
            </button>
          )}
        </div>
      )}
      {notes && notes.length > 0 && (
        <ul className="notes-grid server-notes-grid">
          {notes.map((note) => (
            <NoteCard key={note.id} note={note} onOpen={() => onOpen(note.id)} />
          ))}
        </ul>
      )}
      {cursor && notes && (
        <div className="notes-more">
          <button type="button" className="button" disabled={loadingMore} onClick={() => void loadMore()}>
            {loadingMore && <Spinner />}
            {tr("Load more")}
          </button>
          {moreError && (
            <p className="hub-error" role="alert">
              {tr(moreError)}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
