import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Icon } from "../App";
import { localDate, localNumber, t as tr, useI18n } from "../i18n";
import { useWorkspace } from "../WorkspaceHub";
import { Spinner } from "../WorkspacePeople";
import * as noteService from "../services/noteService";
import * as taskService from "../services/taskService";
import { DEFAULT_NOTE_FILTERS } from "../types/noteTypes";
import { DEFAULT_TASK_FILTERS, TASK_PRIORITIES, TASK_PRIORITY_LABELS, TASK_SEARCH_MAX, TASK_SEARCH_MIN } from "../types/taskTypes";
import type { TaskCounts, TaskDetail, TaskFilters, TaskItem, TaskSort } from "../types/taskTypes";
import { withSeries } from "./series";
import TaskBoard from "./TaskBoard";
import { DoingBadge, DueBadge, PersonBadge, PriorityBadge, RepeatBadge, SubtaskBadge, TaskCreateDialog, TaskPanel, useAssignees, seriesMessage } from "./taskUi";

// The Tasks page for real accounts: one list of the tasks I can see, with filters as removable
// chips, header counts, a side panel and a create dialog. The demo keeps its tasks in App.tsx.
// See backend/TASKS.md.

const SEARCH_DELAY_MS = 300;
const SORT_LABELS: Record<TaskSort, string> = {
  dueDate: "Due date",
  priority: "Priority",
  createdAt: "Newest first",
  title: "Title (A to Z)",
  completedAt: "Recently completed",
};

// List or board, remembered on this device (storage can be blocked: then only until a reload).
type View = "list" | "board";
const VIEW_KEY = "notespark-task-view";
function readView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === "board" ? "board" : "list";
  } catch {
    return "list";
  }
}

type Chip = { key: string; label: string; remove: () => void };

