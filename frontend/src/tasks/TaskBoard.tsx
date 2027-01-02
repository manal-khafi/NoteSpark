import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { Icon } from "../App";
import { getLocale, localNumber, t as tr, useI18n } from "../i18n";
import * as taskService from "../services/taskService";
import { TASK_COLUMNS, TASK_COLUMN_LABELS } from "../types/taskTypes";
import type { TaskColumn, TaskCounts, TaskFilters, TaskItem } from "../types/taskTypes";
import { Spinner } from "../WorkspacePeople";
import { placeTask } from "./boardOrder";
import { DueBadge, PersonBadge, PriorityBadge, RepeatBadge, SubtaskBadge, seriesMessage } from "./taskUi";
import "../board.css";

// The Tasks page as a board: To do, Doing and Done. Every move works with the "Move to…" button of
// a card (touch and keyboard); a mouse can also drag. On a narrow screen one column shows at a
// time, with tabs. The order is automatic (boardOrder.ts).

type Column = { tasks: TaskItem[]; cursor: string | null; total: number };
type Columns = Record<TaskColumn, Column>;

const NARROW = "(max-width: 760px)";
function useNarrow() {
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches);
  useEffect(() => {
    const list = window.matchMedia(NARROW);
    const change = () => setNarrow(list.matches);
    list.addEventListener("change", change);
    return () => list.removeEventListener("change", change);
  }, []);
  return narrow;
}

