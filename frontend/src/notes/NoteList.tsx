import { personName } from "../personName";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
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
import {
  DEFAULT_NOTE_FILTERS,
  NOTE_SEARCH_MAX,
  NOTE_SEARCH_MIN,
  NOTE_TYPES,
  NOTE_TYPE_LABELS,
  NOTE_TYPE_STYLES,
  searchText,
} from "../types/noteTypes";
import type { NoteFilters, NoteListItem, NoteSort, SearchField, TextRange } from "../types/noteTypes";
import type { TagRef } from "../types/tagTypes";

// The notes list for real accounts: only notes the server lets me read, with a search bar,
// filters, sorting and "Load more". Every text is rendered as text: highlights split the text
// at the server's positions and wrap the matches in <mark>, never HTML.

const LOST_ACCESS = "You no longer have access to this workspace.";
const SEARCH_DELAY_MS = 300;
const TASK_STATUS_LABELS: Record<Exclude<NoteFilters["taskStatus"], "">, string> = {
  open: "With open tasks",
  completed: "All tasks completed",
  none: "Without tasks",
};

const SORT_LABELS: Record<NoteSort, string> = {
  relevance: "Best match",
  updatedAt: "Last updated",
  createdAt: "Newest first",
  title: "Title A to Z",
};
const FIELD_LABELS: Record<SearchField, string> = {
  title: "Title",
  content: "Content",
  bullet: "Bullet point",
  takeaway: "Takeaway",
  tag: "Tag",
};

// The text with each range in a <mark>. Ranges come sorted and apart from the server.
export function Highlight({ text, ranges = [] }: { text: string; ranges?: TextRange[] }) {
  if (!ranges.length) return <>{text}</>;
  const parts: ReactNode[] = [];
  let at = 0;
  for (const { start, length } of ranges) {
    if (start < at || start + length > text.length) continue;
    if (start > at) parts.push(text.slice(at, start));
    parts.push(<mark key={start}>{text.slice(start, start + length)}</mark>);
    at = start + length;
  }
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || !!target.closest("[role=dialog]"));

const formatDay = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(document.documentElement.lang || undefined, { dateStyle: "medium" });
};

function NoteCard({ note, onOpen }: { note: NoteListItem; onOpen: () => void }) {
  const snippet = note.snippet;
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
            <Highlight text={note.title} ranges={note.titleMatches} />
          </button>
        </h3>
        {snippet ? (
          <p dir="auto" className="note-snippet">
            {snippet.field !== "content" && <span className="note-snippet-field">{tr(FIELD_LABELS[snippet.field])}: </span>}
            <Highlight text={snippet.text} ranges={snippet.ranges} />
          </p>
        ) : (
          <p dir="auto">{note.preview || tr("A fresh page for your next big thought.")}</p>
        )}
        {note.matchedIn && note.matchedIn.length > 0 && (
          <p className="match-badges">
            <span className="sr-only">{tr("Found in")}: </span>
            {note.matchedIn.map((field) => (
              <span key={field} className={`match-badge ${field}`}>
                {tr(FIELD_LABELS[field])}
              </span>
            ))}
          </p>
        )}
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
              {personName(note.author.name, tr)}
            </span>
          </span>
        </div>
      </article>
    </li>
  );
}

