import { personName } from "../personName";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { FocusEvent as ReactFocusEvent, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { Icon } from "../App";
import { getLocale, localNumber, t as tr, useI18n } from "../i18n";
import { useWorkspace } from "../WorkspaceHub";
import { Dialog, ErrorText, Spinner } from "../WorkspacePeople";
import * as calendarService from "../services/calendarService";
import * as tagService from "../services/tagService";
import * as taskService from "../services/taskService";
import { DEFAULT_CALENDAR_FILTERS } from "../types/calendarTypes";
import type { CalendarData, CalendarEvent, CalendarFilters, CalendarTaskEvent } from "../types/calendarTypes";
import { NOTE_TYPE_LABELS, NOTE_TYPES } from "../types/noteTypes";
import type { NoteType } from "../types/noteTypes";
import type { Tag } from "../types/tagTypes";
import { PriorityBadge, RepeatBadge, SubtaskBadge, TaskCreateDialog, TaskPanel, useAssignees } from "../tasks/taskUi";
import {
  addDays,
  eachDay,
  fetchRange,
  isDay,
  localToday,
  monthGrid,
  sameMonth,
  startOfMonth,
  step,
  visibleRange,
} from "./calendarDates";
import type { CalendarView, Day } from "./calendarDates";

// The Calendar page for real accounts: one workspace, month, week and day views, tasks on
// their due dates and notes on their note dates. Dragging a task (mouse or pen) or "Move to..."
// changes its due date through the existing PATCH /tasks/:taskId. The demo keeps its own
// calendar in App.tsx. See backend/CALENDAR.md.

const SEARCH_DELAY_MS = 300;
const MONTH_MAX_CHIPS = 3;
const CACHE_SIZE = 20;
const VIEWS: CalendarView[] = ["month", "week", "day"];
const VIEW_LABELS: Record<CalendarView, string> = { month: "Month", week: "Week", day: "Day" };

type Stored = { view: CalendarView; anchor: Day; filters: CalendarFilters };
const storageKey = (workspaceId: number) => `notespark.calendar.${workspaceId}`;

// The view, the day and the filters, kept for the tab's session per workspace. Storage may be
// full or blocked: then they live in memory only.
function readStored(workspaceId: number): Stored {
  const fallback: Stored = { view: "month", anchor: localToday(), filters: DEFAULT_CALENDAR_FILTERS };
  try {
    const raw = JSON.parse(sessionStorage.getItem(storageKey(workspaceId)) ?? "null") as Partial<Stored> | null;
    if (!raw || typeof raw !== "object") return fallback;
    const f = (raw.filters ?? {}) as Partial<CalendarFilters>;
    const d = DEFAULT_CALENDAR_FILTERS;
    const id = (v: unknown) => Number.isInteger(v) && (v as number) > 0;
    return {
      view: VIEWS.includes(raw.view as CalendarView) ? (raw.view as CalendarView) : fallback.view,
      anchor: isDay(raw.anchor) ? raw.anchor : fallback.anchor,
      filters: {
        showTasks: typeof f.showTasks === "boolean" ? f.showTasks : d.showTasks,
        showNotes: typeof f.showNotes === "boolean" ? f.showNotes : d.showNotes,
        noteType: (NOTE_TYPES as readonly unknown[]).includes(f.noteType) ? (f.noteType as NoteType) : d.noteType,
        tagIds: Array.isArray(f.tagIds) && f.tagIds.length <= 10 && f.tagIds.every(id) ? f.tagIds : d.tagIds,
        tagMatch: f.tagMatch === "all" ? "all" : "any",
        assignee: f.assignee === "me" || f.assignee === "unassigned" || id(f.assignee) ? (f.assignee as CalendarFilters["assignee"]) : "any",
        taskStatus: f.taskStatus === "open" || f.taskStatus === "completed" ? f.taskStatus : "all",
        q: typeof f.q === "string" && f.q.length <= 100 ? f.q : "",
      },
    };
  } catch {
    return fallback;
  }
}

function saveStored(workspaceId: number, value: Stored) {
  try {
    sessionStorage.setItem(storageKey(workspaceId), JSON.stringify(value));
  } catch {
    // Kept in memory only.
  }
}

// Calendar days are formatted in UTC so the day never shifts with the time zone.
const format = (day: Day, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(getLocale(), { ...options, timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));

function periodTitle(view: CalendarView, anchor: Day): string {
  if (view === "month") return format(anchor, { month: "long", year: "numeric" });
  if (view === "day") return format(anchor, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const { from, to } = visibleRange("week", anchor);
  const formatter = new Intl.DateTimeFormat(getLocale(), { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  // formatRange ("30 Nov – 6 Dec 2026") is in every current browser, but not in the ES2020 types.
  const ranged = formatter as Intl.DateTimeFormat & { formatRange?: (a: Date, b: Date) => string };
  const [start, end] = [new Date(`${from}T00:00:00Z`), new Date(`${to}T00:00:00Z`)];
  return ranged.formatRange ? ranged.formatRange(start, end) : `${formatter.format(start)} – ${formatter.format(end)}`;
}

function useNarrow() {
  const query = "(max-width: 760px)";
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && window.matchMedia?.(query).matches);
  useEffect(() => {
    const list = window.matchMedia?.(query);
    if (!list) return;
    const change = () => setNarrow(list.matches);
    list.addEventListener("change", change);
    return () => list.removeEventListener("change", change);
  }, []);
  return narrow;
}

type ChipProps = {
  event: CalendarEvent;
  full?: boolean;
  dragging: boolean;
  onOpen: (event: CalendarEvent) => void;
  onMove: (event: CalendarTaskEvent) => void;
  onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>, event: CalendarEvent) => void;
};

// One event: an icon and a text label for its kind (never color alone), and its state in words.
function EventChip({ event, full, dragging, onOpen, onMove, onPointerDown }: ChipProps) {
  const task = event.type === "task" ? event : null;
  const note = event.type === "note" ? event : null;
  const done = task?.status === "completed";
  const overdue = !!task && !done && task.isOverdue;
  const kind = tr(task ? "Task" : "Note");
  return (
    <div
      className={`cal-chip ${event.type} ${done ? "done" : ""} ${overdue ? "overdue" : ""} ${dragging ? "dragging" : ""}`}
      data-event={`${event.type}-${event.id}`}
    >
      <button
        type="button"
        className="cal-chip-main"
        onClick={() => onOpen(event)}
        onPointerDown={(e) => onPointerDown(e, event)}
        aria-roledescription={task?.canChangeDate ? tr("draggable task") : undefined}
      >
        <Icon name={task ? "check" : "note"} size={12} />
        <span className={full ? "cal-chip-kind" : "sr-only"}>{kind}</span>
        {overdue && (
          <span className="cal-flag">
            <Icon name="clock" size={11} />
            <span className={full ? "" : "sr-only"}>{tr("Overdue")}</span>
          </span>
        )}
        {task && !done && task.column === "doing" && (
          <span className="cal-flag" title={tr("Doing")}>
            <Icon name="bolt" size={11} />
            <span className={full ? "" : "sr-only"}>{tr("Doing")}</span>
          </span>
        )}
        {task?.priority &&
          (full ? (
            <PriorityBadge priority={task.priority} />
          ) : (
            // Little room here: only what matters most, an open task of high priority.
            task.priority === "high" &&
            !done && (
              <span className="cal-flag cal-high" title={tr("High priority")}>
                <Icon name="priorityHigh" size={12} />
                <span className="sr-only">{tr("High priority")}</span>
              </span>
            )
          ))}
        {note?.isPinned && (
          <span className="cal-flag">
            <Icon name="pin" size={11} />
            <span className={full ? "" : "sr-only"}>{tr("Pinned")}</span>
          </span>
        )}
        {done && <span className="sr-only">{tr("Completed")}</span>}
        <span className="cal-chip-title" dir="auto">
          {event.title || tr("Untitled note")}
        </span>
        {full && task && <RepeatBadge repeat={task.repeat} />}
        {full && task && <SubtaskBadge subtasks={task.subtasks} />}
        {full && task?.assignee && (
          <span className="cal-chip-meta" dir="auto">
            {task.assignee.deactivated ? tr("{p0} (deactivated)", { p0: task.assignee.name }) : personName(task.assignee.name, tr)}
          </span>
        )}
        {full && task?.noteHidden && (
          <span className="cal-chip-meta">
            <Icon name="lock" size={11} /> {tr("Private note")}
          </span>
        )}
        {full && note && (
          <span className="cal-chip-meta" dir="auto">
            {tr(NOTE_TYPE_LABELS[note.noteType])}
            {note.team ? ` · ${note.team.name}` : ""}
          </span>
        )}
      </button>
      {task?.canChangeDate && (
        <button
          type="button"
          className="icon-button cal-move"
          aria-label={tr("Move “{p0}” to another day", { p0: task.title })}
          title={tr("Move to...")}
          onClick={() => onMove(task)}
        >
          <Icon name="calendar" size={12} />
        </button>
      )}
    </div>
  );
}

export default function ServerCalendar({
  onOpenNote,
  onNewNote,
  onNotify,
}: {
  onOpenNote: (noteId: number) => void;
  onNewNote: (day: Day) => void;
  onNotify: (text: string) => void;
}) {
  useI18n();
  const hub = useWorkspace();
  const workspaceId = hub.space.serverId!;
  const personal = hub.space.personal;
  const narrow = useNarrow();
  const ids = { search: useId(), noteType: useId(), tag: useId(), match: useId(), assignee: useId(), status: useId(), moveDate: useId() };
  const initial = useMemo(() => readStored(workspaceId), [workspaceId]);
  const [view, setView] = useState<CalendarView>(initial.view);
  const [anchor, setAnchor] = useState<Day>(initial.anchor);
  const [filters, setFilters] = useState<CalendarFilters>(initial.filters);
  const [text, setText] = useState(initial.filters.q);
  const [data, setData] = useState<CalendarData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const [myTags, setMyTags] = useState<Tag[]>([]);
  const { all: people } = useAssignees(workspaceId);
  const [panelTask, setPanelTask] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ day: Day; x: number; y: number } | null>(null);
  const [creatingTask, setCreatingTask] = useState<Day | null>(null);
  const [moving, setMoving] = useState<{ event: CalendarTaskEvent; date: string } | null>(null);
  const [moveError, setMoveError] = useState("");
  const [focusDay, setFocusDay] = useState<Day>(initial.anchor);
  const [selectedDay, setSelectedDay] = useState<Day>(initial.anchor);
  const [announcement, setAnnouncement] = useState("");
  const [dragOver, setDragOver] = useState<Day | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const cache = useRef(new Map<string, CalendarData>());
  const request = useRef<AbortController | null>(null);
  const keyboardMove = useRef(false);
  const grid = useRef<HTMLDivElement>(null);
  const today = localToday();
  const range = useMemo(() => fetchRange(view, anchor), [view, anchor]);
  const visible = useMemo(() => visibleRange(view, anchor), [view, anchor]);
  const rtl = typeof document !== "undefined" && document.documentElement.dir === "rtl";

  useEffect(() => saveStored(workspaceId, { view, anchor, filters }), [workspaceId, view, anchor, filters]);

  useEffect(() => {
    tagService
      .listTags(workspaceId)
      .then((res) => setMyTags(res.tags))
      .catch(() => setMyTags([]));
  }, [workspaceId]);

  // Debounced title search.
  useEffect(() => {
    if (calendarService.searchText(text) === calendarService.searchText(filters.q)) return;
    const timer = window.setTimeout(() => setFilters((f) => ({ ...f, q: text })), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [text, filters.q]);

  // The visible range plus a week each side; ranges already loaded show at once, a new one keeps
  // the grid as it is (with a loading sign) until it arrives. Older requests are cancelled.
  useEffect(() => {
    const key = calendarService.calendarKey(range, filters);
    const cached = cache.current.get(key);
    if (cached) {
      setData(cached);
      setError("");
      setLoading(false);
      return;
    }
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError("");
    calendarService
      .getCalendar(workspaceId, range, filters, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        cache.current.set(key, result);
        if (cache.current.size > CACHE_SIZE) cache.current.delete(cache.current.keys().next().value!);
        setData(result);
        setLoading(false);
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setError(calendarService.calendarErrorMessage(e));
        setLoading(false);
      });
  }, [workspaceId, range, filters, version]);
  useEffect(() => () => request.current?.abort(), []);

  // After a create, move, complete or delete: forget what was loaded and load again.
  const refresh = useCallback(() => {
    cache.current.clear();
    setVersion((v) => v + 1);
  }, []);

  const byDay = useMemo(() => {
    const map = new Map<Day, CalendarEvent[]>();
    for (const event of data?.events ?? []) {
      const list = map.get(event.date) ?? [];
      list.push(event);
      map.set(event.date, list);
    }
    return map;
  }, [data]);
  const visibleCount = useMemo(
    () => eachDay(visible.from, visible.to).reduce((sum, day) => sum + (byDay.get(day)?.length ?? 0), 0),
    [byDay, visible],
  );
  const title = periodTitle(view, anchor);

  // The period and the results, read politely once loaded.
  useEffect(() => {
    if (loading || !data) return;
    setAnnouncement(
      `${title}. ${visibleCount === 1 ? tr("1 item") : tr("{p0} items", { p0: localNumber(visibleCount) })}`,
    );
  }, [loading, data, title, visibleCount]);

  const go = (day: Day) => {
    setAnchor(day);
    setFocusDay(day);
    setSelectedDay(day);
  };

  // Moving a task: shown on the new day at once, put back if the server refuses.
  const moveTask = async (event: CalendarTaskEvent, to: Day) => {
    if (to === event.date || !event.canChangeDate) return;
    const before = data;
    if (data) {
      const counts = { ...data.counts };
      const from = counts[event.date];
      if (from) counts[event.date] = { ...from, tasks: from.tasks - 1, total: from.total - 1 };
      const dest = counts[to] ?? { tasks: 0, notes: 0, total: 0 };
      counts[to] = { ...dest, tasks: dest.tasks + 1, total: dest.total + 1 };
      setData({ ...data, counts, events: data.events.map((e) => (e.type === "task" && e.id === event.id ? { ...e, date: to } : e)) });
    }
    try {
      await taskService.updateTask(workspaceId, event.id, { dueDate: to });
      setAnnouncement(tr("“{p0}” moved to {p1}.", { p0: event.title, p1: format(to, { day: "numeric", month: "long" }) }));
      refresh();
      return true;
    } catch (e) {
      setData(before);
      const message = tr(taskService.taskErrorMessage(e));
      onNotify(message);
      setAnnouncement(message);
      return false;
    }
  };

  // Drag with a mouse or a pen: the chip follows nothing, the day under the pointer is
  // highlighted, and letting go there moves the task. Touch screens use "Move to..." instead.
  const drag = useRef<{ event: CalendarTaskEvent; x: number; y: number; active: boolean; pointerId: number } | null>(null);
  const justDragged = useRef(false);
  const onChipPointerDown = (e: ReactPointerEvent<HTMLButtonElement>, event: CalendarEvent) => {
    if (event.type !== "task" || !event.canChangeDate || e.pointerType === "touch" || e.button !== 0) return;
    drag.current = { event, x: e.clientX, y: e.clientY, active: false, pointerId: e.pointerId };
  };
  useEffect(() => {
    const dayAt = (x: number, y: number) => (document.elementFromPoint(x, y)?.closest("[data-day]") as HTMLElement | null)?.dataset.day ?? null;
    const move = (e: PointerEvent) => {
      const current = drag.current;
      if (!current || e.pointerId !== current.pointerId) return;
      if (!current.active) {
        if (Math.hypot(e.clientX - current.x, e.clientY - current.y) < 6) return;
        current.active = true;
        setDragging(current.event.id);
      }
      e.preventDefault();
      setDragOver(dayAt(e.clientX, e.clientY));
    };
    const up = (e: PointerEvent) => {
      const current = drag.current;
      if (!current || e.pointerId !== current.pointerId) return;
      drag.current = null;
      if (!current.active) return;
      justDragged.current = true;
      window.setTimeout(() => (justDragged.current = false), 0);
      const target = dayAt(e.clientX, e.clientY);
      setDragging(null);
      setDragOver(null);
      if (target && isDay(target)) void moveTask(current.event, target);
    };
    const cancel = () => {
      drag.current = null;
      setDragging(null);
      setDragOver(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
    };
  });

  const openEvent = (event: CalendarEvent) => {
    if (justDragged.current) return;
    if (event.type === "task") setPanelTask(event.id);
    else onOpenNote(event.id);
  };

  const openMenu = (day: Day, element: HTMLElement) => {
    const box = element.getBoundingClientRect();
    setMenu({ day, x: rtl ? window.innerWidth - box.right : box.left, y: box.top + Math.min(box.height, 44) });
  };

  // Arrow keys move between days (mirrored in right-to-left), Home/End go to the week's ends,
  // Page Up/Down change month; Enter or Space opens "New task / New note" for the day.
  const onCellKeyDown = (e: ReactKeyboardEvent<HTMLElement>, day: Day) => {
    if (e.target !== e.currentTarget) return;
    const forward = rtl ? "ArrowLeft" : "ArrowRight";
    const back = rtl ? "ArrowRight" : "ArrowLeft";
    let next: Day | null = null;
    if (e.key === forward) next = addDays(day, 1);
    else if (e.key === back) next = addDays(day, -1);
    else if (e.key === "ArrowDown") next = addDays(day, view === "day" ? 1 : 7);
    else if (e.key === "ArrowUp") next = addDays(day, view === "day" ? -1 : -7);
    else if (e.key === "Home") next = visibleRange("week", day).from;
    else if (e.key === "End") next = visibleRange("week", day).to;
    else if (e.key === "PageDown") next = step("month", day, 1);
    else if (e.key === "PageUp") next = step("month", day, -1);
    else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openMenu(day, e.currentTarget);
      return;
    }
    if (!next) return;
    e.preventDefault();
    keyboardMove.current = true;
    setFocusDay(next);
    setSelectedDay(next);
    if (next < visible.from || next > visible.to) setAnchor(next);
  };
  useEffect(() => {
    if (!keyboardMove.current) return;
    keyboardMove.current = false;
    grid.current?.querySelector<HTMLElement>(`[data-day="${focusDay}"]`)?.focus();
  }, [focusDay, view, anchor]);

  const set = (patch: Partial<CalendarFilters>) => setFilters((f) => ({ ...f, ...patch }));
  const personName = (id: number) => people.find((p) => p.id === id)?.name ?? "…";
  const tagName = (id: number) => myTags.find((t) => t.id === id)?.name ?? "…";
  const chips = [
    ...(!filters.showTasks ? [{ key: "tasks", label: tr("Tasks hidden"), remove: () => set({ showTasks: true }) }] : []),
    ...(!filters.showNotes ? [{ key: "notes", label: tr("Notes hidden"), remove: () => set({ showNotes: true }) }] : []),
    ...(filters.q ? [{ key: "q", label: tr("Search: “{p0}”", { p0: calendarService.searchText(filters.q) }), remove: () => {
            setText("");
            set({ q: "" });
          } }] : []),
    ...(filters.noteType ? [{ key: "type", label: tr(NOTE_TYPE_LABELS[filters.noteType]), remove: () => set({ noteType: "" }) }] : []),
    ...filters.tagIds.map((id) => ({
      key: `tag-${id}`,
      label: tr("Tag: {p0}", { p0: tagName(id) }),
      remove: () => set({ tagIds: filters.tagIds.filter((t) => t !== id) }),
    })),
    ...(filters.tagIds.length > 1 && filters.tagMatch === "all"
      ? [{ key: "match", label: tr("Notes with all of these tags"), remove: () => set({ tagMatch: "any" }) }]
      : []),
    ...(filters.assignee !== "any"
      ? [
          {
            key: "assignee",
            label: tr("Assignee: {p0}", {
              p0: filters.assignee === "me" ? tr("Me") : filters.assignee === "unassigned" ? tr("Unassigned") : personName(filters.assignee),
            }),
            remove: () => set({ assignee: "any" }),
          },
        ]
      : []),
    ...(filters.taskStatus !== "all"
      ? [{ key: "status", label: tr(filters.taskStatus === "open" ? "Open tasks" : "Completed tasks"), remove: () => set({ taskStatus: "all" }) }]
      : []),
  ];

  const chip = (event: CalendarEvent, full = false) => (
    <EventChip
      key={`${event.type}-${event.id}`}
      event={event}
      full={full}
      dragging={dragging === event.id && event.type === "task"}
      onOpen={openEvent}
      onMove={(task) => {
        setMoveError("");
        setMoving({ event: task, date: task.date });
      }}
      onPointerDown={onChipPointerDown}
    />
  );

  const dayLabel = (day: Day) => {
    const count = byDay.get(day)?.length ?? 0;
    const date = format(day, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    const parts = [date, day === today ? tr("Today") : "", count === 0 ? tr("No items") : count === 1 ? tr("1 item") : tr("{p0} items", { p0: localNumber(count) })];
    return parts.filter(Boolean).join(", ");
  };

  const addButton = (day: Day) => (
    <button
      type="button"
      className="icon-button cal-add"
      aria-label={tr("Add a task or a note on {p0}", { p0: format(day, { day: "numeric", month: "long" }) })}
      onClick={(e) => openMenu(day, e.currentTarget)}
    >
      <Icon name="plus" size={13} />
    </button>
  );

  // One day as a list (day view, week columns, and the day below the month on small screens).
  const dayList = (day: Day, heading: boolean) => {
    const events = byDay.get(day) ?? [];
    return (
      <div className="cal-day-list">
        {heading && (
          <div className="cal-day-list-head">
            <h3>{format(day, { weekday: "long", day: "numeric", month: "long" })}</h3>
            {addButton(day)}
          </div>
        )}
        {events.length ? <ul>{events.map((event) => <li key={`${event.type}-${event.id}`}>{chip(event, true)}</li>)}</ul> : <p className="subtle">{tr("Nothing on this day.")}</p>}
      </div>
    );
  };

  const weekdayNames = eachDay("2026-12-07", "2026-12-13").map((day) => ({
    short: format(day, { weekday: narrow ? "narrow" : "short" }),
    long: format(day, { weekday: "long" }),
  }));

  const cellProps = (day: Day) => ({
    role: "gridcell" as const,
    "data-day": day,
    tabIndex: day === focusDay ? 0 : -1,
    "aria-label": dayLabel(day),
    "aria-selected": day === selectedDay,
    onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => onCellKeyDown(e, day),
    onFocus: (e: ReactFocusEvent<HTMLElement>) => {
      if (e.target === e.currentTarget) setFocusDay(day);
    },
  });

  const monthView = () => {
    const weeks = monthGrid(anchor);
    return (
      <div className={`cal-month ${narrow ? "compact" : ""}`} role="grid" aria-label={title} ref={grid}>
        <div role="row" className="cal-weekdays">
          {weekdayNames.map((name) => (
            <div role="columnheader" key={name.long} aria-label={name.long}>
              {name.short}
            </div>
          ))}
        </div>
        {weeks.map((week) => (
          <div role="row" className="cal-week-row" key={week[0]}>
            {week.map((day) => {
              const events = byDay.get(day) ?? [];
              const count = data?.counts[day]?.total ?? events.length;
              const shown = events.slice(0, MONTH_MAX_CHIPS);
              return (
                <div
                  key={day}
                  {...cellProps(day)}
                  className={`cal-cell ${sameMonth(day, anchor) ? "" : "outside"} ${day === today ? "today" : ""} ${dragOver === day ? "drop" : ""} ${day === selectedDay && narrow ? "selected" : ""}`}
                  onClick={(e) => {
                    if (e.target !== e.currentTarget) return;
                    setFocusDay(day);
                    setSelectedDay(day);
                    if (!narrow) openMenu(day, e.currentTarget);
                  }}
                >
                  <div className="cal-cell-head">
                    <button
                      type="button"
                      className="cal-date"
                      aria-label={tr("Open {p0} in the day view", { p0: format(day, { day: "numeric", month: "long" }) })}
                      onClick={() => {
                        if (narrow) {
                          setSelectedDay(day);
                          setFocusDay(day);
                        } else {
                          setView("day");
                          go(day);
                        }
                      }}
                    >
                      {localNumber(Number(day.slice(8)))}
                    </button>
                    {!narrow && addButton(day)}
                  </div>
                  {narrow ? (
                    count > 0 && (
                      <span className="cal-dots" aria-hidden="true">
                        {localNumber(count)}
                      </span>
                    )
                  ) : (
                    <>
                      {shown.map((event) => chip(event))}
                      {count > shown.length && (
                        <button
                          type="button"
                          className="text-button cal-more"
                          onClick={() => {
                            setView("day");
                            go(day);
                          }}
                        >
                          {tr("+{p0} more", { p0: localNumber(count - shown.length) })}
                        </button>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    );
  };

  const weekView = () => {
    const days = eachDay(visible.from, visible.to);
    return (
      <div className="cal-week" role="grid" aria-label={title} ref={grid}>
        <div role="row" className="cal-week-columns">
          {days.map((day) => (
            <div
              key={day}
              {...cellProps(day)}
              className={`cal-column ${day === today ? "today" : ""} ${dragOver === day ? "drop" : ""}`}
            >
              <div className="cal-column-head">
                <span>
                  <strong>{format(day, { weekday: narrow ? "long" : "short" })}</strong> {localNumber(Number(day.slice(8)))}
                </span>
                {addButton(day)}
              </div>
              {dayList(day, false)}
            </div>
          ))}
        </div>
      </div>
    );
  };

  const dayView = () => (
    <div className="cal-day" role="grid" aria-label={title} ref={grid}>
      <div role="row">
        <div {...cellProps(anchor)} className={`cal-column single ${dragOver === anchor ? "drop" : ""}`}>
          {dayList(anchor, true)}
        </div>
      </div>
    </div>
  );

  return (
    <div className="server-calendar">
      <div className="page-heading">
        <div>
          <h1>{tr("Your days, connected.")}</h1>
          <p>{tr("Tasks on their due dates, notes on their days.")}</p>
        </div>
      </div>

      <div className="cal-toolbar">
        <div className="cal-nav">
          <button type="button" className="icon-button" aria-label={tr("Previous")} onClick={() => go(step(view, anchor, -1))}>
            <Icon name="chevron" size={16} className={rtl ? "" : "rotate-180"} />
          </button>
          <button type="button" className="button" onClick={() => go(today)}>
            {tr("Today")}
          </button>
          <button type="button" className="icon-button" aria-label={tr("Next")} onClick={() => go(step(view, anchor, 1))}>
            <Icon name="chevron" size={16} className={rtl ? "rotate-180" : ""} />
          </button>
          <h2 className="cal-title">{title}</h2>
          {loading && (
            <span className="cal-loading" role="status">
              <Spinner /> <span className="sr-only">{tr("Loading...")}</span>
            </span>
          )}
        </div>
        <div className="cal-views" role="group" aria-label={tr("Calendar view")}>
          {VIEWS.map((v) => (
            <button
              key={v}
              type="button"
              className={`button ${view === v ? "primary" : ""}`}
              aria-pressed={view === v}
              onClick={() => {
                setView(v);
                if (v !== "month") setAnchor(v === "day" ? selectedDay : anchor);
              }}
            >
              {tr(VIEW_LABELS[v])}
            </button>
          ))}
        </div>
      </div>

      <div className="page-toolbar cal-filters">
        <div className="filter-group">
          <label className="cal-toggle">
            <input type="checkbox" checked={filters.showTasks} onChange={(e) => set({ showTasks: e.target.checked })} />
            <Icon name="check" size={13} />
            {tr("Tasks")}
          </label>
          <label className="cal-toggle">
            <input type="checkbox" checked={filters.showNotes} onChange={(e) => set({ showNotes: e.target.checked })} />
            <Icon name="note" size={13} />
            {tr("Notes")}
          </label>
          {filters.showNotes && (
            <>
              <label htmlFor={ids.noteType} className="sr-only">
                {tr("Filter by note type")}
              </label>
              <select id={ids.noteType} value={filters.noteType} onChange={(e) => set({ noteType: e.target.value as CalendarFilters["noteType"] })}>
                <option value="">{tr("All types")}</option>
                {NOTE_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {tr(NOTE_TYPE_LABELS[type])}
                  </option>
                ))}
              </select>
              {myTags.length > 0 && (
                <>
                  <label htmlFor={ids.tag} className="sr-only">
                    {tr("Filter by tag")}
                  </label>
                  <select
                    id={ids.tag}
                    value=""
                    disabled={filters.tagIds.length >= 10}
                    onChange={(e) => e.target.value && set({ tagIds: [...filters.tagIds, Number(e.target.value)] })}
                  >
                    <option value="">{tr("Add a tag filter")}</option>
                    {myTags
                      .filter((t) => !filters.tagIds.includes(t.id))
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                  </select>
                  {filters.tagIds.length > 1 && (
                    <>
                      <label htmlFor={ids.match} className="sr-only">
                        {tr("Tag match")}
                      </label>
                      <select id={ids.match} value={filters.tagMatch} onChange={(e) => set({ tagMatch: e.target.value as "any" | "all" })}>
                        <option value="any">{tr("Any of these tags")}</option>
                        <option value="all">{tr("All of these tags")}</option>
                      </select>
                    </>
                  )}
                </>
              )}
            </>
          )}
          {filters.showTasks && (
            <>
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
                      set({ assignee: v === "any" || v === "me" || v === "unassigned" ? v : Number(v) });
                    }}
                  >
                    <option value="any">{tr("Anyone")}</option>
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
                </>
              )}
              <label htmlFor={ids.status} className="sr-only">
                {tr("Task status")}
              </label>
              <select id={ids.status} value={filters.taskStatus} onChange={(e) => set({ taskStatus: e.target.value as CalendarFilters["taskStatus"] })}>
                <option value="all">{tr("Open and completed")}</option>
                <option value="open">{tr("Open tasks")}</option>
                <option value="completed">{tr("Completed tasks")}</option>
              </select>
            </>
          )}
          <div className="notes-search cal-search">
            <label htmlFor={ids.search} className="sr-only">
              {tr("Search titles")}
            </label>
            <Icon name="search" size={16} />
            <input
              id={ids.search}
              type="search"
              dir="auto"
              maxLength={100}
              placeholder={tr("Search titles")}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
        </div>
      </div>

      {chips.length > 0 && (
        <div className="notes-active-filters">
          <ul className="note-filter-chips" aria-label={tr("Active filters")}>
            {chips.map((c) => (
              <li key={c.key}>
                <button type="button" className="note-filter-chip" onClick={c.remove} aria-label={tr("Remove filter: {p0}", { p0: c.label })}>
                  <span dir="auto">{c.label}</span>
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
              setFilters(DEFAULT_CALENDAR_FILTERS);
            }}
          >
            {tr("Clear all")}
          </button>
        </div>
      )}

      {error && (
        <div className="hub-load-error" role="alert">
          <p className="hub-error">{tr(error)}</p>
          <button type="button" className="button" onClick={refresh}>
            {tr("Try again")}
          </button>
        </div>
      )}
      {data?.truncated && (
        <p className="cal-truncated" role="status">
          {tr("Only the first {p0} items are shown. Narrow the filters to see the rest.", { p0: localNumber(1000) })}
        </p>
      )}

      <div className={`cal-body ${loading ? "is-loading" : ""}`} aria-busy={loading}>
        {view === "month" ? monthView() : view === "week" ? weekView() : dayView()}
        {view === "month" && narrow && <section className="cal-selected" aria-label={dayLabel(selectedDay)}>{dayList(selectedDay, true)}</section>}
      </div>

      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>

      {menu && <NewMenu menu={menu} onClose={() => setMenu(null)} onTask={(day) => setCreatingTask(day)} onNote={onNewNote} />}
      {creatingTask && (
        <TaskCreateDialog
          workspaceId={workspaceId}
          initialDueDate={creatingTask}
          onClose={() => setCreatingTask(null)}
          onCreated={() => {
            setCreatingTask(null);
            onNotify(tr("Task created"));
            refresh();
          }}
        />
      )}
      {moving && (
        <Dialog
          title={tr("Move to another day")}
          busy={false}
          onClose={() => setMoving(null)}
          onSubmit={async () => {
            if (!isDay(moving.date)) {
              setMoveError("Choose a day.");
              return;
            }
            const ok = await moveTask(moving.event, moving.date);
            if (ok !== false) setMoving(null);
            else setMoveError("Only the task’s creator or assignee can change its due date.");
          }}
          actions={
            <>
              <button type="button" className="button" onClick={() => setMoving(null)}>
                {tr("Cancel")}
              </button>
              <button type="submit" className="button primary">
                {tr("Move")}
              </button>
            </>
          }
        >
          <p dir="auto">{moving.event.title}</p>
          <label htmlFor={ids.moveDate}>{tr("Due date")}</label>
          <input id={ids.moveDate} type="date" autoFocus value={moving.date} onChange={(e) => setMoving({ ...moving, date: e.target.value })} />
          <ErrorText error={moveError} />
        </Dialog>
      )}
      {panelTask !== null && (
        <TaskPanel
          key={panelTask}
          workspaceId={workspaceId}
          taskId={panelTask}
          onClose={() => setPanelTask(null)}
          onChanged={refresh}
          onDeleted={() => {
            setPanelTask(null);
            refresh();
          }}
          onOpenNote={onOpenNote}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}

// "New task" or "New note" for a day: a small menu by the day, closed with Escape or a click
// outside; the focus goes back to the day.
function NewMenu({
  menu,
  onClose,
  onTask,
  onNote,
}: {
  menu: { day: Day; x: number; y: number };
  onClose: () => void;
  onTask: (day: Day) => void;
  onNote: (day: Day) => void;
}) {
  const first = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  useEffect(() => {
    first.current?.focus();
    const element = opener.current;
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener("pointerdown", outside);
      if (element?.isConnected) element.focus();
    };
  }, [onClose]);
  const day = new Intl.DateTimeFormat(getLocale(), { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${menu.day}T00:00:00Z`));
  const items = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(box.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? []);
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      buttons[(index + (e.key === "ArrowDown" ? 1 : buttons.length - 1)) % buttons.length]?.focus();
    } else if (e.key === "Tab") onClose();
  };
  return (
    <div
      ref={box}
      className="cal-menu"
      role="menu"
      aria-label={tr("Add on {p0}", { p0: day })}
      style={{ insetInlineStart: Math.max(8, Math.min(menu.x, window.innerWidth - 200)), top: Math.min(menu.y, window.innerHeight - 110) }}
      onKeyDown={items}
    >
      <button
        ref={first}
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onTask(menu.day);
        }}
      >
        <Icon name="check" size={14} />
        {tr("New task")}
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onNote(menu.day);
        }}
      >
        <Icon name="note" size={14} />
        {tr("New note")}
      </button>
    </div>
  );
}

