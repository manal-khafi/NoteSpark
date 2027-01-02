import { personName } from "../personName";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "../App";
import { ActivityItem } from "../ActivityLog";
import { getLocale, localDate, localNumber, t as tr, useI18n } from "../i18n";
import { relativeTime } from "../notificationText";
import { useWorkspace, workspaceLabel } from "../WorkspaceHub";
import { Spinner } from "../WorkspacePeople";
import TagChip from "../components/TagChip";
import type { ApiError } from "../services/api";
import * as dashboardService from "../services/dashboardService";
import * as notificationService from "../services/notificationService";
import * as taskService from "../services/taskService";
import { DoingBadge, DueBadge, PriorityBadge, RepeatBadge, SubtaskBadge, TaskCreateDialog, TaskPanel, seriesMessage } from "../tasks/taskUi";
import type { Dashboard, DashboardNote, DayCount, Section } from "../types/dashboardTypes";
import { NOTE_TYPE_LABELS, NOTE_TYPES, type NoteType } from "../types/noteTypes";
import type { TaskItem } from "../types/taskTypes";

// The dashboard for real accounts (backend/DASHBOARD.md). One request fills every card; each
// card shows its own loading, empty or error state, so one failing part never blanks the page.
// Cards for sections the server left out (not allowed) are not rendered. The demo keeps its own.

const AWAY_MS = 60_000;
const TYPE_COLORS: Record<NoteType, string> = {
  lecture: "#219ebc",
  team_meeting: "#ffb703",
  study_session: "#8ecae6",
  general: "#fb8500",
};

type Props = {
  onOpenNote: (noteId: number) => void;
  onNewNote: () => void;
  onOpenCalendar: () => void;
  onOpenTasks: () => void;
  onShowTag: (tagId: number) => void;
  onOpenWorkspace: (section: "invitations" | "activity" | "people") => void;
  onInvite: () => void;
  onNotify: (message: string) => void;
};