export default function TaskBoard({
  workspaceId,
  filters,
  reloadKey,
  onOpen,
  onCounts,
  onNotify,
}: {
  workspaceId: number;
  filters: TaskFilters;
  // Changes when a task was created, edited or deleted elsewhere on the page.
  reloadKey: number;
  onOpen: (taskId: number) => void;
  onCounts: (counts: TaskCounts) => void;
  onNotify: (text: string) => void;
}) {
  useI18n();
  const id = useId();
  const narrow = useNarrow();
  const [columns, setColumns] = useState<Columns | null>(null);
  const [error, setError] = useState("");
  const [shown, setShown] = useState<TaskColumn>("todo");
  const [moreBusy, setMoreBusy] = useState<TaskColumn | null>(null);
  const [moreError, setMoreError] = useState<{ column: TaskColumn; text: string } | null>(null);
  // Cards being saved: they can't be moved again until the server has answered.
  const [saving, setSaving] = useState<ReadonlySet<number>>(new Set());
  const [menu, setMenu] = useState<number | null>(null);
  const board = useRef<HTMLDivElement>(null);
  // The card (or the tab) to focus once a move is on the screen.
  const focusNext = useRef<string | null>(null);

  const latest = useRef(columns);
  latest.current = columns;
  const request = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setError("");
    try {
      const pages = await Promise.all(
        TASK_COLUMNS.map((column) =>
          // After a change, as many as were already shown (at most what one request gives).
          taskService.listColumn(workspaceId, filters, column, null, latest.current?.[column].tasks.length, controller.signal),
        ),
      );
      if (controller.signal.aborted) return;
      const [todo, doing, done] = pages.map((page) => ({ tasks: page.tasks, cursor: page.nextCursor, total: page.total ?? page.tasks.length }));
      setColumns({ todo, doing, done });
      setMoreError(null);
      onCounts(pages[0].counts);
    } catch (e) {
      if (!controller.signal.aborted) setError(taskService.taskErrorMessage(e));
    }
  }, [workspaceId, filters, onCounts]);
  useEffect(() => {
    void load();
  }, [load, reloadKey]);
  useEffect(() => () => request.current?.abort(), []);

  useEffect(() => {
    if (!focusNext.current) return;
    const element = board.current?.querySelector<HTMLElement>(focusNext.current);
    focusNext.current = null;
    element?.focus();
    element?.scrollIntoView({ block: "nearest" });
  }, [columns]);

  const loadMore = async (column: TaskColumn) => {
    const cursor = columns?.[column].cursor;
    const controller = request.current;
    if (!cursor || !controller) return;
    setMoreBusy(column);
    setMoreError(null);
    try {
      const page = await taskService.listColumn(workspaceId, filters, column, cursor, undefined, controller.signal);
      if (controller.signal.aborted) return;
      setColumns((current) => {
        if (!current) return current;
        // A card that was just moved here can also be on the next page.
        const known = new Set(TASK_COLUMNS.flatMap((c) => current[c].tasks.map((t) => t.id)));
        const tasks = [...current[column].tasks, ...page.tasks.filter((t) => !known.has(t.id))];
        return { ...current, [column]: { ...current[column], tasks, cursor: page.nextCursor } };
      });
    } catch (e) {
      if (!controller.signal.aborted) setMoreError({ column, text: taskService.taskErrorMessage(e) });
    } finally {
      setMoreBusy(null);
    }
  };

  const put = (task: TaskItem, from: TaskColumn, to: TaskColumn) =>
    setColumns((current) => {
      if (!current) return current;
      const left = { ...current, [from]: { ...current[from], tasks: current[from].tasks.filter((t) => t.id !== task.id), total: current[from].total - 1 } };
      return { ...left, [to]: { ...left[to], tasks: placeTask(to, left[to].tasks, task), total: left[to].total + 1 } };
    });

  // Shown at once; put back, with a message, if the server refuses.
  const move = async (task: TaskItem, to: TaskColumn) => {
    const from = task.column;
    if (from === to || saving.has(task.id)) return;
    setMenu(null);
    setSaving((ids) => new Set(ids).add(task.id));
    // On a narrow screen the card leaves the column that is shown: the focus goes to its tab.
    focusNext.current = narrow ? `[data-tab="${shown}"]` : `[data-task="${task.id}"] .board-card-open`;
    const now = new Date().toISOString();
    put({ ...task, column: to, status: to === "done" ? "completed" : "open", completedAt: to === "done" ? now : null }, from, to);
    try {
      const saved = await taskService.updateTask(workspaceId, task.id, { column: to });
      setColumns((current) => current && { ...current, [to]: { ...current[to], tasks: placeTask(to, current[to].tasks, saved) } });
      const moved = tr("“{title}” moved to {column}", { title: task.title, column: tr(TASK_COLUMN_LABELS[to]) });
      onNotify([moved, seriesMessage(saved.series)].filter(Boolean).join(" · "));
      if (from === "done" || to === "done") void load();
    } catch (e) {
      focusNext.current = `[data-task="${task.id}"] .board-card-open`;
      put(task, to, from);
      onNotify(tr(taskService.taskErrorMessage(e)));
      // Deleted, or changed by someone else: show what is really there.
      void load();
    } finally {
      setSaving((ids) => {
        const next = new Set(ids);
        next.delete(task.id);
        return next;
      });
    }
  };

  // Dragging with a mouse or a pen, as on the calendar: the column under the pointer is marked.
  const drag = useRef<{ task: TaskItem; x: number; y: number; active: boolean; pointerId: number } | null>(null);
  const justDragged = useRef(false);
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<TaskColumn | null>(null);
  const onCardPointerDown = (e: ReactPointerEvent, task: TaskItem) => {
    if (narrow || !task.permissions.changeStatus || saving.has(task.id) || e.pointerType === "touch" || e.button !== 0) return;
    if ((e.target as HTMLElement).closest(".board-move")) return;
    drag.current = { task, x: e.clientX, y: e.clientY, active: false, pointerId: e.pointerId };
  };
  useEffect(() => {
    const columnAt = (x: number, y: number) =>
      ((document.elementFromPoint(x, y)?.closest("[data-column]") as HTMLElement | null)?.dataset.column ?? null) as TaskColumn | null;
    const stop = () => {
      drag.current = null;
      setDragging(null);
      setOver(null);
    };
    const moving = (e: PointerEvent) => {
      const current = drag.current;
      if (!current || e.pointerId !== current.pointerId) return;
      if (!current.active) {
        if (Math.hypot(e.clientX - current.x, e.clientY - current.y) < 6) return;
        current.active = true;
        setMenu(null);
        setDragging(current.task.id);
      }
      e.preventDefault();
      setOver(columnAt(e.clientX, e.clientY));
    };
    const up = (e: PointerEvent) => {
      const current = drag.current;
      if (!current || e.pointerId !== current.pointerId) return;
      const target = current.active ? columnAt(e.clientX, e.clientY) : null;
      if (current.active) {
        // The click that ends a drag doesn't open the task.
        justDragged.current = true;
        window.setTimeout(() => (justDragged.current = false), 0);
      }
      stop();
      if (target) void move(current.task, target);
    };
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape" && drag.current?.active) stop();
    };
    window.addEventListener("pointermove", moving);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("pointermove", moving);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", stop);
      window.removeEventListener("keydown", escape);
    };
  });

  const onTabKey = (e: KeyboardEvent, column: TaskColumn) => {
    const forward = getLocale().startsWith("ar") ? "ArrowLeft" : "ArrowRight";
    const back = forward === "ArrowLeft" ? "ArrowRight" : "ArrowLeft";
    const at = TASK_COLUMNS.indexOf(column);
    const next =
      e.key === forward ? (at + 1) % 3 : e.key === back ? (at + 2) % 3 : e.key === "Home" ? 0 : e.key === "End" ? 2 : null;
    if (next === null) return;
    e.preventDefault();
    setShown(TASK_COLUMNS[next]);
    board.current?.querySelector<HTMLElement>(`[data-tab="${TASK_COLUMNS[next]}"]`)?.focus();
  };

  const failed = error && (
    <div className="hub-load-error" role="alert">
      <p className="hub-error">{tr(error)}</p>
      <button type="button" className="button" onClick={() => void load()}>
        {tr("Try again")}
      </button>
    </div>
  );
  if (!columns) {
    return (
      failed || (
        <p className="hub-empty" role="status">
          <Spinner /> {tr("Loading...")}
        </p>
      )
    );
  }

  return (
    <div ref={board}>
      {failed}
      {narrow && (
        <div className="board-tabs" role="tablist" aria-label={tr("Board columns")}>
          {TASK_COLUMNS.map((column) => (
            <button
              key={column}
              type="button"
              role="tab"
              id={`${id}-tab-${column}`}
              data-tab={column}
              aria-selected={shown === column}
              aria-controls={`${id}-${column}`}
              tabIndex={shown === column ? 0 : -1}
              onClick={() => setShown(column)}
              onKeyDown={(e) => onTabKey(e, column)}
            >
              {tr(TASK_COLUMN_LABELS[column])} <span>{localNumber(columns[column].total)}</span>
            </button>
          ))}
        </div>
      )}
      <div className="board">
        {TASK_COLUMNS.filter((column) => !narrow || column === shown).map((column) => {
          const { tasks, cursor, total } = columns[column];
          return (
            <section
              key={column}
              id={`${id}-${column}`}
              data-column={column}
              className={`board-column ${over === column && dragging !== null ? "drop" : ""}`}
              {...(narrow
                ? { role: "tabpanel", "aria-labelledby": `${id}-tab-${column}` }
                : { "aria-labelledby": `${id}-heading-${column}` })}
            >
              {!narrow && (
                <h2 id={`${id}-heading-${column}`}>
                  {tr(TASK_COLUMN_LABELS[column])} <span>{localNumber(total)}</span>
                </h2>
              )}
              {!tasks.length && <p className="board-empty">{tr("No tasks here.")}</p>}
              <ul>
                {tasks.map((task) => (
                  <li
                    key={task.id}
                    data-task={task.id}
                    className={`board-card ${dragging === task.id ? "dragging" : ""} ${task.permissions.changeStatus ? "movable" : ""}`}
                    aria-busy={saving.has(task.id)}
                    onPointerDown={(e) => onCardPointerDown(e, task)}
                  >
                    <button
                      type="button"
                      className="board-card-open"
                      onClick={() => {
                        if (!justDragged.current) onOpen(task.id);
                      }}
                    >
                      <strong dir="auto">{task.title}</strong>
                      {(task.sourceNote || task.noteHidden) && (
                        <span className="board-card-note" dir="auto">
                          <Icon name={task.noteHidden ? "lock" : "note"} size={12} />
                          {task.sourceNote ? task.sourceNote.title || tr("Untitled note") : tr("Private note")}
                        </span>
                      )}
                    </button>
                    <div className="board-card-meta">
                      <PriorityBadge priority={task.priority} />
                      <DueBadge task={task} />
                      <RepeatBadge repeat={task.repeat} />
                      <SubtaskBadge subtasks={task.subtasks} />
                      <PersonBadge person={task.assignee} />
                    </div>
                    {task.permissions.changeStatus && (
                      <MoveMenu
                        task={task}
                        open={menu === task.id}
                        busy={saving.has(task.id)}
                        onOpen={(open) => setMenu(open ? task.id : null)}
                        onMove={(to) => void move(task, to)}
                      />
                    )}
                  </li>
                ))}
              </ul>
              {cursor && (
                <button type="button" className="button" disabled={moreBusy !== null} onClick={() => void loadMore(column)}>
                  {moreBusy === column && <Spinner />}
                  {tr("Load more")}
                </button>
              )}
              {moreError?.column === column && (
                <p className="hub-error" role="alert">
                  {tr(moreError.text)}
                </p>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

// "Move to…": a menu with the two other columns. Arrows, Home and End move, Enter chooses,
// Escape closes and gives the focus back to the button.
function MoveMenu({
  task,
  open,
  busy,
  onOpen,
  onMove,
}: {
  task: TaskItem;
  open: boolean;
  busy: boolean;
  onOpen: (open: boolean) => void;
  onMove: (to: TaskColumn) => void;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const items = () => [...(box.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
  useEffect(() => {
    if (open) items()[0]?.focus();
  }, [open]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (!open) return;
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") {
      e.stopPropagation();
      onOpen(false);
      button.current?.focus();
    } else if (e.key === "ArrowDown") list[(at + 1) % list.length].focus();
    else if (e.key === "ArrowUp") list[(at + list.length - 1) % list.length].focus();
    else if (e.key === "Home") list[0].focus();
    else if (e.key === "End") list[list.length - 1].focus();
    else return;
    e.preventDefault();
  };
  return (
    <div
      className="board-move"
      ref={box}
      onKeyDown={onKeyDown}
      onBlur={(e) => {
        if (open && !box.current?.contains(e.relatedTarget)) onOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        className="text-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={tr("Move “{title}” to another column", { title: task.title })}
        disabled={busy}
        // Safari doesn't focus a pressed button: without this the open menu would close and reopen.
        onPointerDown={(e) => open && e.preventDefault()}
        onClick={() => onOpen(!open)}
      >
        {busy && <Spinner />}
        {tr("Move to...")}
      </button>
      {open && (
        <div id={id} className="board-menu" role="menu" aria-label={tr("Move to...")}>
          {TASK_COLUMNS.filter((column) => column !== task.column).map((column) => (
            <button key={column} type="button" role="menuitem" tabIndex={-1} onClick={() => onMove(column)}>
              {tr(TASK_COLUMN_LABELS[column])}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
