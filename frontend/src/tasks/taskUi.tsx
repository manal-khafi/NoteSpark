import { personName } from "../personName";
import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Icon, type IconName } from "../App";
import { localDate, localNumber, t as tr, useI18n } from "../i18n";
import Comments from "../Comments";
import Checklist from "./Checklist";
import { useWorkspace } from "../WorkspaceHub";
import { Dialog, ErrorText, Spinner } from "../WorkspacePeople";
import * as memberService from "../services/memberService";
import * as noteService from "../services/noteService";
import * as taskService from "../services/taskService";
import { DEFAULT_NOTE_FILTERS } from "../types/noteTypes";
import { TASK_COLUMNS, TASK_COLUMN_LABELS, TASK_DESCRIPTION_MAX, TASK_PRIORITIES, TASK_PRIORITY_LABELS, TASK_REPEATS, TASK_REPEAT_LABELS, TASK_REPEAT_OPTIONS, TASK_TITLE_MAX } from "../types/taskTypes";
import type { SeriesChange, Subtask, SubtaskProgress, TaskChanges, TaskColumn, TaskDetail, TaskItem, TaskPerson, TaskPriority, TaskRepeat } from "../types/taskTypes";

// Pieces shared by the Tasks page and the note editor's Tasks section (real accounts).

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => Array.from(part)[0]?.toUpperCase() ?? "")
    .join("") || "?";

const addDays = (day: string, days: number) => {
  const [y, m, d] = day.split("-").map(Number);
  return taskService.localToday(new Date(y, m - 1, d + days));
};

// Next to an open task that is in Doing on the board; nothing for the others.
export function DoingBadge({ task }: { task: Pick<TaskItem, "status" | "column"> }) {
  return task.status === "open" && task.column === "doing" ? (
    <span className="due-label doing">
      <Icon name="bolt" size={12} />
      {tr("Doing")}
    </span>
  ) : null;
}

export const PRIORITY_ICONS: Record<TaskPriority, IconName> = { high: "priorityHigh", medium: "priorityMedium", low: "priorityLow" };

// The priority, with its own icon and words; nothing for a task without one.
export function PriorityBadge({ priority }: { priority: TaskPriority | null }) {
  return priority ? (
    <span className={`due-label priority ${priority}`}>
      <Icon name={PRIORITY_ICONS[priority]} size={13} />
      {tr(TASK_PRIORITY_LABELS[priority])}
    </span>
  ) : null;
}

// "2/5": how much of the checklist is done; nothing for a task without one.
export function SubtaskBadge({ subtasks: { done, total } }: { subtasks: SubtaskProgress }) {
  if (!total) return null;
  const counts = { done: localNumber(done), total: localNumber(total) };
  return (
    <span className="due-label subtasks" title={tr("Subtasks: {done} of {total} done", counts)}>
      <Icon name="list" size={13} />
      <span className="sr-only">{tr("Subtasks: {done} of {total} done", counts)}</span>
      <span aria-hidden="true" dir="ltr">
        {counts.done}/{counts.total}
      </span>
    </span>
  );
}

// A small sign next to a task that repeats; with its words in the task's panel.
export function RepeatBadge({ repeat, words = false }: { repeat: TaskRepeat | null; words?: boolean }) {
  if (!repeat) return null;
  const label = tr(TASK_REPEAT_LABELS[repeat]);
  return (
    <span className="due-label repeat" title={label}>
      <Icon name="repeat" size={13} />
      <span className={words ? "" : "sr-only"}>{label}</span>
    </span>
  );
}

// What completing or reopening a repeating task did, in words, with the date; "" for the others.
export function seriesMessage(series: SeriesChange | null | undefined): string {
  if (!series) return "";
  const text = {
    created: "Next task created, due {p0}.",
    removed: "The next task, due {p0}, was removed.",
    kept: "The next task, due {p0}, stays because it was already changed. Only that one repeats.",
  }[series.event];
  const { dueDate } = series.task;
  return tr(text, { p0: dueDate ? localDate(dueDate, { dateStyle: "long" }) : "–" });
}

