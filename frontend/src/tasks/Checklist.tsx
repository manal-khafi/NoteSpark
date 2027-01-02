import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Icon } from "../App";
import { localNumber, t as tr } from "../i18n";
import { Spinner } from "../WorkspacePeople";
import * as taskService from "../services/taskService";
import { SUBTASK_TITLE_MAX, SUBTASKS_MAX } from "../types/taskTypes";
import type { Subtask, TaskDetail } from "../types/taskTypes";

// The checklist in the task panel. Unlike the form around it, every change is saved at once, one
// request after the other. Each answer is the whole list, so what someone else changed shows too.
// It is inside the panel's form: Enter here must never save that form.
export default function Checklist({
  workspaceId,
  task,
  onList,
  onReloaded,
}: {
  workspaceId: number;
  task: TaskDetail;
  onList: (checklist: Subtask[]) => void;
  // After a change was refused: the task as it is now.
  onReloaded: (task: TaskDetail) => void;
}) {
  const ids = { heading: useId(), add: useId() };
  const items = task.checklist;
  const canEdit = task.permissions.edit;
  const done = items.filter((item) => item.done).length;
  const [text, setText] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<{ id: number; title: string } | null>(null);
  const [error, setError] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const focusOn = (selector: string) => window.setTimeout(() => box.current?.querySelector<HTMLElement>(selector)?.focus(), 0);

  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  // The newest list on the screen, and the last one the server sent.
  const shown = useRef(items);
  shown.current = items;
  const confirmed = useRef(items);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const waiting = useRef(0);

  const show = (list: Subtask[]) => {
    shown.current = list;
    onList(list);
  };

  // `now` is shown at once; the server's answer replaces it when nothing else is waiting.
  const change = (now: Subtask[], request: () => Promise<Subtask[]>): Promise<boolean> => {
    if (!waiting.current) confirmed.current = shown.current;
    waiting.current += 1;
    setError("");
    show(now);
    const run = async () => {
      let saved = true;
      let fresh: TaskDetail | null = null;
      try {
        confirmed.current = await request();
      } catch (e) {
        saved = false;
        if (live.current) setError(taskService.taskErrorMessage(e));
        // Deleted or changed by someone else: show what is really there.
        fresh = await taskService.getTask(workspaceId, task.id).catch(() => null);
        if (fresh) confirmed.current = fresh.checklist;
      }
      waiting.current -= 1;
      if (live.current && !waiting.current) {
        if (fresh) onReloaded(fresh);
        else show(confirmed.current);
      }
      return saved;
    };
    const result = queue.current.then(run);
    queue.current = result;
    return result;
  };

  const add = async () => {
    const title = text.trim();
    if (!title || adding) return;
    setAdding(true);
    const saved = await change(shown.current, () => taskService.addSubtask(workspaceId, task.id, title));
    if (!live.current) return;
    setAdding(false);
    if (saved) setText("");
    focusOn(".checklist-add input");
  };

  const tick = (item: Subtask) =>
    void change(
      shown.current.map((i) => (i.id === item.id ? { ...i, done: !item.done } : i)),
      () => taskService.updateSubtask(workspaceId, task.id, item.id, { done: !item.done }),
    );

  const rename = (item: Subtask) => {
    const title = editing?.title.replace(/\s+/g, " ").trim();
    if (!title) return;
    setEditing(null);
    focusOn(`[data-subtask="${item.id}"] .checklist-edit`);
    if (title === item.title) return;
    void change(
      shown.current.map((i) => (i.id === item.id ? { ...i, title } : i)),
      () => taskService.updateSubtask(workspaceId, task.id, item.id, { title }),
    );
  };

  const remove = (item: Subtask) => {
    const at = shown.current.findIndex((i) => i.id === item.id);
    const rest = shown.current.filter((i) => i.id !== item.id);
    const next = rest[Math.min(at, rest.length - 1)];
    focusOn(next ? `[data-subtask="${next.id}"] input` : ".checklist-add input");
    void change(rest, () => taskService.deleteSubtask(workspaceId, task.id, item.id));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter" && e.target instanceof HTMLInputElement) e.preventDefault();
  };

  if (!items.length && !canEdit && !error) return null;
  return (
    <div className="checklist" role="group" aria-labelledby={ids.heading} ref={box} onKeyDown={onKeyDown}>
      <h3 id={ids.heading}>
        {tr("Checklist")}
        {items.length > 0 && (
          <span>{tr("{done} of {total} done", { done: localNumber(done), total: localNumber(items.length) })}</span>
        )}
      </h3>
      {items.length > 0 && (
        <ul>
          {items.map((item) => (
            <li key={item.id} data-subtask={item.id} className={item.done ? "done" : undefined}>
              {editing?.id === item.id ? (
                <div className="checklist-row">
                  <input
                    type="text"
                    dir="auto"
                    autoFocus
                    aria-label={tr("Edit “{title}”", { title: item.title })}
                    maxLength={SUBTASK_TITLE_MAX}
                    value={editing.title}
                    onChange={(e) => setEditing({ id: item.id, title: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) rename(item);
                      // Only this edit, not the panel.
                      if (e.key === "Escape") {
                        e.stopPropagation();
                        setEditing(null);
                        focusOn(`[data-subtask="${item.id}"] .checklist-edit`);
                      }
                    }}
                  />
                  <button type="button" className="button" disabled={!editing.title.trim()} onClick={() => rename(item)}>
                    {tr("Save")}
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      setEditing(null);
                      focusOn(`[data-subtask="${item.id}"] .checklist-edit`);
                    }}
                  >
                    {tr("Cancel")}
                  </button>
                </div>
              ) : (
                <>
                  <label>
                    <input type="checkbox" checked={item.done} disabled={!canEdit} onChange={() => tick(item)} />
                    <span dir="auto">{item.title}</span>
                  </label>
                  {canEdit && (
                    <>
                      <button
                        type="button"
                        className="icon-button checklist-edit"
                        aria-label={tr("Edit “{title}”", { title: item.title })}
                        title={tr("Edit")}
                        onClick={() => setEditing({ id: item.id, title: item.title })}
                      >
                        <Icon name="edit" size={15} />
                      </button>
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={tr("Delete “{title}”", { title: item.title })}
                        title={tr("Delete")}
                        onClick={() => remove(item)}
                      >
                        <Icon name="trash" size={15} />
                      </button>
                    </>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit &&
        (items.length >= SUBTASKS_MAX ? (
          <p className="checklist-limit">{tr("A task can have up to 50 subtasks.")}</p>
        ) : (
          <div className="checklist-row checklist-add">
            <label htmlFor={ids.add} className="sr-only">
              {tr("New subtask")}
            </label>
            <input
              id={ids.add}
              type="text"
              // Empty, the hint follows the app's language.
              dir={text ? "auto" : undefined}
              maxLength={SUBTASK_TITLE_MAX}
              placeholder={tr("Add a subtask…")}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) void add();
              }}
            />
            <button type="button" className="button" disabled={adding || !text.trim()} onClick={() => void add()}>
              {adding && <Spinner />}
              {tr("Add")}
            </button>
          </div>
        ))}
      {error && (
        <p className="hub-error" role="alert">
          {tr(error)}
        </p>
      )}
    </div>
  );
}