export default function ServerDashboard(props: Props) {
  useI18n();
  const hub = useWorkspace();
  const workspaceId = hub.space.serverId!;
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState("");
  const [announce, setAnnounce] = useState("");
  const [panelTask, setPanelTask] = useState<number | null>(null);
  const [creatingTask, setCreatingTask] = useState(false);
  const request = useRef<AbortController | null>(null);

  const load = useCallback(
    async (manual = false) => {
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      setLoading(true);
      try {
        const next = await dashboardService.getDashboard(workspaceId, controller.signal);
        if (controller.signal.aborted) return;
        setDashboard(next);
        setFailed("");
        if (manual) setAnnounce(tr("Dashboard updated."));
      } catch (e) {
        if (controller.signal.aborted) return;
        const { status } = (e ?? {}) as Partial<ApiError>;
        setFailed(
          !status
            ? "We couldn’t reach the server. Check your connection and try again."
            : status === 429
              ? "Too many requests. Please wait a moment and try again."
              : "Something went wrong. Please try again.",
        );
        if (manual) setAnnounce(tr("The dashboard couldn’t be updated."));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [workspaceId],
  );

  useEffect(() => {
    void load();
    return () => request.current?.abort();
  }, [load]);

  // Back on the tab after more than a minute away: fresh numbers.
  useEffect(() => {
    let hiddenAt = 0;
    const onChange = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > AWAY_MS) void load();
    };
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, [load]);

  const retry = () => void load(true);
  const s = dashboard?.sections;
  const firstName = hub.user.name.split(" ")[0];
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning, {p0}" : hour < 18 ? "Good afternoon, {p0}" : "Good evening, {p0}";
  const role = hub.space.personal ? tr("Only you · Private") : hub.isOwner ? tr("Owner · Admin") : tr(hub.workspaceRole);
  const isAdmin = !!s?.people;

  return (
    <div className="dash">
      <header className="dash-header">
        <div>
          <div className="date-eyebrow">
            <span />
            {localDate(new Date(), { weekday: "long", year: "numeric", month: "long", day: "numeric" }).toLocaleUpperCase(getLocale())}
          </div>
          <h1>
            {tr(greeting, { p0: firstName })}{" "}
            <span className="greeting-spark" aria-hidden="true">
              <Icon name="spark" size={28} />
            </span>
          </h1>
          <p className="dash-subtitle">
            <span dir="auto">{workspaceLabel(hub.space)}</span> · <span>{role}</span>
          </p>
        </div>
        <button type="button" className="button" onClick={retry} disabled={loading} aria-busy={loading}>
          {loading && dashboard ? <Spinner /> : <Icon name="history" size={16} />}
          {tr("Refresh")}
        </button>
      </header>
      <p className="sr-only" role="status" aria-live="polite">
        {announce}
      </p>

      {failed && (
        <div className="dash-failed" role="alert">
          <p>{tr(failed)}</p>
          <button type="button" className="button" onClick={retry}>
            {tr("Try again")}
          </button>
        </div>
      )}

      <nav className="dash-actions" aria-label={tr("Quick actions")}>
        <button type="button" className="button primary" onClick={props.onNewNote}>
          <Icon name="note" size={16} />
          {tr("New note")}
        </button>
        <button type="button" className="button" onClick={() => setCreatingTask(true)}>
          <Icon name="check" size={16} />
          {tr("New task")}
        </button>
        <button type="button" className="button" onClick={props.onOpenCalendar}>
          <Icon name="calendar" size={16} />
          {tr("Open calendar")}
        </button>
        {isAdmin && (
          <button type="button" className="button" onClick={props.onInvite}>
            <Icon name="users" size={16} />
            {tr("Invite people")}
          </button>
        )}
      </nav>

      {s?.myInvitations && s.myInvitations.status !== "empty" && (
        <Card title="You have invitations" section={s.myInvitations} onRetry={retry} loading={false}>
          {(d) => <MyInvitations invitations={d.invitations} onNotify={props.onNotify} onAnswered={() => void load()} />}
        </Card>
      )}

      <Stats dashboard={dashboard} loading={loading && !dashboard} />

      <div className="dash-grid">
        <div className="dash-main">
          <Card title="My next tasks" section={s?.myTasks} loading={!s} onRetry={retry} action={{ label: "View all tasks", onClick: props.onOpenTasks }}>
            {(d) =>
              d.next.length ? (
                <NextTasks
                  tasks={d.next}
                  workspaceId={workspaceId}
                  onOpen={setPanelTask}
                  onDone={() => void load()}
                  onNotify={props.onNotify}
                  extra={d.counts}
                />
              ) : (
                <Empty text="All caught up! Your next bright idea is waiting." />
              )
            }
          </Card>
          <Card title="Recent notes" section={s?.recentNotes} loading={!s} onRetry={retry} empty="No notes yet. Start with a new note.">
            {(d) => <NoteList notes={d.recent} onOpen={props.onOpenNote} />}
          </Card>
          {s?.recentNotes.status === "ok" && s.recentNotes.data.pinned.length > 0 && (
            <Card title="Pinned notes" section={s.recentNotes} loading={false} onRetry={retry}>
              {(d) => <NoteList notes={d.pinned} onOpen={props.onOpenNote} />}
            </Card>
          )}
          {s?.activity && (
            <Card
              title="Latest activity"
              section={s.activity}
              loading={false}
              onRetry={retry}
              empty="No activity in this workspace yet."
              action={{ label: "Open the activity log", onClick: () => props.onOpenWorkspace("activity") }}
            >
              {(d) => (
                <>
                  <ul className="activity-list dash-activity">
                    {d.latest.map((entry) => (
                      <ActivityItem key={entry.id} entry={entry} />
                    ))}
                  </ul>
                  <DayBars series={d.perDay} title="Activity per day" summaryKey="{p0} events in the last 14 days." unit="events" />
                </>
              )}
            </Card>
          )}
        </div>

        <div className="dash-side">
          <Card title="My tags" section={s?.myTags} loading={!s} onRetry={retry} empty="Tag your notes to see your most used tags here.">
            {(d) => (
              <ul className="dash-tags">
                {d.tags.map((tag) => (
                  <li key={tag.id}>
                    <button
                      type="button"
                      className="dash-tag"
                      onClick={() => props.onShowTag(tag.id)}
                      aria-label={tr("Show notes tagged {p0} ({p1})", { p0: tag.name, p1: localNumber(tag.count) })}
                    >
                      <TagChip tag={tag} />
                      <span className="dash-count">{localNumber(tag.count)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Your notes, by type" section={s?.charts} loading={!s} onRetry={retry}>
            {(d) => <NotesByType counts={d.notesByType} />}
          </Card>
          <Card title="Tasks by status" section={s?.charts} loading={!s} onRetry={retry}>
            {(d) => <TasksByStatus open={d.tasksByStatus.open} completed={d.tasksByStatus.completed} />}
          </Card>
          <Card title="Tasks you completed" section={s?.charts} loading={!s} onRetry={retry}>
            {(d) => (
              <DayBars series={d.tasksCompletedPerDay} title="Tasks completed per day" summaryKey="{p0} tasks completed in the last 14 days." unit="tasks" />
            )}
          </Card>
          {s?.people && (
            <Card title="People" section={s.people} loading={false} onRetry={retry} action={{ label: "Manage people", onClick: () => props.onOpenWorkspace("people") }}>
              {(d) => (
                <div className="dash-people">
                  <dl className="dash-facts">
                    <div>
                      <dt>{tr("Admins")}</dt>
                      <dd>{localNumber(d.admins)}</dd>
                    </div>
                    <div>
                      <dt>{tr("Members")}</dt>
                      <dd>{localNumber(d.members)}</dd>
                    </div>
                    <div>
                      <dt>{tr("Deactivated")}</dt>
                      <dd>{localNumber(d.deactivated)}</dd>
                    </div>
                  </dl>
                  {d.owner && (
                    <p className="dash-muted">
                      {tr("Owner: {p0}", { p0: d.owner.name })}
                    </p>
                  )}
                  {d.teams.length > 0 && (
                    <>
                      <h3>{tr("Teams")}</h3>
                      <ul className="dash-rows">
                        {d.teams.map((team) => (
                          <li key={team.id}>
                            <span dir="auto">{team.name}</span>
                            <span className="dash-count">{tr("{p0} members", { p0: localNumber(team.memberCount) })}</span>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                  <h3>{tr("Newest members")}</h3>
                  <ul className="dash-rows">
                    {d.newest.map((m) => (
                      <li key={m.id}>
                        <span dir="auto">{m.name}</span>
                        <span className="dash-muted">
                          {m.isOwner ? tr("Owner · Admin") : tr(m.role === "admin" ? "Admin" : "Member")} · {localDate(m.joinedAt, { day: "numeric", month: "short" })}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Card>
          )}
          {s?.invitations && (
            <Card
              title="Pending invitations"
              section={s.invitations}
              loading={false}
              onRetry={retry}
              empty="No pending invitations."
              action={{ label: "Open invitations", onClick: () => props.onOpenWorkspace("invitations") }}
            >
              {(d) => (
                <>
                  <p className="dash-muted">
                    {tr("{p0} pending · {p1} expire within 48 hours", { p0: localNumber(d.pending), p1: localNumber(d.expiringSoon) })}
                  </p>
                  <ul className="dash-rows">
                    {d.recent.map((i) => (
                      <li key={i.id}>
                        <span dir="ltr" className="dash-email">
                          {i.email}
                        </span>
                        <span className="dash-muted">
                          {tr(i.role === "admin" ? "Admin" : "Member")}
                          {i.team ? ` · ${i.team.name}` : ""} · {tr("Expires {p0}", { p0: relativeTime(i.expiresAt) })}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </Card>
          )}
        </div>
      </div>

      {creatingTask && (
        <TaskCreateDialog
          workspaceId={workspaceId}
          onClose={() => setCreatingTask(false)}
          onCreated={() => {
            setCreatingTask(false);
            props.onNotify(tr("Task created"));
            void load();
          }}
        />
      )}
      {panelTask !== null && (
        <TaskPanel
          key={panelTask}
          workspaceId={workspaceId}
          taskId={panelTask}
          onClose={() => setPanelTask(null)}
          onChanged={() => void load()}
          onDeleted={() => {
            setPanelTask(null);
            void load();
          }}
          onOpenNote={props.onOpenNote}
          onNotify={props.onNotify}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// A card: its title, then a skeleton, the section's error (with a retry of the whole
// dashboard), an empty message or the content.

function Card<T>({
  title,
  section,
  loading,
  onRetry,
  empty,
  action,
  children,
}: {
  title: string;
  section: Section<T> | undefined;
  loading: boolean;
  onRetry: () => void;
  empty?: string;
  action?: { label: string; onClick: () => void };
  children: (data: T) => ReactNode;
}) {
  const id = useId();
  return (
    <section className="panel dash-card" aria-labelledby={id} aria-busy={loading}>
      <div className="section-title">
        <h2 id={id}>{tr(title)}</h2>
        {action && (
          <button type="button" className="text-button" onClick={action.onClick}>
            {tr(action.label)}
            <Icon name="arrow" size={14} className="dash-arrow" />
          </button>
        )}
      </div>
      {loading || !section ? (
        <div className="dash-skeleton" aria-hidden="true">
          {[90, 70, 80].map((w) => (
            <div key={w} className="skeleton" style={{ width: `${w}%` }} />
          ))}
        </div>
      ) : section.status === "error" ? (
        <div className="dash-error" role="alert">
          <p>{tr(section.message)}</p>
          <button type="button" className="text-button" onClick={onRetry}>
            {tr("Try again")}
          </button>
        </div>
      ) : section.status === "empty" && empty ? (
        <Empty text={empty} />
      ) : (
        children(section.data)
      )}
    </section>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="dash-empty">{tr(text)}</p>;
}

// ---------------------------------------------------------------------------
// Stat cards

function Stats({ dashboard, loading }: { dashboard: Dashboard | null; loading: boolean }) {
  const s = dashboard?.sections;
  const tasks = s?.myTasks.status !== "error" ? s?.myTasks.data.counts : undefined;
  const overview = s?.overview.status !== "error" ? s?.overview.data : undefined;
  const people = s?.people && s.people.status !== "error" ? s.people.data : undefined;
  const invitations = s?.invitations && s.invitations.status !== "error" ? s.invitations.data : undefined;
  const stat = (icon: IconName, color: string, label: string, value: number | undefined, detail?: ReactNode, alert = false) => (
    <div className={`stat-card ${alert ? "dash-alert" : ""}`}>
      <div className="stat-top">
        <span>{tr(label)}</span>
        <span className={`stat-icon ${color}`} aria-hidden="true">
          <Icon name={icon} size={19} />
        </span>
      </div>
      <strong className="stat-value">{loading || value === undefined ? <span className="skeleton dash-stat-skeleton" /> : localNumber(value)}</strong>
      {detail && <div className="stat-detail">{detail}</div>}
    </div>
  );
  const overdue = tasks?.overdue ?? 0;
  return (
    <section className="stats-grid dash-stats" aria-label={tr("At a glance")}>
      {stat("check", "teal", "Open tasks", tasks?.open)}
      {stat(
        "clock",
        "yellow",
        "Overdue",
        tasks?.overdue,
        overdue > 0 ? (
          <span className="stat-orange">
            <Icon name="clock" size={12} /> {tr("Needs attention")}
          </span>
        ) : undefined,
        overdue > 0,
      )}
      {stat("calendar", "blue", "Due today", tasks?.dueToday)}
      {stat("note", "purple", "Notes you can read", overview?.readableNotes)}
      {people && stat("users", "teal", "Members", people.admins + people.members)}
      {invitations && stat("bell", "yellow", "Pending invitations", invitations.pending)}
    </section>
  );
}

// ---------------------------------------------------------------------------
// My next tasks: completing one is optimistic and rolled back on error.

function NextTasks({
  tasks,
  workspaceId,
  onOpen,
  onDone,
  onNotify,
  extra,
}: {
  tasks: TaskItem[];
  workspaceId: number;
  onOpen: (taskId: number) => void;
  onDone: () => void;
  onNotify: (message: string) => void;
  extra: { dueNext7Days: number; completedLast7Days: number; assignedToOthers: number };
}) {
  const [done, setDone] = useState<Set<number>>(new Set());
  const [error, setError] = useState("");
  const complete = async (task: TaskItem) => {
    setError("");
    setDone((d) => new Set(d).add(task.id));
    try {
      const { series } = await taskService.setTaskDone(workspaceId, task.id, true);
      onNotify([tr("Task completed"), seriesMessage(series)].filter(Boolean).join(" · "));
      onDone();
    } catch (e) {
      setDone((d) => {
        const next = new Set(d);
        next.delete(task.id);
        return next;
      });
      setError(taskService.taskErrorMessage(e));
    }
  };
  return (
    <>
      <ul className="dash-tasks">
        {tasks.map((task) => {
          const checked = done.has(task.id);
          return (
            <li key={task.id} className={checked ? "is-done" : ""}>
              <input
                type="checkbox"
                checked={checked}
                disabled={checked || !task.permissions.changeStatus}
                onChange={() => void complete(task)}
                aria-label={tr("Complete {p0}", { p0: task.title })}
              />
              <button type="button" className="dash-task-title" onClick={() => onOpen(task.id)}>
                <span dir="auto">{task.title}</span>
                <span className="dash-task-meta">
                  <PriorityBadge priority={task.priority} />
                  {!checked && <DoingBadge task={task} />}
                  <DueBadge task={task} />
                  <RepeatBadge repeat={task.repeat} />
                  <SubtaskBadge subtasks={task.subtasks} />
                  {task.sourceNote ? (
                    <span className="dash-muted" dir="auto">
                      <Icon name="note" size={11} /> {task.sourceNote.title}
                    </span>
                  ) : task.noteHidden ? (
                    <span className="dash-muted">
                      <Icon name="lock" size={11} /> {tr("From a note you can’t see")}
                    </span>
                  ) : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {error && (
        <p className="hub-error" role="alert">
          {tr(error)}
        </p>
      )}
      <p className="dash-muted dash-task-foot">
        {tr("{p0} due in the next 7 days · {p1} completed this week · {p2} you assigned to others", {
          p0: localNumber(extra.dueNext7Days),
          p1: localNumber(extra.completedLast7Days),
          p2: localNumber(extra.assignedToOthers),
        })}
      </p>
    </>
  );
}

function NoteList({ notes, onOpen }: { notes: DashboardNote[]; onOpen: (noteId: number) => void }) {
  return (
    <ul className="dash-notes">
      {notes.map((note) => (
        <li key={note.id}>
          <button type="button" onClick={() => onOpen(note.id)}>
            <span className="dash-note-title" dir="auto">
              {note.isPinned && (
                <span className="dash-pin" title={tr("Pinned")}>
                  <Icon name="pin" size={12} />
                  <span className="sr-only">{tr("Pinned")}</span>
                </span>
              )}
              {note.title || tr("Untitled note")}
            </span>
            <span className="dash-muted">
              {tr(NOTE_TYPE_LABELS[note.noteType])} · {note.visibility === "team" ? (note.team?.name ?? tr("Team")) : tr("Private")} ·{" "}
              <span dir="auto">{personName(note.author.name, tr)}</span> · {relativeTime(note.updatedAt)}
            </span>
          </button>
          {note.tags.length > 0 && (
            <span className="dash-note-tags">
              {note.tags.map((tag) => (
                <TagChip key={tag.id} tag={tag} />
              ))}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// My invitations: Accept and Decline through the existing by-id routes.

function MyInvitations({
  invitations,
  onNotify,
  onAnswered,
}: {
  invitations: { id: number; workspaceName: string; inviterFirstName: string; expiresAt: string }[];
  onNotify: (message: string) => void;
  onAnswered: () => void;
}) {
  const hub = useWorkspace();
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState("");
  const answer = async (id: number, accept: boolean) => {
    setBusy(id);
    setError("");
    try {
      if (accept) {
        const result = await notificationService.acceptInvitation(id);
        await hub.joinWorkspace(result.workspace, tr("You joined {p0}.", { p0: result.workspace.name }));
        return;
      }
      await notificationService.declineInvitation(id);
      onNotify(tr("Invitation declined."));
      onAnswered();
    } catch (e) {
      const { status } = (e ?? {}) as Partial<ApiError>;
      setError(status === 404 || status === 409 || status === 410 ? "This invitation is no longer available." : "Something went wrong. Please try again.");
      onAnswered();
    } finally {
      setBusy(null);
    }
  };
  return (
    <>
      <ul className="dash-rows dash-invites">
        {invitations.map((i) => (
          <li key={i.id}>
            <span>
              {tr("{p0} invited you to {p1}", { p0: i.inviterFirstName, p1: i.workspaceName })}
              <span className="dash-muted"> · {tr("Expires {p0}", { p0: relativeTime(i.expiresAt) })}</span>
            </span>
            <span className="dash-invite-actions">
              <button type="button" className="button" disabled={busy !== null} onClick={() => void answer(i.id, false)}>
                {tr("Decline")}
              </button>
              <button type="button" className="button primary" disabled={busy !== null} onClick={() => void answer(i.id, true)}>
                {busy === i.id ? <Spinner /> : null}
                {tr("Accept")}
              </button>
            </span>
          </li>
        ))}
      </ul>
      {error && (
        <p className="hub-error" role="alert">
          {tr(error)}
        </p>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Charts: plain CSS, each with a text summary and a data table (hidden unless asked for).

function DataTable({ caption, head, rows, shown }: { caption: string; head: [string, string]; rows: [string, number][]; shown: boolean }) {
  return (
    <table className={shown ? "dash-table" : "sr-only"}>
      <caption>{caption}</caption>
      <thead>
        <tr>
          <th scope="col">{head[0]}</th>
          <th scope="col">{head[1]}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, value]) => (
          <tr key={label}>
            <th scope="row">{label}</th>
            <td>{localNumber(value)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function TableToggle({ shown, onToggle }: { shown: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="text-button dash-table-toggle" aria-expanded={shown} onClick={onToggle}>
      {shown ? tr("Hide the data") : tr("Show as a table")}
    </button>
  );
}

function NotesByType({ counts }: { counts: Record<NoteType, number> }) {
  const [table, setTable] = useState(false);
  const total = NOTE_TYPES.reduce((sum, type) => sum + counts[type], 0);
  let at = 0;
  const stops = NOTE_TYPES.filter((type) => counts[type] > 0).map((type) => {
    const from = (at / total) * 100;
    at += counts[type];
    return `${TYPE_COLORS[type]} ${from}% ${(at / total) * 100}%`;
  });
  const label = (type: NoteType) => tr(NOTE_TYPE_LABELS[type]);
  const top = [...NOTE_TYPES].sort((a, b) => counts[b] - counts[a])[0];
  return (
    <figure className="dash-figure">
      <div className="donut-layout" aria-hidden="true">
        <div className="donut dash-donut" style={{ background: total ? `conic-gradient(${stops.join(", ")})` : "#e3e9ee" }}>
          <div>
            <strong>{localNumber(total)}</strong>
            <span>{tr("notes")}</span>
          </div>
        </div>
        <div className="chart-legend dash-legend">
          {NOTE_TYPES.map((type) => (
            <div key={type}>
              <span className="legend-dot" style={{ background: TYPE_COLORS[type] }} />
              <span>{label(type)}</span>
              <strong>
                {localNumber(counts[type])}
                {total ? ` · ${localNumber(Math.round((counts[type] / total) * 100))}%` : ""}
              </strong>
            </div>
          ))}
        </div>
      </div>
      <figcaption className="dash-summary">
        {total
          ? tr("{p0} notes you can read. Most are {p1} ({p2}).", { p0: localNumber(total), p1: label(top), p2: localNumber(counts[top]) })
          : tr("No notes yet.")}
      </figcaption>
      <TableToggle shown={table} onToggle={() => setTable((v) => !v)} />
      <DataTable caption={tr("Your notes, by type")} head={[tr("Type"), tr("Notes")]} rows={NOTE_TYPES.map((type) => [label(type), counts[type]])} shown={table} />
    </figure>
  );
}

function TasksByStatus({ open, completed }: { open: number; completed: number }) {
  const [table, setTable] = useState(false);
  const max = Math.max(open, completed, 1);
  const rows: [string, number, string][] = [
    [tr("Open"), open, "open"],
    [tr("Completed"), completed, "completed"],
  ];
  return (
    <figure className="dash-figure">
      <div className="dash-hbars" aria-hidden="true">
        {rows.map(([label, value, kind]) => (
          <div key={kind} className="dash-hbar">
            <span>{label}</span>
            <span className="dash-hbar-track">
              <span className={`dash-hbar-fill ${kind}`} style={{ inlineSize: `${(value / max) * 100}%` }} />
            </span>
            <strong>{localNumber(value)}</strong>
          </div>
        ))}
      </div>
      <figcaption className="dash-summary">
        {tr("{p0} open and {p1} completed tasks you can see.", { p0: localNumber(open), p1: localNumber(completed) })}
      </figcaption>
      <TableToggle shown={table} onToggle={() => setTable((v) => !v)} />
      <DataTable caption={tr("Tasks by status")} head={[tr("Status"), tr("Tasks")]} rows={rows.map(([label, value]) => [label, value])} shown={table} />
    </figure>
  );
}

// 14 days, oldest first. Flex follows the page direction, so in Arabic time runs right to left.
function DayBars({ series, title, summaryKey, unit }: { series: DayCount[]; title: string; summaryKey: string; unit: "tasks" | "events" }) {
  const [table, setTable] = useState(false);
  const max = Math.max(1, ...series.map((d) => d.count));
  const total = series.reduce((sum, d) => sum + d.count, 0);
  const busiest = series.reduce((best, d) => (d.count > best.count ? d : best), series[0]);
  const dayName = (date: string) => localDate(date, { day: "numeric", month: "short" });
  return (
    <figure className="dash-figure">
      <div className="dash-bars" aria-hidden="true">
        {series.map((d, i) => (
          <div key={d.date} className="dash-bar" title={`${dayName(d.date)}: ${localNumber(d.count)}`}>
            <span className="dash-bar-value">{d.count ? localNumber(d.count) : ""}</span>
            <span className={`dash-bar-fill ${d.count ? "" : "zero"}`} style={{ blockSize: `${(d.count / max) * 100}%` }} />
            <span className="dash-bar-label">{i % 2 === 1 || i === series.length - 1 ? localDate(d.date, { day: "numeric" }) : ""}</span>
          </div>
        ))}
      </div>
      <figcaption className="dash-summary">
        {tr(summaryKey, { p0: localNumber(total) })}
        {total > 0 && ` ${tr("The busiest day was {p0} ({p1}).", { p0: dayName(busiest.date), p1: localNumber(busiest.count) })}`}
      </figcaption>
      <TableToggle shown={table} onToggle={() => setTable((v) => !v)} />
      <DataTable caption={tr(title)} head={[tr("Day"), tr(unit === "tasks" ? "Tasks" : "Events")]} rows={series.map((d) => [dayName(d.date), d.count])} shown={table} />
    </figure>
  );
}