// Right under the due date it depends on.
function RepeatField({
  id,
  value,
  dueDate,
  disabled,
  onChange,
}: {
  id: string;
  value: TaskRepeat | null;
  dueDate: string;
  disabled?: boolean;
  onChange: (repeat: TaskRepeat | null) => void;
}) {
  const help = !disabled && !dueDate ? "Choose a due date first." : value && !disabled ? "Completing this task creates the next one. A new due date moves the whole schedule." : "";
  return (
    <div className="repeat-field">
      <label htmlFor={id}>{tr("Repeat")}</label>
      <select
        id={id}
        value={value ?? ""}
        disabled={disabled || !dueDate}
        aria-describedby={help ? `${id}-help` : undefined}
        onChange={(e) => onChange((e.target.value || null) as TaskRepeat | null)}
      >
        <option value="">{tr("Does not repeat")}</option>
        {TASK_REPEATS.map((repeat) => (
          <option key={repeat} value={repeat}>
            {tr(TASK_REPEAT_OPTIONS[repeat])}
          </option>
        ))}
      </select>
      {help && (
        <p className="repeat-help" id={`${id}-help`}>
          {tr(help)} {value === "monthly" && Number(dueDate.slice(8)) > 28 && tr("In shorter months, it is due on the last day.")}
        </p>
      )}
    </div>
  );
}

function PrioritySelect({
  id,
  value,
  disabled,
  onChange,
}: {
  id: string;
  value: TaskPriority | null;
  disabled?: boolean;
  onChange: (priority: TaskPriority | null) => void;
}) {
  return (
    <select id={id} value={value ?? ""} disabled={disabled} onChange={(e) => onChange((e.target.value || null) as TaskPriority | null)}>
      <option value="">{tr("No priority")}</option>
      {TASK_PRIORITIES.map((priority) => (
        <option key={priority} value={priority}>
          {tr(TASK_PRIORITY_LABELS[priority])}
        </option>
      ))}
    </select>
  );
}

// "Overdue · 3 Mar", "Today", "Tomorrow" or the date: with an icon and words, never color alone.
export function DueBadge({ task }: { task: Pick<TaskItem, "dueDate" | "isOverdue" | "isDueToday" | "status"> }) {
  if (!task.dueDate) return null;
  const date = localDate(task.dueDate, { day: "numeric", month: "short" });
  const done = task.status === "completed";
  if (!done && task.isOverdue)
    return (
      <span className="due-label overdue">
        <Icon name="clock" size={12} />
        {tr("Overdue · {p0}", { p0: date })}
      </span>
    );
  if (!done && task.isDueToday)
    return (
      <span className="due-label today-due">
        <Icon name="calendar" size={12} />
        {tr("Due today")}
      </span>
    );
  const tomorrow = task.dueDate === addDays(taskService.localToday(), 1);
  return (
    <span className="due-label">
      <span className="sr-only">{tr("Due date:")} </span>
      {tomorrow && !done ? tr("Tomorrow") : date}
    </span>
  );
}

export function PersonBadge({ person, empty }: { person: TaskPerson | null; empty?: string }) {
  if (!person)
    return (
      <span className="task-person unassigned">
        <span className="avatar small" aria-hidden="true">
          –
        </span>
        <span>{tr(empty ?? "Unassigned")}</span>
      </span>
    );
  return (
    <span className="task-person">
      <span className="avatar small" aria-hidden="true">
        {initials(person.name)}
      </span>
      <span dir="auto">{personName(person.name, tr)}</span>
      {person.deactivated && <span className="task-deactivated">{tr("Deactivated")}</span>}
    </span>
  );
}

export type Assignee = { id: number; name: string; deactivated: boolean };