type Chip = { key: string; label: string; remove: () => void };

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
  const fieldIds = {
    search: useId(),
    searchHint: useId(),
    visibility: useId(),
    team: useId(),
    type: useId(),
    author: useId(),
    archived: useId(),
    pinned: useId(),
    taskStatus: useId(),
    from: useId(),
    to: useId(),
    sort: useId(),
    match: useId(),
  };
  const [notes, setNotes] = useState<NoteListItem[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [moreError, setMoreError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [teams, setTeams] = useState<{ id: number; name: string }[]>([]);
  const [members, setMembers] = useState<{ id: number; name: string }[]>([]);
  const [myTags, setMyTags] = useState<TagRef[]>([]);
  // What is typed; sent to the filters 300 ms after the last keystroke.
  const [text, setText] = useState(filters.q);
  const searchBox = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);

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

  // Only the newest request counts: starting one cancels the one before, and an answer that
  // arrives after a newer request started is ignored.
  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError("");
    setMoreError("");
    try {
      const page = await noteService.listNotes(workspaceId, filters, null, controller.signal);
      if (controller.signal.aborted) return;
      setNotes(page.notes);
      setCursor(page.nextCursor);
      setTotal(page.total);
    } catch (e) {
      if (!controller.signal.aborted) setError(failed(e));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [workspaceId, filters, failed]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => () => request.current?.abort(), []);

  // The search box follows the filters when they change elsewhere ("Clear all", a chip).
  useEffect(() => {
    setText((current) => (searchText(current) === searchText(filters.q) ? current : filters.q));
  }, [filters.q]);

  // Debounced search: the filters get the text 300 ms after the last keystroke.
  useEffect(() => {
    if (searchText(text) === searchText(filters.q)) return;
    const timer = window.setTimeout(() => onFilters({ ...filters, q: text }), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [text, filters, onFilters]);

  // "/" puts the cursor in the search box (not while typing somewhere else).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
      event.preventDefault();
      searchBox.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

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
    const controller = request.current;
    if (!cursor || !controller) return;
    setLoadingMore(true);
    setMoreError("");
    try {
      const page = await noteService.listNotes(workspaceId, filters, cursor, controller.signal);
      if (controller.signal.aborted) return;
      setNotes((current) => [...(current ?? []), ...page.notes]);
      setCursor(page.nextCursor);
      setTotal(page.total);
    } catch (e) {
      if (!controller.signal.aborted) setMoreError(failed(e));
    } finally {
      setLoadingMore(false);
    }
  };

  const set = (patch: Partial<NoteFilters>) => onFilters({ ...filters, ...patch });
  const clearSearch = () => {
    setText("");
    if (filters.q) set({ q: "" });
  };
  const clearAll = () => {
    setText("");
    onFilters({ ...DEFAULT_NOTE_FILTERS, sort: filters.sort });
  };

  const q = searchText(filters.q);
  const typed = text.replace(/\s+/g, " ").trim();
  const tooShort = typed.length > 0 && Array.from(typed).length < NOTE_SEARCH_MIN;
  const shownSort: NoteSort = filters.sort === "relevance" && !q ? "updatedAt" : filters.sort;
  const selectedTags = filters.tagIds.flatMap((id) => myTags.filter((t) => t.id === id));
  const teamName = (id: number) => teams.find((t) => t.id === id)?.name ?? hub.access?.teams.find((t) => t.id === id)?.name ?? "…";
  const memberName = (id: number) => members.find((m) => m.id === id)?.name ?? "…";

  const chips: Chip[] = [
    ...(q ? [{ key: "q", label: tr("Search: “{p0}”", { p0: q }), remove: clearSearch }] : []),
    ...(filters.visibility
      ? [{ key: "visibility", label: tr(filters.visibility === "private" ? "Private notes" : "Team notes"), remove: () => set({ visibility: "" }) }]
      : []),
    ...(filters.teamId ? [{ key: "team", label: tr("Team: {p0}", { p0: teamName(filters.teamId) }), remove: () => set({ teamId: null }) }] : []),
    ...(filters.noteType ? [{ key: "type", label: tr(NOTE_TYPE_LABELS[filters.noteType]), remove: () => set({ noteType: "" }) }] : []),
    ...(filters.authorId
      ? [
          {
            key: "author",
            label: tr("Author: {p0}", { p0: filters.authorId === "me" ? tr("Me") : memberName(filters.authorId) }),
            remove: () => set({ authorId: null }),
          },
        ]
      : []),
    ...selectedTags.map((tag) => ({
      key: `tag-${tag.id}`,
      label: tr("Tag: {p0}", { p0: tag.name }),
      remove: () => set({ tagIds: filters.tagIds.filter((id) => id !== tag.id) }),
    })),
    ...(filters.tagIds.length > 1 && filters.tagMatch === "all"
      ? [{ key: "match", label: tr("Notes with all of these tags"), remove: () => set({ tagMatch: "any" }) }]
      : []),
    ...(filters.archived !== "false"
      ? [{ key: "archived", label: tr(filters.archived === "true" ? "Archived" : "Active and archived"), remove: () => set({ archived: "false" }) }]
      : []),
    ...(filters.pinned ? [{ key: "pinned", label: tr(filters.pinned === "true" ? "Pinned only" : "Not pinned"), remove: () => set({ pinned: "" }) }] : []),
    ...(filters.taskStatus
      ? [{ key: "taskStatus", label: tr(TASK_STATUS_LABELS[filters.taskStatus]), remove: () => set({ taskStatus: "" }) }]
      : []),
    ...(filters.createdFrom
      ? [{ key: "from", label: tr("Created from {p0}", { p0: formatDay(filters.createdFrom) }), remove: () => set({ createdFrom: "" }) }]
      : []),
    ...(filters.createdTo
      ? [{ key: "to", label: tr("Created until {p0}", { p0: formatDay(filters.createdTo) }), remove: () => set({ createdTo: "" }) }]
      : []),
  ];
  const active = chips.length;

  const chipList = (
    <ul className="note-filter-chips" aria-label={tr("Active filters")}>
      {chips.map((chip) => (
        <li key={chip.key}>
          <button type="button" className="note-filter-chip" onClick={chip.remove} aria-label={tr("Remove filter: {p0}", { p0: chip.label })}>
            <span dir="auto">{chip.label}</span>
            <Icon name="close" size={11} />
          </button>
        </li>
      ))}
    </ul>
  );

  const countText = q
    ? total === 1
      ? tr("1 result for “{p0}”", { p0: q })
      : tr("{p0} results for “{p1}”", { p0: localNumber(total), p1: q })
    : total === 1
      ? tr("1 note")
      : tr("{p0} notes", { p0: localNumber(total) });

  return (
    <section className="server-notes" aria-labelledby="server-notes-heading">
      <h2 id="server-notes-heading" className="sr-only">
        {tr("Notes")}
      </h2>

      <div className="notes-search" role="search">
        <label htmlFor={fieldIds.search} className="sr-only">
          {tr("Search notes")}
        </label>
        <Icon name="search" size={18} />
        <input
          ref={searchBox}
          id={fieldIds.search}
          type="search"
          dir="auto"
          autoComplete="off"
          enterKeyHint="search"
          placeholder={tr("Search titles, notes, bullet points, takeaways and your tags")}
          value={text}
          maxLength={NOTE_SEARCH_MAX}
          aria-describedby={fieldIds.searchHint}
          aria-keyshortcuts="/"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && text) {
              e.preventDefault();
              e.stopPropagation();
              clearSearch();
            }
            if (e.key === "Enter" && searchText(text) !== q) onFilters({ ...filters, q: text });
          }}
        />
        {loading && notes && <Spinner />}
        {text && (
          <button
            type="button"
            className="icon-button notes-search-clear"
            aria-label={tr("Clear search")}
            onClick={() => {
              clearSearch();
              searchBox.current?.focus();
            }}
          >
            <Icon name="close" size={14} />
          </button>
        )}
        <kbd aria-hidden="true">/</kbd>
      </div>
      <p id={fieldIds.searchHint} className="notes-search-hint subtle" aria-live="polite">
        {tooShort ? tr("Type at least {p0} characters to search.", { p0: localNumber(NOTE_SEARCH_MIN) }) : ""}
      </p>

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
          <select id={fieldIds.type} value={filters.noteType} onChange={(e) => set({ noteType: e.target.value as NoteFilters["noteType"] })}>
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
          <select id={fieldIds.archived} value={filters.archived} onChange={(e) => set({ archived: e.target.value as NoteFilters["archived"] })}>
            <option value="false">{tr("Active notes")}</option>
            <option value="true">{tr("Archived")}</option>
            <option value="all">{tr("All notes")}</option>
          </select>
          <label htmlFor={fieldIds.pinned} className="sr-only">
            {tr("Pinned notes")}
          </label>
          <select id={fieldIds.pinned} value={filters.pinned} onChange={(e) => set({ pinned: e.target.value as NoteFilters["pinned"] })}>
            <option value="">{tr("Pinned or not")}</option>
            <option value="true">{tr("Pinned only")}</option>
            <option value="false">{tr("Not pinned")}</option>
          </select>
          <label htmlFor={fieldIds.taskStatus} className="sr-only">
            {tr("Filter by task status")}
          </label>
          <select
            id={fieldIds.taskStatus}
            value={filters.taskStatus}
            onChange={(e) => set({ taskStatus: e.target.value as NoteFilters["taskStatus"] })}
          >
            <option value="">{tr("Any task status")}</option>
            <option value="open">{tr(TASK_STATUS_LABELS.open)}</option>
            <option value="completed">{tr(TASK_STATUS_LABELS.completed)}</option>
            <option value="none">{tr(TASK_STATUS_LABELS.none)}</option>
          </select>
          <label htmlFor={fieldIds.sort} className="sr-only">
            {tr("Sort notes")}
          </label>
          <select id={fieldIds.sort} value={shownSort} onChange={(e) => set({ sort: e.target.value as NoteSort })}>
            {(Object.keys(SORT_LABELS) as NoteSort[])
              .filter((sort) => sort !== "relevance" || q)
              .map((sort) => (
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
            <select id={fieldIds.match} value={filters.tagMatch} onChange={(e) => set({ tagMatch: e.target.value as NoteFilters["tagMatch"] })}>
              <option value="any">{tr("Notes with any of these tags")}</option>
              <option value="all">{tr("Notes with all of these tags")}</option>
            </select>
          </div>
        )}
        <div className="notes-dates">
          <label htmlFor={fieldIds.from}>{tr("Created from")}</label>
          <input
            id={fieldIds.from}
            type="date"
            value={filters.createdFrom}
            max={filters.createdTo || undefined}
            onChange={(e) => set({ createdFrom: e.target.value })}
          />
          <label htmlFor={fieldIds.to}>{tr("to")}</label>
          <input
            id={fieldIds.to}
            type="date"
            value={filters.createdTo}
            min={filters.createdFrom || undefined}
            onChange={(e) => set({ createdTo: e.target.value })}
          />
        </div>
      </div>

      <div className="notes-results" aria-busy={loading}>
        <p className="results-label" role="status" aria-live="polite">
          {notes && !loading ? countText : notes ? tr("Searching…") : ""}
          {notes && !loading && <span>{tr(shownSort === "relevance" ? "· Best matches first" : "· Pinned notes first")}</span>}
        </p>
        {active > 0 && (
          <div className="notes-active-filters">
            {chipList}
            <button type="button" className="text-button" onClick={clearAll}>
              {tr("Clear all")}
            </button>
          </div>
        )}
      </div>

      {error && notes && (
        <div className="hub-load-error" role="alert">
          <p className="hub-error">{tr(error)}</p>
          <button type="button" className="button" onClick={() => void load()}>
            {tr("Try again")}
          </button>
        </div>
      )}
      {!notes && <LoadState error={error} onRetry={load} />}
      {notes && !notes.length && !loading && !error && (
        <div className="empty">
          <span className="empty-icon">
            <Icon name={q ? "search" : "note"} size={28} />
          </span>
          <h3>{q ? tr("No notes match your search") : active ? tr("No notes match these filters") : tr("No notes yet")}</h3>
          {active ? (
            <>
              <p>{tr("Try other words or remove a filter:")}</p>
              {chipList}
              <button type="button" className="button" onClick={clearAll}>
                {tr("Clear filters")}
              </button>
            </>
          ) : (
            <>
              <p>{tr("Your first note is one click away.")}</p>
              <button type="button" className="button primary" onClick={onNew}>
                <Icon name="plus" size={17} />
                {tr("New note")}
              </button>
            </>
          )}
        </div>
      )}
      {notes && notes.length > 0 && (
        <ul className={`notes-grid server-notes-grid ${loading ? "is-loading" : ""}`}>
          {notes.map((note) => (
            <NoteCard key={note.id} note={note} onOpen={() => onOpen(note.id)} />
          ))}
        </ul>
      )}
      {cursor && notes && !loading && (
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
