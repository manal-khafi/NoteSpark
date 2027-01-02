import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Icon, type IconName } from "../App";
import { localDate, localNumber, t as tr, useI18n } from "../i18n";
import { relativeTime } from "../notificationText";
import * as myDayService from "../services/myDayService";
import * as taskService from "../services/taskService";
import { DoingBadge, DueBadge, PriorityBadge, RepeatBadge, SubtaskBadge, seriesMessage } from "../tasks/taskUi";
import { MY_DAY_SECTIONS } from "../types/myDayTypes";
import type { MyDay, MyDaySection, MyDayTask } from "../types/myDayTypes";
import { useWorkspace, workspaceLabel } from "../WorkspaceHub";
import { Spinner } from "../WorkspacePeople";
import { nothingLeft, withMore, withoutTask } from "./dayState";
import "../myDay.css";

// "My day" for real accounts: my overdue tasks, tasks due today, other tasks in Doing, and recent
// reminders, in all my workspaces whichever is selected (backend/MY_DAY.md). Tasks can be
// completed here; everything else is on the Tasks page, which opens in the task's workspace.
const SECTIONS: Record<MyDaySection, { title: string; empty: string; icon: IconName }> = {
  overdue: { title: "Overdue", empty: "Nothing overdue.", icon: "clock" },
  today: { title: "Due today", empty: "Nothing due today.", icon: "calendar" },
  doing: { title: "Doing", empty: "No other tasks in progress.", icon: "bolt" },
};