export default function ServerTasks({
  openTaskId,
  openCommentId,
  onOpened,
  onOpenNote,
  onNotify,
}: {
  // A task to open (from a notification); onOpened is called once it is taken.
  openTaskId: number | null;
  // With openTaskId: the comment to show (from a mention).
  openCommentId: number | null;
  onOpened: () => void;
  onOpenNote: (noteId: number) => void;
  onNotify: (text: string) => void;
}) {
  useI18n();
  const hub = useWorkspace();
  const workspaceId = hub.space.serverId!;
  const personal = hub.space.personal;
  const ids = { search: useId(), status: useId(), assignee: useId(), creator: useId(), priority: useId(), note: useId(), due: useId(), from: useId(), to: useId(), sort: useId() };
  const [filters, setFilters] = useState<TaskFilters>(DEFAULT_TASK_FILTERS);
  const [view, setView] = useState<View>(readView);
  const board = view === "board";
  const [boardKey, setBoardKey] = useState(0);
  const showView = (next: View) => {
    setView(next);
    if (next === "list") setTasks(null);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Not remembered.
    }
  };
  const [text, setText] = useState("");
  const [tasks, setTasks] = useState<TaskItem[] | null>(null);
  const [counts, setCounts] = useState<TaskCounts | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState("");
  const [creating, setCreating] = useState(false);
  const [panelTask, setPanelTask] = useState<number | null>(null);
  const [panelComment, setPanelComment] = useState<{ task: number; id: number } | null>(null);
  const [notes, setNotes] = useState<{ id: number; title: string }[]>([]);
  const { all: people } = useAssignees(workspaceId);
  const request = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    request.current?.abort();
    // The board loads its own columns.
    if (board) return setBoardKey((key) => key + 1);
    const controller = new AbortController();
    request.current = controller;
    setError("");
    try {
      const page = await taskService.listTasks(workspaceId, filters, null, controller.signal);
      if (controller.signal.aborted) return;
      setTasks(page.tasks);
      setCounts(page.counts);
      setCursor(page.nextCursor);
    } catch (e) {
      if (!controller.signal.aborted) setError(taskService.taskErrorMessage(e));
    }
  }, [workspaceId, filters, board]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => () => request.current?.abort(), []);

  useEffect(() => {
    if (openTaskId === null) return;
    setPanelTask(openTaskId);
    setPanelComment(openCommentId ? { task: openTaskId, id: openCommentId } : null);
    onOpened();
  }, [openTaskId, openCommentId, onOpened]);

  useEffect(() => {
    noteService
      .listNotes(workspaceId, DEFAULT_NOTE_FILTERS)
      .then((page) => setNotes(page.notes.map((n) => ({ id: n.id, title: n.title }))))
      .catch(() => setNotes([]));
  }, [workspaceId]);

  // Debounced title search.
  useEffect(() => {
    const typed = taskService.searchText(text);
    const next = Array.from(typed).length >= TASK_SEARCH_MIN ? typed : "";
    if (next === filters.q) return;
    const timer = window.setTimeout(() => setFilters((f) => ({ ...f, q: next })), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [text, filters.q]);

  const loadMore = async () => {
    const controller = request.current;
    if (!cursor || !controller) return;
    setLoadingMore(true);
    setMoreError("");
    try {
      const page = await taskService.listTasks(workspaceId, filters, cursor, controller.signal);
      if (controller.signal.aborted) return;
      setTasks((current) => [...(current ?? []), ...page.tasks]);
      setCursor(page.nextCursor);
    } catch (e) {
      if (!controller.signal.aborted) setMoreError(taskService.taskErrorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  };

  // The counts follow a status change at once (the list keeps the row until it reloads).
  const shiftCounts = (task: TaskItem, done: boolean) =>
    setCounts((c) =>
      c && {
        open: c.open + (done ? -1 : 1),
        completed: c.completed + (done ? 1 : -1),
        overdue: c.overdue + (task.isOverdue ? (done ? -1 : 1) : 0),
        dueToday: c.dueToday + (task.isDueToday ? (done ? -1 : 1) : 0),
      },
    );

  // Optimistic: the box is checked at once and unchecked again if the server refuses.
  const toggle = async (task: TaskItem) => {
    const done = task.status !== "completed";
    const flip = (status: TaskItem["status"]) => setTasks((ts) => ts?.map((t) => (t.id === task.id ? { ...t, status } : t)) ?? ts);
    flip(done ? "completed" : "open");
    shiftCounts(task, done);
    try {
      const updated = await taskService.setTaskDone(workspaceId, task.id, done);
      replace(updated);
      if (updated.series) {
        onNotify(seriesMessage(updated.series));
        refreshCounts();
      }
    } catch (e) {
      flip(task.status);
      shiftCounts(task, !done);
      onNotify(tr(taskService.taskErrorMessage(e)));
    }
  };

  // The next task of a repeating one is shown if the filters that depend on it let it through.
  const shown = (task: TaskItem) =>
    filters.status !== "completed" &&
    !filters.overdue &&
    (!filters.dueToday || task.isDueToday) &&
    (!filters.dueFrom || (task.dueDate ?? "") >= filters.dueFrom) &&
    (!filters.dueTo || (task.dueDate ?? "") <= filters.dueTo);
  const replace = (updated: TaskDetail) =>
    setTasks((ts) => {
      if (!ts) return ts;
      const { series, ...task } = updated;
      const list = ts.map((t) => (t.id === task.id ? { ...t, ...task } : t));
      return series?.event === "created" && !shown(series.task) ? list : withSeries(list, task.id, series);
    });
  const refreshCounts = () =>
    void taskService
      .listTasks(workspaceId, filters)
      .then((page) => setCounts(page.counts))
      .catch(() => undefined);

  const set = (patch: Partial<TaskFilters>) => setFilters((f) => ({ ...f, ...patch }));
  const personName = (id: number) => people.find((p) => p.id === id)?.name ?? "…";
  const noteName = (id: number) => notes.find((n) => n.id === id)?.title || tr("Untitled note");
  const day = (value: string) => localDate(value, { day: "numeric", month: "short", year: "numeric" });

  const chips: Chip[] = [
    ...(filters.q ? [{ key: "q", label: tr("Search: “{p0}”", { p0: filters.q }), remove: () => { setText(""); set({ q: "" }); } }] : []),
    // The board has its own columns instead of the status filter.
    ...(!board && filters.status !== "open"
      ? [{ key: "status", label: tr(filters.status === "completed" ? "Completed" : "Open and completed"), remove: () => set({ status: "open" }) }]
      : []),
    ...(filters.assignee !== ""
      ? [
          {
            key: "assignee",
            label: tr("Assignee: {p0}", {
              p0: filters.assignee === "me" ? tr("Me") : filters.assignee === "unassigned" ? tr("Unassigned") : personName(filters.assignee),
            }),
            remove: () => set({ assignee: "" }),
          },
        ]
      : []),
    ...(filters.creator !== ""
      ? [
          {
            key: "creator",
            label: tr("Created by: {p0}", { p0: filters.creator === "me" ? tr("Me") : personName(filters.creator) }),
            remove: () => set({ creator: "" }),
          },
        ]
      : []),
    ...(filters.priority
      ? [
          {
            key: "priority",
            label: tr(filters.priority === "none" ? "No priority" : TASK_PRIORITY_LABELS[filters.priority]),
            remove: () => set({ priority: "" }),
          },
        ]
      : []),
    ...(filters.noteId ? [{ key: "note", label: tr("Note: {p0}", { p0: noteName(filters.noteId) }), remove: () => set({ noteId: null }) }] : []),
    ...(filters.overdue ? [{ key: "overdue", label: tr("Overdue"), remove: () => set({ overdue: false }) }] : []),
    ...(filters.dueToday ? [{ key: "today", label: tr("Due today"), remove: () => set({ dueToday: false }) }] : []),
    ...(filters.dueFrom ? [{ key: "from", label: tr("Due from {p0}", { p0: day(filters.dueFrom) }), remove: () => set({ dueFrom: "" }) }] : []),
    ...(filters.dueTo ? [{ key: "to", label: tr("Due until {p0}", { p0: day(filters.dueTo) }), remove: () => set({ dueTo: "" }) }] : []),
  ];
  const myTasks = filters.assignee === "me";
  const dueValue = filters.overdue ? "overdue" : filters.dueToday ? "today" : "";

  return (
    <div className="server-tasks">
      <div className="page-heading">
        <div>
          <h1>{tr("Make things happen.")}</h1>
          <p>{tr("Small steps, meaningful progress. Keep your next moves in view.")}</p>
        </div>
        <button type="button" className="button primary" onClick={() => setCreating(true)}>
          <Icon name="plus" size={17} />
          {tr("New task")}
        </button>
      </div>

      <p className="task-counts" role="status" aria-live="polite">
        {counts && (
          <>
            <span>
              <strong>{localNumber(counts.open)}</strong> {tr("open")}
            </span>
            <span className={counts.overdue ? "overdue" : ""}>
              <Icon name="clock" size={13} />
              <strong>{localNumber(counts.overdue)}</strong> {tr("overdue")}
            </span>
            <span>
              <Icon name="calendar" size={13} />
              <strong>{localNumber(counts.dueToday)}</strong> {tr("due today")}
            </span>
          </>
        )}
      </p>

      <div className="task-search-row">
        <div className="notes-search">
          <label htmlFor={ids.search} className="sr-only">
            {tr("Search tasks")}
          </label>
          <Icon name="search" size={18} />
          <input
            id={ids.search}
            type="search"
            dir="auto"
            maxLength={TASK_SEARCH_MAX}
            placeholder={tr("Search task titles")}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <button
          type="button"
          className={`button ${myTasks ? "primary" : ""}`}
          aria-pressed={myTasks}
          onClick={() => set({ assignee: myTasks ? "" : "me" })}
        >
          <Icon name="check" size={15} />
          {tr("My tasks")}
        </button>
        <div className="task-view-switch" role="group" aria-label={tr("View")}>
          {(["list", "board"] as const).map((option) => (
            <button key={option} type="button" className="button" aria-pressed={view === option} onClick={() => showView(option)}>
              {tr(option === "list" ? "List" : "Board")}
            </button>
          ))}
        </div>
      </div>

      <div className="page-toolbar task-toolbar">
        <div className="filter-group">
          {!board && (
            <>
              <label htmlFor={ids.status} className="sr-only">
                {tr("Task status")}
              </label>
              <select id={ids.status} value={filters.status} onChange={(e) => set({ status: e.target.value as TaskFilters["status"] })}>
                <option value="open">{tr("Open")}</option>
                <option value="completed">{tr("Completed")}</option>
                <option value="all">{tr("Open and completed")}</option>
              </select>
            </>
          )}
          {!personal && (
            <>
              <label htmlFor={ids.assignee} className="sr-only">
                {tr("Assignee")}
              </label>
              <select
                id={ids.assignee}
                value={filters.assignee}
                onChange={(e) => {
                  const v = e.target.value;
                  set({ assignee: v === "" || v === "me" || v === "unassigned" ? v : Number(v) });
                }}
              >
                <option value="">{tr("Anyone")}</option>
                <option value="me">{tr("Assigned to me")}</option>
                <option value="unassigned">{tr("Unassigned")}</option>
                {people
                  .filter((p) => p.id !== hub.userId)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.deactivated ? tr("{p0} (deactivated)", { p0: p.name }) : p.name}
                    </option>
                  ))}
              </select>
              <label htmlFor={ids.creator} className="sr-only">
                {tr("Created by")}
              </label>
              <select
                id={ids.creator}
                value={filters.creator}
                onChange={(e) => {
                  const v = e.target.value;
                  set({ creator: v === "" || v === "me" ? v : Number(v) });
                }}
              >
                <option value="">{tr("Created by anyone")}</option>
                <option value="me">{tr("Created by me")}</option>
                {people
                  .filter((p) => p.id !== hub.userId)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </>
          )}
          <label htmlFor={ids.due} className="sr-only">
            {tr("Due date")}
          </label>
          <select
            id={ids.due}
            value={dueValue}
            onChange={(e) => set({ overdue: e.target.value === "overdue", dueToday: e.target.value === "today" })}
          >
            <option value="">{tr("Any due date")}</option>
            <option value="overdue">{tr("Overdue")}</option>
            <option value="today">{tr("Due today")}</option>
          </select>
          <label htmlFor={ids.priority} className="sr-only">
            {tr("Priority")}
          </label>
          <select id={ids.priority} value={filters.priority} onChange={(e) => set({ priority: e.target.value as TaskFilters["priority"] })}>
            <option value="">{tr("Any priority")}</option>
            {TASK_PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>
                {tr(TASK_PRIORITY_LABELS[priority])}
              </option>
            ))}
            <option value="none">{tr("No priority")}</option>
          </select>
          <label htmlFor={ids.note} className="sr-only">
            {tr("Source note")}
          </label>
          <select id={ids.note} value={filters.noteId ?? ""} onChange={(e) => set({ noteId: e.target.value ? Number(e.target.value) : null })}>
            <option value="">{tr("Any note")}</option>
            {filters.noteId && !notes.some((n) => n.id === filters.noteId) && <option value={filters.noteId}>{noteName(filters.noteId)}</option>}
            {notes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.title || tr("Untitled note")}
              </option>
            ))}
          </select>
          <span className="notes-dates">
            <label htmlFor={ids.from}>{tr("Due from")}</label>
            <input id={ids.from} type="date" value={filters.dueFrom} max={filters.dueTo || undefined} onChange={(e) => set({ dueFrom: e.target.value })} />
            <label htmlFor={ids.to}>{tr("to")}</label>
            <input id={ids.to} type="date" value={filters.dueTo} min={filters.dueFrom || undefined} onChange={(e) => set({ dueTo: e.target.value })} />
          </span>
          {!board && (
            <>
              <label htmlFor={ids.sort} className="sr-only">
                {tr("Sort tasks")}
              </label>
              <select id={ids.sort} value={filters.sort} onChange={(e) => set({ sort: e.target.value as TaskSort })}>
                {(Object.keys(SORT_LABELS) as TaskSort[]).map((sort) => (
                  <option key={sort} value={sort}>
                    {tr(SORT_LABELS[sort])}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>
      </div>

      {chips.length > 0 && (
        <div className="notes-active-filters">
          <ul className="note-filter-chips" aria-label={tr("Active filters")}>
            {chips.map((chip) => (
              <li key={chip.key}>
                <button type="button" className="note-filter-chip" onClick={chip.remove} aria-label={tr("Remove filter: {p0}", { p0: chip.label })}>
                  <span dir="auto">{chip.label}</span>
                  <Icon name="close" size={12} />
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setText("");
              setFilters({ ...DEFAULT_TASK_FILTERS, sort: filters.sort });
            }}
          >
            {tr("Clear all")}
          </button>
        </div>
      )}

      {board ? (
        <TaskBoard
          workspaceId={workspaceId}
          filters={filters}
          reloadKey={boardKey}
          onOpen={setPanelTask}
          onCounts={setCounts}
          onNotify={onNotify}
        />
      ) : error ? (
        <div className="hub-load-error" role="alert">
          <p className="hub-error">{tr(error)}</p>
          <button type="button" className="button" onClick={() => void load()}>
            {tr("Try again")}
          </button>
        </div>
      ) : tasks === null ? (
        <p className="hub-empty" role="status">
          <Spinner /> {tr("Loading...")}
        </p>
      ) : tasks.length === 0 ? (
        <div className="empty">
          <span className="empty-icon">
            <Icon name="check" size={24} />
          </span>
          <h3>{tr(chips.length ? "No tasks match these filters" : "No open tasks")}</h3>
          <p>{tr(chips.length ? "Try removing a filter." : "Create a task, or turn a takeaway of a note into one.")}</p>
          {!chips.length && (
            <button type="button" className="button primary" onClick={() => setCreating(true)}>
              <Icon name="plus" size={16} />
              {tr("New task")}
            </button>
          )}
        </div>
      ) : (
        <section className="task-list" aria-label={tr("Tasks")}>
          <ul>
            {tasks.map((task) => (
              <li key={task.id} className={`task-row ${task.status === "completed" ? "completed" : ""}`}>
                <button
                  type="button"
                  className={`checkbox ${task.status === "completed" ? "checked" : ""}`}
                  role="checkbox"
                  aria-checked={task.status === "completed"}
                  aria-label={tr(task.status === "completed" ? "Reopen {title}" : "Complete {title}", { title: task.title })}
                  disabled={!task.permissions.changeStatus}
                  onClick={() => void toggle(task)}
                >
                  {task.status === "completed" && <Icon name="check" size={17} />}
                </button>
                <button type="button" className="task-main" onClick={() => setPanelTask(task.id)}>
                  <strong dir="auto">{task.title}</strong>
                  <span dir="auto">
                    {task.sourceNote ? (
                      task.sourceNote.title || tr("Untitled note")
                    ) : task.noteHidden ? (
                      <>
                        <Icon name="lock" size={11} /> {tr("Private note")}
                      </>
                    ) : (
                      tr("No note")
                    )}
                  </span>
                </button>
                <PriorityBadge priority={task.priority} />
                <DoingBadge task={task} />
                <DueBadge task={task} />
                <RepeatBadge repeat={task.repeat} />
                <SubtaskBadge subtasks={task.subtasks} />
                <PersonBadge person={task.assignee} />
              </li>
            ))}
          </ul>
          {cursor && (
            <div className="notes-more">
              <button type="button" className="button" disabled={loadingMore} onClick={() => void loadMore()}>
                {loadingMore && <Spinner />}
                {tr("Load more")}
              </button>
            </div>
          )}
          {moreError && (
            <p className="hub-error" role="alert">
              {tr(moreError)}
            </p>
          )}
        </section>
      )}

      {creating && (
        <TaskCreateDialog
          workspaceId={workspaceId}
          onClose={() => setCreating(false)}
          onCreated={(task) => {
            setCreating(false);
            onNotify(tr("Task created"));
            void load();
            setPanelTask(task.id);
          }}
        />
      )}
      {panelTask !== null && (
        <TaskPanel
          key={panelTask}
          workspaceId={workspaceId}
          taskId={panelTask}
          commentId={panelComment?.task === panelTask ? panelComment.id : null}
          onClose={() => setPanelTask(null)}
          onChanged={(task) => {
            if (board) return void load();
            replace(task);
            refreshCounts();
          }}
          onDeleted={(id) => {
            setPanelTask(null);
            setTasks((ts) => ts?.filter((t) => t.id !== id) ?? ts);
            void load();
          }}
          onOpenNote={onOpenNote}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