// The people a task can be given to: active members (in Personal, only me).
export function useAssignees(workspaceId: number) {
  const hub = useWorkspace();
  const [people, setPeople] = useState<Assignee[]>([]);
  useEffect(() => {
    let live = true;
    memberService
      .listMembers(workspaceId)
      .then((list) => {
        if (!live) return;
        setPeople(list.map((m) => ({ id: m.id, name: `${m.firstName} ${m.lastName}`.trim(), deactivated: m.deactivated })));
      })
      .catch(() => {
        if (live) setPeople([]);
      });
    return () => {
      live = false;
    };
  }, [workspaceId]);
  const me = hub.userId;
  const personal = hub.space.personal;
  const active = people.filter((p) => !p.deactivated && (!personal || p.id === me));
  // Without the list (offline, or Personal before it loads), "me" can still be chosen.
  const options = active.length || me === null ? active : [{ id: me, name: tr("Me"), deactivated: false }];
  return { all: people, options };
}

type NoteRef = { id: number; title: string; visibility: "private" | "team" };

// Readable notes to link a new task to (the most recently updated ones).
function useNoteChoices(enabled: boolean, workspaceId: number) {
  const [notes, setNotes] = useState<NoteRef[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    noteService
      .listNotes(workspaceId, DEFAULT_NOTE_FILTERS)
      .then((page) => live && setNotes(page.notes.map((n) => ({ id: n.id, title: n.title, visibility: n.visibility }))))
      .catch(() => live && setNotes([]));
    return () => {
      live = false;
    };
  }, [enabled, workspaceId]);
  return notes;
}

// The note stays private to its readers: someone else assigned a task from it sees the task only.
export function PrivateNoteWarning({ note, assigneeId }: { note: { visibility: string } | null; assigneeId: number | null }) {
  const hub = useWorkspace();
  if (!note || note.visibility !== "private" || assigneeId === null || assigneeId === hub.userId) return null;
  return (
    <p className="task-warning" role="status">
      <Icon name="lock" size={14} />
      {tr("This person will see the task but not the note.")}
    </p>
  );
}