export default function MyDayPage({
  onNotify,
  onReadReminder,
}: {
  onNotify: (text: string) => void;
  onReadReminder: (notificationId: number) => void;
}) {
  useI18n();
  const hub = useWorkspace();
  const id = useId();
  const [day, setDay] = useState<MyDay | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState<{ section: MyDaySection; error: string } | null>(null);
  const page = useRef<HTMLDivElement>(null);
  const request = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError("");
    setMore(null);
    try {
      const next = await myDayService.getMyDay(controller.signal);
      if (!controller.signal.aborted) setDay(next);
    } catch (e) {
      if (!controller.signal.aborted) setError(taskService.taskErrorMessage(e));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
    return () => request.current?.abort();
  }, [load]);

  // Left open overnight: a new day loads when the page is looked at again.
  const date = day?.date;
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && date && date !== taskService.localToday()) void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [date, load]);

  const loadMore = async (section: MyDaySection) => {
    const controller = request.current;
    const cursor = day?.[section].nextCursor;
    if (!day || !cursor || !controller) return;
    setMore({ section, error: "" });
    try {
      const next = await myDayService.getMore(section, cursor, day.date, controller.signal);
      if (controller.signal.aborted) return;
      setDay((current) => current && withMore(current, section, next));
      setMore(null);
    } catch (e) {
      if (!controller.signal.aborted) setMore({ section, error: taskService.taskErrorMessage(e) });
    }
  };

  // Gone from the page at once; back in its place, with a message, if the server refuses.
  const complete = async (task: MyDayTask, section: MyDaySection) => {
    if (!day) return;
    const list = day[section].tasks;
    const at = list.findIndex((t) => t.id === task.id);
    const neighbour = list[at + 1] ?? list[at - 1];
    const reminder = day.reminders.filter((r) => r.task.id === task.id);
    setDay((current) => current && withoutTask(current, task.id));
    // The focus goes to the next task, or to the page's title when the section is empty.
    window.setTimeout(() => {
      const next = neighbour && page.current?.querySelector<HTMLElement>(`[data-task="${neighbour.id}"] input`);
      (next || page.current?.querySelector<HTMLElement>("h1"))?.focus();
    }, 0);
    try {
      const { series } = await taskService.setTaskDone(task.workspace.id, task.id, true);
      onNotify([tr("“{title}” completed", { title: task.title }), seriesMessage(series)].filter(Boolean).join(" · "));
      // The next task can belong on this page too.
      if (series) void load();
    } catch (e) {
      setDay((current) => {
        if (!current || current[section].tasks.some((t) => t.id === task.id)) return current;
        const tasks = [...current[section].tasks];
        tasks.splice(Math.min(at, tasks.length), 0, task);
        const reminders = [...current.reminders, ...reminder].sort((a, b) => b.id - a.id);
        return { ...current, [section]: { ...current[section], tasks, total: current[section].total + 1 }, reminders };
      });
      onNotify(tr(taskService.taskErrorMessage(e)));
    }
  };

  const open = (task: MyDayTask) => {
    if (!hub.openWorkspacePage(task.workspace.id, `Tasks:${task.id}`)) onNotify(tr("This workspace is no longer available."));
  };

  const where = (task: MyDayTask) => (
    <>
      <span className="my-day-where" dir="auto">
        <Icon name="users" size={12} />
        {workspaceLabel(task.workspace)}
      </span>
      {(task.sourceNote || task.noteHidden) && (
        <span className="my-day-where" dir="auto">
          <Icon name={task.noteHidden ? "lock" : "note"} size={12} />
          {task.sourceNote ? task.sourceNote.title || tr("Untitled note") : tr("From a note you can’t see")}
        </span>
      )}
    </>
  );

  return (
    <div className="my-day" ref={page}>
      <div className="page-heading">
        <div>
          <h1 tabIndex={-1}>{tr("My day")}</h1>
          <p>
            {localDate(day?.date ?? taskService.localToday(), { weekday: "long", day: "numeric", month: "long" })}
            {" · "}
            {tr("Your tasks from all your workspaces")}
          </p>
        </div>
        <button type="button" className="button" disabled={loading} onClick={() => void load()}>
          {loading ? <Spinner /> : <Icon name="history" size={16} />}
          {tr("Refresh")}
        </button>
      </div>

      {error && (
        <div className="hub-load-error" role="alert">
          <p className="hub-error">{tr(error)}</p>
          <button type="button" className="button" onClick={() => void load()}>
            {tr("Try again")}
          </button>
        </div>
      )}
      {!day && !error && (
        <p className="hub-empty" role="status">
          <Spinner /> {tr("Loading...")}
        </p>
      )}

      {day && nothingLeft(day) && (
        <div className="empty">
          <span className="empty-icon">
            <Icon name="check" size={24} />
          </span>
          <h2>{tr("Nothing left for today")}</h2>
          <p>{tr("No overdue tasks, nothing due today and nothing in progress.")}</p>
        </div>
      )}
      {day &&
        !nothingLeft(day) &&
        MY_DAY_SECTIONS.map((section) => {
          const { tasks, total, nextCursor } = day[section];
          return (
            <section key={section} className={`my-day-section ${section}`} aria-labelledby={`${id}-${section}`}>
              <h2 id={`${id}-${section}`}>
                <Icon name={SECTIONS[section].icon} size={16} />
                {tr(SECTIONS[section].title)} <span>{localNumber(total)}</span>
              </h2>
              {!total && <p className="my-day-empty">{tr(SECTIONS[section].empty)}</p>}
              <ul>
                {tasks.map((task) => (
                  <li key={task.id} data-task={task.id}>
                    <label className="my-day-check">
                      <input
                        type="checkbox"
                        checked={false}
                        disabled={!task.permissions.changeStatus}
                        onChange={() => void complete(task, section)}
                        aria-label={tr("Complete {title}", { title: task.title })}
                      />
                    </label>
                    <button type="button" className="my-day-open" onClick={() => open(task)}>
                      <strong dir="auto">{task.title}</strong>
                      <span className="my-day-meta">
                        <PriorityBadge priority={task.priority} />
                        {section !== "doing" && <DoingBadge task={task} />}
                        <DueBadge task={task} />
                        <RepeatBadge repeat={task.repeat} />
                        <SubtaskBadge subtasks={task.subtasks} />
                        {where(task)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {nextCursor && (
                <button type="button" className="button" disabled={more !== null && !more.error} onClick={() => void loadMore(section)}>
                  {more?.section === section && !more.error && <Spinner />}
                  {tr("Load more")}
                </button>
              )}
              {more?.section === section && more.error && (
                <p className="hub-error" role="alert">
                  {tr(more.error)}
                </p>
              )}
            </section>
          );
        })}

      {day && (
        <section className="my-day-section" aria-labelledby={`${id}-reminders`}>
          <h2 id={`${id}-reminders`}>
            <Icon name="bell" size={16} />
            {tr("Recent reminders")}
          </h2>
          {!day.reminders.length && <p className="my-day-empty">{tr("No reminders in the last 7 days.")}</p>}
          <ul>
            {day.reminders.map((reminder) => (
              <li key={reminder.id}>
                <button
                  type="button"
                  className="my-day-open"
                  onClick={() => {
                    if (!reminder.isRead) onReadReminder(reminder.id);
                    open(reminder.task);
                  }}
                >
                  <strong dir="auto">{reminder.task.title}</strong>
                  <span className="my-day-meta">
                    {!reminder.isRead && <span className="my-day-unread">{tr("Unread")}</span>}
                    <PriorityBadge priority={reminder.task.priority} />
                    <DueBadge task={reminder.task} />
                    <RepeatBadge repeat={reminder.task.repeat} />
                    <SubtaskBadge subtasks={reminder.task.subtasks} />
                    {where(reminder.task)}
                    <span>{relativeTime(reminder.createdAt)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
