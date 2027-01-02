import { useCallback, useEffect, useId, useState } from "react";
import type { FormEvent } from "react";
import { Icon } from "../App";
import { localNumber, t as tr, useI18n } from "../i18n";
import { Spinner } from "../WorkspacePeople";
import * as taskService from "../services/taskService";
import { TASK_TITLE_MAX } from "../types/taskTypes";
import type { NoteTask, TaskDetail, TaskItem } from "../types/taskTypes";
import { withSeries } from "./series";
import { DoingBadge, DueBadge, PersonBadge, PriorityBadge, RepeatBadge, SubtaskBadge, TaskCreateDialog, TaskPanel, seriesMessage } from "./taskUi";

// The Tasks section of a saved note: its tasks I can see, a quick add, and check-off. A task
// from a takeaway comes in through `fromTakeaway` (the takeaway's "Create a task" button).
export default function NoteTasks({
  workspaceId,
  note,
  fromTakeaway,
  onTakeawayHandled,
  onNotify,
  reloadKey = 0,
}: {
  workspaceId: number;
  note: { id: number; title: string; visibility: "private" | "team" };
  fromTakeaway: { id: number; content: string } | null;
  onTakeawayHandled: () => void;
  onNotify: (text: string) => void;
  reloadKey?: number;
}) {
  useI18n();
  const inputId = useId();
  const [tasks, setTasks] = useState<NoteTask[] | null>(null);
  const [error, setError] = useState("");
  const [title, setTitle] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState("");
  const [panelTask, setPanelTask] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const load = useCallback(async () => {
    try {
      setTasks(await taskService.listNoteTasks(workspaceId, note.id));
      setError("");
    } catch (e) {
      setError(taskService.taskErrorMessage(e));
    }
  }, [workspaceId, note.id]);
  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const clean = title.replace(/\s+/g, " ").trim();
    if (!clean) return;
    setAdding(true);
    setAddError("");
    try {
      const task = await taskService.createTask(workspaceId, { title: clean, noteId: note.id });
      setTasks((ts) => [...(ts ?? []), task]);
      setTitle("");
      setAnnouncement(tr("Task added: {p0}", { p0: task.title }));
    } catch (err) {
      setAddError(taskService.taskErrorMessage(err));
    } finally {
      setAdding(false);
    }
  };

  const changed = (task: TaskDetail) =>
    setTasks((ts) => ts && withSeries(ts.map((t) => (t.id === task.id ? task : t)), task.id, task.series));

  const toggle = async (task: TaskItem) => {
    const done = task.status !== "completed";
    const flip = (status: TaskItem["status"]) => setTasks((ts) => ts?.map((t) => (t.id === task.id ? { ...t, status } : t)) ?? ts);
    flip(done ? "completed" : "open");
    try {
      const updated = await taskService.setTaskDone(workspaceId, task.id, done);
      changed(updated);
      if (updated.series) onNotify(seriesMessage(updated.series));
    } catch (err) {
      flip(task.status);
      onNotify(tr(taskService.taskErrorMessage(err)));
    }
  };

  const open = tasks?.filter((t) => t.status === "open").length ?? 0;

  return (
    <div className="structured-section note-tasks">
      <h3>
        <Icon name="check" size={17} />
        {tr("Tasks ")}
        <span>{localNumber(open)}</span>
      </h3>
      {error ? (
        <p className="hub-error" role="alert">
          {tr(error)}
        </p>
      ) : tasks === null ? (
        <p className="subtle" role="status">
          <Spinner /> {tr("Loading...")}
        </p>
      ) : (
        <>
          {!tasks.length && <p className="subtle note-items-empty">{tr("No tasks for this note yet.")}</p>}
          <ul className="note-task-list">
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
                  {task.takeawayId && (
                    <span>
                      <Icon name="spark" size={11} /> {tr("From a takeaway")}
                    </span>
                  )}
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
        </>
      )}
      <form className="note-task-add" onSubmit={(e) => void add(e)}>
        <label htmlFor={inputId} className="sr-only">
          {tr("New task for this note")}
        </label>
        <input
          id={inputId}
          type="text"
          dir="auto"
          maxLength={TASK_TITLE_MAX}
          placeholder={tr("Add a task…")}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <button type="submit" className="button" disabled={adding || !title.trim()}>
          {adding ? <Spinner /> : <Icon name="plus" size={14} />}
          {tr("Add task")}
        </button>
      </form>
      {addError && (
        <p className="hub-error" role="alert">
          {tr(addError)}
        </p>
      )}
      <span className="sr-only" aria-live="polite">
        {announcement}
      </span>

      {fromTakeaway && (
        <TaskCreateDialog
          workspaceId={workspaceId}
          note={note}
          takeawayId={fromTakeaway.id}
          initialTitle={fromTakeaway.content}
          onClose={onTakeawayHandled}
          onCreated={(task) => {
            onTakeawayHandled();
            setTasks((ts) => [...(ts ?? []), task]);
            onNotify(tr("Task created"));
          }}
        />
      )}
      {panelTask !== null && (
        <TaskPanel
          key={panelTask}
          workspaceId={workspaceId}
          taskId={panelTask}
          onClose={() => setPanelTask(null)}
          onChanged={changed}
          onDeleted={(id) => {
            setPanelTask(null);
            setTasks((ts) => ts?.filter((t) => t.id !== id) ?? ts);
          }}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