// Create a task: title, due date, assignee, priority, optional note (fixed when created from a note).
export function TaskCreateDialog({
  workspaceId,
  note,
  takeawayId,
  initialTitle = "",
  initialDueDate = "",
  onCreated,
  onClose,
}: {
  workspaceId: number;
  note?: NoteRef;
  takeawayId?: number;
  initialTitle?: string;
  // A day picked on the calendar (YYYY-MM-DD).
  initialDueDate?: string;
  onCreated: (task: TaskDetail) => void;
  onClose: () => void;
}) {
  useI18n();
  const ids = { title: useId(), due: useId(), repeat: useId(), assignee: useId(), priority: useId(), note: useId(), description: useId() };
  const { options } = useAssignees(workspaceId);
  const noteChoices = useNoteChoices(!note, workspaceId);
  const [title, setTitle] = useState(initialTitle.replace(/\s+/g, " ").trim().slice(0, TASK_TITLE_MAX));
  const [description, setDescription] = useState("");
  const [dueDate, setDueDate] = useState(initialDueDate);
  const [assigneeId, setAssigneeId] = useState<number | null>(null);
  const [priority, setPriority] = useState<TaskPriority | null>(null);
  const [repeat, setRepeat] = useState<TaskRepeat | null>(null);
  const [noteId, setNoteId] = useState<number | null>(note?.id ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const chosenNote = note ?? noteChoices.find((n) => n.id === noteId) ?? null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError("Give the task a title.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const task = await taskService.createTask(workspaceId, {
        title,
        ...(description.trim() ? { description } : {}),
        ...(dueDate ? { dueDate } : {}),
        ...(dueDate && repeat ? { repeat } : {}),
        ...(priority ? { priority } : {}),
        ...(assigneeId !== null ? { assignedToId: assigneeId } : {}),
        ...(noteId !== null ? { noteId } : {}),
        ...(noteId !== null && takeawayId ? { takeawayId } : {}),
      });
      onCreated(task);
    } catch (err) {
      setError(taskService.taskErrorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={tr(takeawayId ? "Create a task from this takeaway" : "New task")}
      busy={busy}
      onClose={onClose}
      onSubmit={(e) => void submit(e)}
      actions={
        <>
          <button type="button" className="button" disabled={busy} onClick={onClose}>
            {tr("Cancel")}
          </button>
          <button type="submit" className="button primary" disabled={busy}>
            {busy && <Spinner />}
            {tr("Create task")}
          </button>
        </>
      }
    >
      <label htmlFor={ids.title}>{tr("Task title")}</label>
      <input
        id={ids.title}
        type="text"
        dir="auto"
        autoFocus
        required
        maxLength={TASK_TITLE_MAX}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <label htmlFor={ids.description}>{tr("Description (optional)")}</label>
      <textarea
        id={ids.description}
        dir="auto"
        rows={3}
        maxLength={TASK_DESCRIPTION_MAX}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />
      <div className="task-form-row">
        <div>
          <label htmlFor={ids.due}>{tr("Due date")}</label>
          <input id={ids.due} type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </div>
        <RepeatField id={ids.repeat} value={dueDate ? repeat : null} dueDate={dueDate} onChange={setRepeat} />
        <div>
          <label htmlFor={ids.assignee}>{tr("Assignee")}</label>
          <select
            id={ids.assignee}
            value={assigneeId ?? ""}
            onChange={(e) => setAssigneeId(e.target.value ? Number(e.target.value) : null)}
          >
            <option value="">{tr("Unassigned")}</option>
            {options.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={ids.priority}>{tr("Priority")}</label>
          <PrioritySelect id={ids.priority} value={priority} onChange={setPriority} />
        </div>
      </div>
      {note ? (
        <p className="task-source subtle">
          <Icon name="note" size={14} />
          <span dir="auto">{note.title || tr("Untitled note")}</span>
        </p>
      ) : (
        <>
          <label htmlFor={ids.note}>{tr("Source note (optional)")}</label>
          <select id={ids.note} value={noteId ?? ""} onChange={(e) => setNoteId(e.target.value ? Number(e.target.value) : null)}>
            <option value="">{tr("No note")}</option>
            {noteChoices.map((n) => (
              <option key={n.id} value={n.id}>
                {n.title || tr("Untitled note")}
              </option>
            ))}
          </select>
        </>
      )}
      <PrivateNoteWarning note={chosenNote} assigneeId={assigneeId} />
      <ErrorText error={error} />
    </Dialog>
  );
}

// The side panel of one task: everything about it, edited by the people the rules allow.
export function TaskPanel({
  workspaceId,
  taskId,
  commentId = null,
  onClose: closePanel,
  onMissing,
  onChanged,
  onDeleted,
  onOpenNote,
  onNotify,
}: {
  workspaceId: number;
  taskId: number;
  // A comment to show (from a mention).
  commentId?: number | null;
  onClose: () => void;
  // The task doesn't exist, or this account can't see it (otherwise the panel says so itself).
  onMissing?: () => void;
  onChanged: (task: TaskDetail) => void;
  onDeleted: (taskId: number) => void;
  onOpenNote?: (noteId: number) => void;
  onNotify: (text: string) => void;
}) {
  useI18n();
  const hub = useWorkspace();
  const ids = { heading: useId(), title: useId(), description: useId(), due: useId(), repeat: useId(), assignee: useId(), priority: useId() };
  const { all, options } = useAssignees(workspaceId);
  const [task, setTask] = useState<TaskDetail | null>(null);
  const [loadError, setLoadError] = useState("");
  const [form, setForm] = useState({
    title: "",
    description: "",
    dueDate: "",
    assigneeId: null as number | null,
    priority: null as TaskPriority | null,
    repeat: null as TaskRepeat | null,
  });
  const [state, setState] = useState<"saved" | "unsaved" | "saving">("saved");
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [moving, setMoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  // Focus goes back to what opened the panel.
  const opener = useRef<HTMLElement | null>(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  useEffect(() => {
    const element = opener.current;
    return () => {
      if (element?.isConnected) element.focus();
    };
  }, []);

  // The checklist saves each change; what is behind the panel learns about it when the panel closes.
  const checklistChanged = useRef(false);
  const onClose = () => {
    if (checklistChanged.current && task) onChanged(task);
    closePanel();
  };
  const showChecklist = (checklist: Subtask[]) => {
    checklistChanged.current = true;
    const progress = { done: checklist.filter((item) => item.done).length, total: checklist.length };
    setTask((current) => current && { ...current, checklist, subtasks: progress });
  };
  // Keeps what is typed in the form.
  const reloaded = (detail: TaskDetail) => {
    checklistChanged.current = true;
    setTask(detail);
  };

  const fill = (detail: TaskDetail) => {
    setTask(detail);
    setForm({
      title: detail.title,
      description: detail.description ?? "",
      dueDate: detail.dueDate ?? "",
      assigneeId: detail.assignee?.id ?? null,
      priority: detail.priority,
      repeat: detail.repeat,
    });
    setState("saved");
  };

  useEffect(() => {
    let live = true;
    taskService
      .getTask(workspaceId, taskId)
      .then((detail) => {
        if (!live) return;
        fill(detail);
        window.setTimeout(() => heading.current?.focus(), 0);
      })
      .catch((err: unknown) => {
        if (!live) return;
        if (onMissing && (err as { status?: number } | null)?.status === 404) onMissing();
        else setLoadError(taskService.taskErrorMessage(err));
      });
    return () => {
      live = false;
    };
  }, [workspaceId, taskId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !confirmDelete) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const change = (patch: Partial<typeof form>) => {
    setForm((f) => ({ ...f, ...patch }));
    setState("unsaved");
  };

  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!task) return;
    const changes: TaskChanges = {};
    if (task.permissions.edit) {
      const title = form.title.replace(/\s+/g, " ").trim();
      if (!title) {
        setError("Give the task a title.");
        return;
      }
      if (title !== task.title) changes.title = title;
      if ((form.description.trim() || null) !== (task.description ?? null)) changes.description = form.description.trim() || null;
      if (form.priority !== task.priority) changes.priority = form.priority;
      // A completed task has handed its repeat over to the next one.
      if (task.status === "open" && form.repeat !== task.repeat) changes.repeat = form.repeat;
    }
    if (task.permissions.changeDueDate && (form.dueDate || null) !== task.dueDate) changes.dueDate = form.dueDate || null;
    if (task.permissions.assign && form.assigneeId !== (task.assignee?.id ?? null)) changes.assignedToId = form.assigneeId;
    if (!Object.keys(changes).length) {
      setState("saved");
      return;
    }
    setState("saving");
    setError("");
    try {
      const updated = await taskService.updateTask(workspaceId, task.id, changes);
      fill(updated);
      onChanged(updated);
    } catch (err) {
      setState("unsaved");
      setError(taskService.taskErrorMessage(err));
    }
  };

  // The checkbox and the column list: saved at once (unsaved text in the form stays).
  const moveTo = async (column: TaskColumn) => {
    if (!task || moving || column === task.column) return;
    const previous = task;
    setMoving(true);
    setError("");
    setTask({ ...task, column, status: column === "done" ? "completed" : "open" });
    try {
      const updated = await taskService.updateTask(workspaceId, task.id, { column });
      setTask(updated);
      // The repeat went to the next task, or came back.
      if (updated.series) {
        setForm((f) => ({ ...f, repeat: updated.repeat }));
        onNotify(seriesMessage(updated.series));
      }
      onChanged(updated);
    } catch (err) {
      setTask((current) => current && { ...current, column: previous.column, status: previous.status });
      setError(taskService.taskErrorMessage(err));
    } finally {
      setMoving(false);
    }
  };

  const remove = async () => {
    if (!task) return;
    setBusy(true);
    try {
      await taskService.deleteTask(workspaceId, task.id);
      onNotify(tr("Task deleted"));
      onDeleted(task.id);
    } catch (err) {
      setBusy(false);
      setConfirmDelete(false);
      setError(taskService.taskErrorMessage(err));
    }
  };

  const assigneeName = (id: number | null) => all.find((p) => p.id === id);
  const keepCurrent = task?.assignee && !options.some((p) => p.id === task.assignee?.id) ? task.assignee : null;
  const canSave = task && (task.permissions.edit || task.permissions.changeDueDate || task.permissions.assign);

  return (
    <>
      <div className="panel-backdrop" onClick={onClose} />
      <aside className="detail-panel task-side-panel" role="dialog" aria-modal="true" aria-labelledby={ids.heading}>
        <div className="detail-header">
          <h2 className="eyebrow" id={ids.heading} tabIndex={-1} ref={heading}>
            {tr("THE NEXT SMALL STEP")}
          </h2>
          <button type="button" className="icon-button" aria-label={tr("Close task details")} onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        {!task ? (
          loadError ? (
            <div className="hub-load-error" role="alert">
              <p className="hub-error">{tr(loadError)}</p>
            </div>
          ) : (
            <p className="hub-empty" role="status">
              <Spinner /> {tr("Loading...")}
            </p>
          )
        ) : (
          <form className="task-details" onSubmit={(e) => void save(e)}>
            <div className="task-panel-status">
              <button
                type="button"
                className={`checkbox ${task.status === "completed" ? "checked" : ""}`}
                role="checkbox"
                aria-checked={task.status === "completed"}
                aria-label={tr("Completed")}
                disabled={!task.permissions.changeStatus || moving}
                onClick={() => void moveTo(task.column === "done" ? "todo" : "done")}
              >
                {task.status === "completed" && <Icon name="check" size={17} />}
              </button>
              {task.permissions.changeStatus ? (
                <select
                  className="task-panel-column"
                  aria-label={tr("Column")}
                  value={task.column}
                  disabled={moving}
                  onChange={(e) => void moveTo(e.target.value as TaskColumn)}
                >
                  {TASK_COLUMNS.map((column) => (
                    <option key={column} value={column}>
                      {tr(TASK_COLUMN_LABELS[column])}
                    </option>
                  ))}
                </select>
              ) : (
                <span>{tr(TASK_COLUMN_LABELS[task.column])}</span>
              )}
              <PriorityBadge priority={task.priority} />
              <DueBadge task={task} />
              <RepeatBadge repeat={task.repeat} words />
              <span className={`task-save-state ${state}`} role="status" aria-live="polite">
                {state === "saving" ? tr("Saving...") : state === "unsaved" ? tr("Unsaved changes") : tr("Saved")}
              </span>
            </div>
            <label className="task-title-label" htmlFor={ids.title}>
              {tr("Task title")}
            </label>
            <input
              id={ids.title}
              type="text"
              dir="auto"
              className="task-title-input"
              maxLength={TASK_TITLE_MAX}
              readOnly={!task.permissions.edit}
              value={form.title}
              onChange={(e) => change({ title: e.target.value })}
            />
            <label htmlFor={ids.description}>{tr("Description")}</label>
            <textarea
              id={ids.description}
              dir="auto"
              rows={4}
              maxLength={TASK_DESCRIPTION_MAX}
              readOnly={!task.permissions.edit}
              value={form.description}
              onChange={(e) => change({ description: e.target.value })}
            />
            <Checklist workspaceId={workspaceId} task={task} onList={showChecklist} onReloaded={reloaded} />
            <div className="task-form-row">
              <div>
                <label htmlFor={ids.due}>{tr("Due date")}</label>
                <input
                  id={ids.due}
                  type="date"
                  readOnly={!task.permissions.changeDueDate}
                  disabled={!task.permissions.changeDueDate}
                  value={form.dueDate}
                  onChange={(e) => change({ dueDate: e.target.value, ...(e.target.value ? {} : { repeat: null }) })}
                />
              </div>
              <RepeatField
                id={ids.repeat}
                value={form.repeat}
                dueDate={form.dueDate}
                disabled={!task.permissions.edit || task.status === "completed"}
                onChange={(repeat) => change({ repeat })}
              />
              <div>
                <label htmlFor={ids.assignee}>{tr("Assignee")}</label>
                {task.permissions.assign ? (
                  <select
                    id={ids.assignee}
                    value={form.assigneeId ?? ""}
                    onChange={(e) => change({ assigneeId: e.target.value ? Number(e.target.value) : null })}
                  >
                    <option value="">{tr("Unassigned")}</option>
                    {keepCurrent && (
                      <option value={keepCurrent.id} disabled>
                        {keepCurrent.deactivated ? tr("{p0} (deactivated)", { p0: keepCurrent.name }) : keepCurrent.name}
                      </option>
                    )}
                    {options.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <p id={ids.assignee}>
                    <PersonBadge person={task.assignee} />
                  </p>
                )}
              </div>
              <div>
                <label htmlFor={ids.priority}>{tr("Priority")}</label>
                <PrioritySelect
                  id={ids.priority}
                  value={form.priority}
                  disabled={!task.permissions.edit}
                  onChange={(priority) => change({ priority })}
                />
              </div>
            </div>
            {task.permissions.assign && form.assigneeId !== (task.assignee?.id ?? null) && (
              <PrivateNoteWarning note={task.sourceNote} assigneeId={form.assigneeId} />
            )}
            {task.permissions.assign && !task.permissions.edit && (
              <p className="subtle">{tr("You can change who this task is assigned to. Only its creator or assignee can edit the rest.")}</p>
            )}
            {!task.permissions.assign && task.assignee?.id === hub.userId && (
              <p className="subtle">{tr("Only the task’s creator or a workspace admin can change who it is assigned to.")}</p>
            )}
            <div className="task-meta">
              <span>{tr("Source note")}</span>
              {task.sourceNote ? (
                onOpenNote ? (
                  <button type="button" className="text-button" onClick={() => onOpenNote(task.sourceNote!.id)}>
                    <Icon name="note" size={14} />
                    <span dir="auto">{task.sourceNote.title || tr("Untitled note")}</span>
                  </button>
                ) : (
                  <span dir="auto">{task.sourceNote.title || tr("Untitled note")}</span>
                )
              ) : task.noteHidden ? (
                <span className="task-private-note">
                  <Icon name="lock" size={14} />
                  {tr("Private note")}
                </span>
              ) : (
                <span className="subtle">{tr("No note")}</span>
              )}
              <span>{tr("Created by")}</span>
              <PersonBadge person={task.creator} />
              {task.status === "completed" && task.completedBy && (
                <>
                  <span>{tr("Completed by")}</span>
                  <PersonBadge person={assigneeName(task.completedBy.id) ?? task.completedBy} />
                </>
              )}
            </div>
            <ErrorText error={error} />
            <div className="task-detail-actions">
              {task.permissions.delete ? (
                <button type="button" className="text-button danger-text" onClick={() => setConfirmDelete(true)}>
                  <Icon name="trash" size={15} />
                  {tr("Delete task")}
                </button>
              ) : (
                <span />
              )}
              {canSave && (
                <button type="submit" className="button primary" disabled={state !== "unsaved"}>
                  {state === "saving" && <Spinner />}
                  {tr("Save changes")}
                </button>
              )}
            </div>
          </form>
        )}
        {task && (
          <Comments
            workspaceId={workspaceId}
            target={{ kind: "task", id: task.id }}
            audience={hub.space.personal ? "Only you can see these comments." : "Everyone who can see this task can read its comments."}
            focusId={commentId}
            onNotify={(text) => onNotify(tr(text))}
          />
        )}
      </aside>
      {confirmDelete && task && (
        <Dialog
          alert
          title={tr("Delete this task?")}
          busy={busy}
          onClose={() => setConfirmDelete(false)}
          onSubmit={() => void remove()}
          actions={
            <>
              <button type="button" className="button" disabled={busy} onClick={() => setConfirmDelete(false)}>
                {tr("Cancel")}
              </button>
              <button type="submit" className="button danger" disabled={busy} autoFocus>
                {busy && <Spinner />}
                {tr("Delete")}
              </button>
            </>
          }
        >
          <p>{tr("“{p0}” is deleted for everyone. This can’t be undone.", { p0: task.title })}</p>
          {task.repeat && <p>{tr("It repeats: deleting it also ends the series. Its completed tasks stay.")}</p>}
          {task.subtasks.total > 0 && <p>{tr("Subtasks deleted with it: {p0}", { p0: localNumber(task.subtasks.total) })}</p>}
        </Dialog>
      )}
    </>
  );
}
