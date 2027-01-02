import { TwoFactorLinkPage, TwoFactorLogin } from "./TwoFactorAuth";
import { twoFactorLink } from "./twoFactorLink";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import AuthFlow from "./AuthFlow";
import Settings from "./Settings";
import { LanguageSelector, getLocale, localDate, localNumber, t as tr, useI18n } from "./i18n";
import { canViewNote } from "./workspaceAccess";
import WorkspacePeople from "./WorkspacePeople";
import WorkspaceInvitations from "./WorkspaceInvitations";
import { ServerInvitation } from "./InvitationPage";
import { NotificationBell, ServerNotificationsPage, useNotificationFeed } from "./NotificationCenter";
import { WorkspaceActivity } from "./ActivityLog";
import TagManager from "./TagManager";
import ServerNotes from "./notes/ServerNotes";
import ServerTasks from "./tasks/ServerTasks";
import ServerCalendar from "./calendar/ServerCalendar";
import ServerDashboard from "./dashboard/ServerDashboard";
import MyDayPage from "./myDay/MyDayPage";
import WorkspaceHub, {
  useWorkspace,
  useScopedState,
  WorkspaceSwitcher,
  TeamScope,
  WorkspaceAdmin,
  InvitationNotifications,
  workspaceLabel,
} from "./WorkspaceHub";

export type IconName =
  | "grid"
  | "note"
  | "check"
  | "calendar"
  | "tag"
  | "bell"
  | "users"
  | "history"
  | "search"
  | "chevron"
  | "plus"
  | "arrow"
  | "spark"
  | "clock"
  | "pin"
  | "more"
  | "close"
  | "menu"
  | "logout"
  | "filter"
  | "list"
  | "trash"
  | "archive"
  | "lock"
  | "bolt"
  | "edit"
  | "repeat"
  | "priorityHigh"
  | "priorityMedium"
  | "priorityLow"
  | "export"
  | "settings";
export function Icon({
  name,
  size = 20,
  ...props
}: {
  name: IconName;
  size?: number;
  className?: string;
}) {
  const paths: Record<IconName, ReactNode> = {
    edit: <path d="m4 20 1-5L16 4l4 4L9 19zM13 7l4 4" />,
    repeat: <path d="m17 2 4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3" />,
    priorityHigh: <path d="m6 12 6-6 6 6M6 19l6-6 6 6" />,
    priorityMedium: <path d="M5 9h14M5 15h14" />,
    priorityLow: <path d="m6 9 6 6 6-6" />,
    settings: (
      <>
        <path d="m9 3-1 3-3 1-2 3 2 2-1 3 3 2 3-1 2 3 3-1 1-3 3-1 1-3-2-2 1-3-3-2-3 1-2-3Z" />
        <circle cx="12" cy="12" r="3" />
      </>
    ),
    grid: (
      <>
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </>
    ),
    export: (
      <>
        <path d="M12 3v12m-4-4 4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
      </>
    ),
    note: (
      <>
        <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
        <path d="M14 3v6h6M8 13h8M8 17h5" />
      </>
    ),
    check: (
      <>
        <rect x="3" y="3" width="18" height="18" rx="5" />
        <path d="m7.5 12 3 3 6-6" />
      </>
    ),
    calendar: (
      <>
        <rect x="3" y="5" width="18" height="16" rx="3" />
        <path d="M7 3v4M17 3v4M3 11h18M8 15h1m6 0h1m-8 3h1" />
      </>
    ),
    tag: (
      <>
        <path d="m20 13-7 7a2 2 0 0 1-3 0l-7-7V3h10l7 7a2 2 0 0 1 0 3Z" />
        <circle cx="7.5" cy="7.5" r="1" />
      </>
    ),
    bell: (
      <>
        <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />
      </>
    ),
    users: (
      <>
        <circle cx="9" cy="8" r="3" />
        <path d="M3 21v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6m2 4a5 5 0 0 1 3 4v2" />
      </>
    ),
    history: (
      <>
        <path d="M3 11a9 9 0 1 1 2 7M3 4v7h7M12 7v5l3 2" />
      </>
    ),
    search: (
      <>
        <circle cx="10.5" cy="10.5" r="6.5" />
        <path d="m16 16 5 5" />
      </>
    ),
    chevron: <path d="m9 5 7 7-7 7" />,
    plus: <path d="M12 5v14M5 12h14" />,
    arrow: <path d="M4 12h16m-6-6 6 6-6 6" />,
    spark: (
      <>
        <path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5Z" />
        <path d="m20 2 .5 1.5L22 4l-1.5.5L20 6l-.5-1.5L18 4l1.5-.5Z" />
      </>
    ),
    clock: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ),
    pin: (
      <>
        <path d="m15 3 6 6-4 1-4 5-4-4 5-4zM9 11l-3 3 4 4 3-3M8 16l-5 5" />
      </>
    ),
    more: (
      <>
        <circle cx="5" cy="12" r="1" />
        <circle cx="12" cy="12" r="1" />
        <circle cx="19" cy="12" r="1" />
      </>
    ),
    close: <path d="m6 6 12 12M6 18 18 6" />,
    menu: <path d="M4 6h16M4 12h16M4 18h16" />,
    logout: (
      <>
        <path d="M9 3H4v18h5M9 12h12m-5-5 5 5-5 5" />
      </>
    ),
    filter: (
      <>
        <path d="M4 6h16M7 12h10M10 18h4" />
        <circle cx="8" cy="6" r="2" fill="currentColor" />
        <circle cx="15" cy="12" r="2" fill="currentColor" />
      </>
    ),
    list: (
      <>
        <path d="M8 6h13M8 12h13M8 18h13M3 6h.1M3 12h.1M3 18h.1" />
      </>
    ),
    trash: (
      <>
        <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7" />
      </>
    ),
    archive: (
      <>
        <rect x="3" y="3" width="18" height="5" rx="1" />
        <path d="M5 8v13h14V8M9 12h6" />
      </>
    ),
    lock: (
      <>
        <rect x="5" y="10" width="14" height="11" rx="2" />
        <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" />
      </>
    ),
    bolt: <path d="m13 2-9 12h7l-1 8 10-13h-7z" />,
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      {paths[name]}
    </svg>
  );
}

type NoteType = "Lecture" | "Team Meeting" | "Study Session" | "General";
export type Note = {
  author?: string;
  teamId?: string;
  id: number;
  title: string;
  type: NoteType;
  date: string;
  raw: string;
  tags: string[];
  pinned: boolean;
  shared: boolean;
  archived: boolean;
  bullets: string[];
  takeaways: string[];
};
export type Task = {
  id: number;
  title: string;
  description: string;
  due: string;
  done: boolean;
  assignee: string;
  creator: string;
  noteId: number;
};
export type Notice = {
  noteId?: number;
  id: number;
  title: string;
  description: string;
  icon: IconName;
  read: boolean;
  time: string;
};
const TODAY = "2026-03-18";
const initialNotes: Note[] = [
  {
    id: 1,
    title: "Product strategy & Q2 roadmap",
    type: "Team Meeting",
    date: TODAY,
    raw: "Discussed our Q2 priorities and the product roadmap. Focus on improving the onboarding experience, launching collaborative workspaces, and making search faster. Maya will share the research findings by Friday. We should prioritize the onboarding redesign before starting the integrations work.",
    tags: ["Product", "Planning"],
    pinned: true,
    shared: true,
    archived: false,
    bullets: [
      "Prioritize a simpler, more intuitive onboarding experience.",
      "Launch collaborative workspaces for growing teams.",
      "Improve search performance and relevance.",
    ],
    takeaways: [
      "Onboarding is the highest-impact priority for Q2.",
      "Align the roadmap with findings from customer research.",
    ],
  },
  {
    id: 2,
    title: "Cognitive psychology: Memory",
    type: "Lecture",
    date: "2026-03-17",
    raw: "Today we explored how the brain encodes, stores, and retrieves information. Working memory has limited capacity. Spaced repetition improves long-term retention. The retrieval practice effect shows testing yourself is better than re-reading. Read chapter 6 before next class.",
    tags: ["Psychology", "Learning"],
    pinned: true,
    shared: false,
    archived: false,
    bullets: [
      "Memory involves encoding, storage, and retrieval.",
      "Working memory can hold a limited amount of information.",
      "Spaced repetition strengthens long-term retention.",
    ],
    takeaways: [
      "Test yourself instead of simply re-reading.",
      "Space study sessions across several days.",
    ],
  },
  {
    id: 3,
    title: "Weekly design team sync",
    type: "Team Meeting",
    date: "2026-03-17",
    raw: "Reviewed the latest dashboard concepts and shared feedback on the navigation. Agreed on a simplified sidebar. The new component library is almost ready for review. Alex to finalize the mobile navigation by Thursday.",
    tags: ["Design", "Team"],
    pinned: false,
    shared: true,
    archived: false,
    bullets: [
      "Reviewed dashboard concepts and navigation.",
      "Agreed to simplify the sidebar.",
      "Component library is ready for team review.",
    ],
    takeaways: ["Keep the navigation focused on primary workflows."],
  },
  {
    id: 4,
    title: "Research methods: Exam prep",
    type: "Study Session",
    date: "2026-03-16",
    raw: "Review qualitative vs quantitative methods. Understand sampling bias and the difference between correlation and causation. Practice interpreting confidence intervals with the study group on Friday.",
    tags: ["Learning", "Research"],
    pinned: false,
    shared: false,
    archived: false,
    bullets: [
      "Compare qualitative and quantitative research.",
      "Review sampling bias and confidence intervals.",
    ],
    takeaways: ["Correlation does not imply causation."],
  },
  {
    id: 5,
    title: "Ideas worth coming back to",
    type: "General",
    date: "2026-03-15",
    raw: "A space for the little ideas: a weekly learning digest, a better way to connect notes across projects, and a reading list we can share with the team.",
    tags: ["Ideas"],
    pinned: false,
    shared: false,
    archived: false,
    bullets: [
      "Create a weekly learning digest.",
      "Explore connections between notes and projects.",
    ],
    takeaways: ["Make room for small ideas to grow."],
  },
  {
    id: 6,
    title: "Customer discovery insights",
    type: "Team Meeting",
    date: "2026-03-13",
    raw: "Five customer interviews completed this week. People want fewer clicks to find their notes. Three customers asked for a shared team space. Search and organization were the most important features.",
    tags: ["Product", "Research"],
    pinned: false,
    shared: true,
    archived: false,
    bullets: [
      "Completed five customer interviews.",
      "Search and organization are the top priorities.",
    ],
    takeaways: ["Build around how people retrieve information."],
  },
];
const initialTasks: Task[] = [
  {
    id: 1,
    title: "Share customer research findings",
    description:
      "Summarize the five customer interviews and share the key patterns with the product team.",
    due: "2026-03-17",
    done: false,
    assignee: "Maya Chen",
    creator: "Alex Morgan",
    noteId: 1,
  },
  {
    id: 2,
    title: "Finalize mobile navigation",
    description: "Incorporate feedback from the weekly design sync and prepare the mobile handoff.",
    due: TODAY,
    done: false,
    assignee: "Alex Morgan",
    creator: "Maya Chen",
    noteId: 3,
  },
  {
    id: 3,
    title: "Read chapter 6: Long-term memory",
    description: "Read chapter 6 and write down three questions for the next lecture.",
    due: "2026-03-19",
    done: false,
    assignee: "Alex Morgan",
    creator: "Alex Morgan",
    noteId: 2,
  },
  {
    id: 4,
    title: "Prepare Q2 roadmap draft",
    description: "Turn the agreed priorities into a first-pass timeline.",
    due: "2026-03-20",
    done: false,
    assignee: "Jordan Lee",
    creator: "Alex Morgan",
    noteId: 1,
  },
  {
    id: 5,
    title: "Review dashboard wireframes",
    description: "Review the updated dashboard layout and leave comments.",
    due: TODAY,
    done: true,
    assignee: "Alex Morgan",
    creator: "Maya Chen",
    noteId: 3,
  },
  {
    id: 6,
    title: "Organize research references",
    description: "Collect papers and articles in the shared reading list.",
    due: "2026-03-17",
    done: true,
    assignee: "Alex Morgan",
    creator: "Alex Morgan",
    noteId: 4,
  },
  {
    id: 7,
    title: "Study group: practice questions",
    description: "Work through the research methods practice exam together.",
    due: "2026-03-21",
    done: false,
    assignee: "Alex Morgan",
    creator: "Alex Morgan",
    noteId: 4,
  },
  {
    id: 8,
    title: "Share discovery notes with team",
    description: "Post the interview summary in the team workspace.",
    due: "2026-03-16",
    done: true,
    assignee: "Maya Chen",
    creator: "Alex Morgan",
    noteId: 6,
  },
];
const initialNotices: Notice[] = [
  {
    id: 1,
    title: "Your notes, a little clearer",
    description: "AI summary for “Product strategy & Q2 roadmap” is ready.",
    icon: "spark",
    read: false,
    time: "12 minutes ago",
  },
  {
    id: 2,
    title: "A task has your name on it",
    description: "Maya assigned you “Finalize mobile navigation”.",
    icon: "check",
    read: false,
    time: "35 minutes ago",
  },
  {
    id: 3,
    title: "A little heads-up for tomorrow",
    description: "“Read chapter 6: Long-term memory” is due tomorrow.",
    icon: "clock",
    read: false,
    time: "1 hour ago",
  },
  {
    id: 4,
    title: "Your team is making progress",
    description: "Jordan updated “Weekly design team sync”.",
    icon: "users",
    read: true,
    time: "2 hours ago",
  },
];
const typeStyles: Record<NoteType, string> = {
  Lecture: "purple",
  "Team Meeting": "blue",
  "Study Session": "green",
  General: "gray",
};
const allTypes: NoteType[] = ["Lecture", "Team Meeting", "Study Session", "General"];
const formatDate = (
  date: string,
  options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" },
) => new Date(date + "T12:00:00").toLocaleDateString(getLocale(), options);
const dateKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const initials = (name: string) =>
  name
    .split(" ")
    .map((n) => n[0])
    .join("");
function Button({
  children,
  onClick,
  variant = "secondary",
  className = "",
  disabled = false,
  type = "button",
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: string;
  className?: string;
  disabled?: boolean;
  type?: "button" | "submit";
}) {
  return (
    <button
      type={type}
      className={`button ${variant} ${className}`}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  );
}
function Select({
  value,
  onChange,
  children,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  children: ReactNode;
  label: string;
}) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {children}
    </select>
  );
}
function Empty({
  title = "A little space for what’s next",
  description = "Try adjusting your filters, or create something new.",
}: {
  title?: string;
  description?: string;
}) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Icon name="note" size={28} />
      </span>
      <h3>{tr(title)}</h3>
      <p>{tr(description)}</p>
    </div>
  );
}

export default function App() {
  useI18n();
  return (
    <WorkspaceHub seedNotes={initialNotes} seedTasks={initialTasks} seedNotices={initialNotices}>
      <WorkspaceApp />
      <ServerInvitation />
    </WorkspaceHub>
  );
}

function WorkspaceApp() {
  const hub = useWorkspace();
  const { user, space, team, role, authMode } = hub;
  const personal = space.personal;
  const [allNotes, setNotes] = useScopedState("notes");
  const [allTasks, setTasks] = useScopedState("tasks");
  const [allNotices, setNotices] = useScopedState("notices");
  const [tags, setTags] = useScopedState("tags");
  const [audit, setAudit] = useScopedState("audit");
  const notes = useMemo(
    () => allNotes.filter((n) => canViewNote(n, user.email, personal, team)),
    [allNotes, personal, team, user.email],
  );
  const tasks = useMemo(
    () =>
      allTasks.filter(
        (t) =>
          notes.some((n) => n.id === t.noteId) && (role !== "Member" || t.assignee === user.name),
      ),
    [allTasks, notes, role, user.name],
  );
  const notices = allNotices.filter((n) => !n.noteId || notes.some((note) => note.id === n.noteId));
  const members = personal
    ? [{ ...user, role: "Admin", active: true }]
    : space.members.filter(
        (m) => m.active && (team ? team.members.includes(m.email) : m.email === user.email),
      );

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        document.querySelector<HTMLInputElement>('[data-global-search]')?.focus();
      }
      if (event.key === "Escape") {
        setDrawer(false);
        setUserMenu(false);
        setSelectedTask(null);
        setConfirm(null);
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, []);
  const [page, setPage] = useState("Dashboard");
  const [drawer, setDrawer] = useState(false);
  const [search, setSearch] = useState("");
  const [toast, setToast] = useState("");
  const [selectedNote, setSelectedNote] = useState<number | null>(null);
  const [selectedTask, setSelectedTask] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<{ text: string; action: () => void } | null>(null);
  const [userMenu, setUserMenu] = useState(false);
  const [filterType, setFilterType] = useState("All types");
  const [filterTag, setFilterTag] = useState("All tags");
  const [dateRange, setDateRange] = useState("This month");
  const [view, setView] = useState("grid");
  const [archiveFilter, setArchiveFilter] = useState("Active notes");
  const [taskFilter, setTaskFilter] = useState("All tasks");
  const [assigneeFilter, setAssigneeFilter] = useState("Everyone");
  const [noteFilter, setNoteFilter] = useState("All notes");
  const [dueFilter, setDueFilter] = useState("Any date");
  const [noteTaskFilter, setNoteTaskFilter] = useState("Any task status");
  const [newTag, setNewTag] = useState("");
  const [editingTag, setEditingTag] = useState<string | null>(null);
  const [auditSearch, setAuditSearch] = useState("");
  const [auditType, setAuditType] = useState("All actions");
  const { permissions } = hub;
  // Real accounts: notifications from the server (the demo keeps its demo notifications).
  const feed = useNotificationFeed(hub.serverSession);
  const [focusInvitations, setFocusInvitations] = useState(false);
  const [openServerTask, setOpenServerTask] = useState<number | null>(null);
  const [openServerNote, setOpenServerNote] = useState<number | null>(null);
  const clearOpenServerTask = useCallback(() => setOpenServerTask(null), []);
  // The comment to show in that task or note (from a mention).
  const [openServerComment, setOpenServerComment] = useState<number | null>(null);
  // A page asked for before a workspace switch (from a notification), once it is allowed.
  const { pendingPage, clearPendingPage } = hub;
  useEffect(() => {
    if (!pendingPage) return;
    if (pendingPage === "Workspace" && !permissions.people) return;
    // "Tasks:<id>" or "Notes:<id>", and ":<comment id>": that task's panel or that note (from a
    // notification), at that comment.
    const item = /^(Tasks|Notes):(\d+)(?::(\d+))?$/.exec(pendingPage);
    if (item) {
      (item[1] === "Tasks" ? setOpenServerTask : setOpenServerNote)(Number(item[2]));
      setOpenServerComment(item[3] ? Number(item[3]) : null);
    }
    setPage(item ? item[1] : pendingPage);
    setSelectedNote(null);
    clearPendingPage();
  }, [pendingPage, permissions.people, clearPendingPage]);
  useEffect(() => {
    if (
      (page === "Workspace" && !permissions.people) ||
      (page === "Audit Log" && (!permissions.auditLog || hub.serverSession)) ||
      (page === "My day" && !hub.serverSession)
    )
      setPage("Dashboard");
  }, [permissions.people, permissions.auditLog, page, hub.serverSession]);
  // One timer: an older message must not take a newer one away. Longer messages stay longer.
  const toastTimer = useRef(0);
  const notify = (message: string) => {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), Math.max(4000, message.length * 90));
  };
  // A message from before a workspace switch (which remounts this screen), shown once.
  useEffect(() => {
    if (!hub.notice) return;
    notify(hub.notice);
    hub.clearNotice();
  }, []);
  const log = (action: string, type: string, item: string) => {
    const relatedNote =
      notes.find((n) => n.title === item) ||
      notes.find((n) => n.id === tasks.find((t) => t.title === item)?.noteId) ||
      notes.find(
        (n) => n.id === selectedNote || n.id === tasks.find((t) => t.id === selectedTask)?.noteId,
      );
    setAudit((a) => [
      {
        user: user.name,
        action,
        type,
        item: relatedNote && !relatedNote.shared ? "Private item" : item,
        date: new Date().toISOString(),
      },
      ...a,
    ]);
  };
  const navigate = (next: string) => {
    setPage(next);
    setFocusInvitations(false);
    setSelectedNote(null);
    setDrawer(false);
    setSearch("");
  };
  // Real accounts: "New note" opens the server notes editor (the demo creates a local note).
  const [startServerNote, setStartServerNote] = useState(false);
  // A new note's day, when it comes from the calendar.
  const [startServerNoteDate, setStartServerNoteDate] = useState<string | null>(null);
  const clearStartServerNote = useCallback(() => {
    setStartServerNote(false);
    setStartServerNoteDate(null);
  }, []);
  const newServerNoteOn = useCallback((day: string) => {
    setStartServerNoteDate(day);
    setStartServerNote(true);
    setPage("Notes");
  }, []);
  // Real accounts: a note opened from a task, and a task opened from a notification.
  const clearOpenServerNote = useCallback(() => setOpenServerNote(null), []);
  const openNoteFromTask = useCallback((noteId: number) => {
    setOpenServerNote(noteId);
    setOpenServerComment(null);
    setPage("Notes");
  }, []);
  // Real accounts, from the dashboard: the Notes page filtered by one of my tags, and a section
  // of the Workspace page (scrolled to and focused), optionally with the invite dialog open.
  const [showServerTag, setShowServerTag] = useState<number | null>(null);
  const clearShowServerTag = useCallback(() => setShowServerTag(null), []);
  const [workspaceFocus, setWorkspaceFocus] = useState<"invitations" | "activity" | "people" | null>(null);
  const [startInvite, setStartInvite] = useState(false);
  useEffect(() => {
    if (page !== "Workspace" || !workspaceFocus) return;
    const frame = window.requestAnimationFrame(() => {
      const target = document.getElementById(`workspace-${workspaceFocus}`);
      target?.scrollIntoView({ block: "start" });
      target?.focus({ preventScroll: true });
      setWorkspaceFocus(null);
      setStartInvite(false);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [page, workspaceFocus]);
  const newNote = (date = TODAY) => {
    if (hub.serverSession) {
      setPage("Notes");
      setSelectedNote(null);
      setDrawer(false);
      setStartServerNote(true);
      return;
    }
    const note: Note = {
      id: Date.now(),
      author: user.email,
      teamId: team?.id,
      title: "",
      type: "General",
      date,
      raw: "",
      tags: [],
      pinned: false,
      shared: false,
      archived: false,
      bullets: [],
      takeaways: [],
    };
    setNotes((n) => [note, ...n]);
    setSelectedNote(note.id);
    setPage("Notes");
    setDrawer(false);
  };
  const openNote = (id: number) => {
    setSelectedNote(id);
    setPage("Notes");
    setSelectedTask(null);
  };
  const toggleTask = (id: number) => {
    setTasks((ts) => ts.map((t) => (t.id === id ? { ...t, done: !t.done } : t)));
    const task = tasks.find((t) => t.id === id);
    if (task) {
      notify(task.done ? "Task reopened" : "Nice work! Task completed.");
      log(task.done ? "Reopened" : "Completed", "Task", task.title);
    }
  };
  const visibleNotes = useMemo(
    () =>
      notes
        .filter((n) => {
          const matchSearch = `${n.title} ${n.raw} ${n.tags.join(" ")}`
            .toLowerCase()
            .includes(search.toLowerCase());
          const dateMatch =
            dateRange === "All time" ||
            (dateRange === "This week"
              ? n.date >= "2026-03-16" && n.date <= "2026-03-22"
              : n.date.startsWith("2026-03"));
          const linked = tasks.filter((t) => t.noteId === n.id);
          return (
            matchSearch &&
            (filterType === "All types" || n.type === filterType) &&
            (filterTag === "All tags" || n.tags.includes(filterTag)) &&
            dateMatch &&
            (page !== "Notes"
              ? !n.archived
              : archiveFilter === "All notes" || n.archived === (archiveFilter === "Archived")) &&
            (noteTaskFilter === "Any task status" ||
              linked.some((t) => t.done === (noteTaskFilter === "Completed tasks")))
          );
        })
        .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.date.localeCompare(a.date)),
    [notes, search, filterType, filterTag, dateRange, archiveFilter, page, noteTaskFilter, tasks],
  );
  const openTasks = tasks.filter((t) => !t.done && (role !== "Member" || t.assignee === user.name));
  const doneTasks = tasks.filter((t) => t.done);
  const unread = hub.serverSession
    ? feed.count
    : notices.filter((n) => !n.read).length +
    hub.invitations.filter(
      (i) => i.email === user.email && i.status === "pending" && i.expires > Date.now(),
    ).length;
  const selected = notes.find((n) => n.id === selectedNote);
  const activeTask = tasks.find((t) => t.id === selectedTask);
  const nav: { name: string; icon: IconName; count?: number }[] = [
    { name: "Dashboard", icon: "grid" },
    // Real accounts only: my tasks of all my workspaces.
    ...(hub.serverSession ? [{ name: "My day", icon: "clock" as const }] : []),
    { name: "Notes", icon: "note", count: notes.filter((n) => !n.archived).length },
    { name: "Tasks", icon: "check", count: openTasks.length },
    { name: "Calendar", icon: "calendar" },
    { name: "Tags", icon: "tag" },
    { name: "Notifications", icon: "bell", count: unread },
  ];

  const noteCard = (note: Note, compact = false) => (
    <article
      key={note.id}
      className={`note-card ${compact ? "compact" : ""} ${view === "list" && page === "Notes" ? "list-card" : ""}`}
      onClick={() => openNote(note.id)}
      onKeyDown={(e) => {
        if (e.key === "Enter") openNote(note.id);
      }}
      tabIndex={0}
      role="button"
      aria-label={tr("Open {p0}", { p0: note.title || tr("Untitled note") })}
    >
      <div className="note-card-top">
        <span className={`type-label ${typeStyles[note.type]}`}>
          <Icon
            name={
              note.type === "Team Meeting"
                ? "users"
                : note.type === "Lecture"
                  ? "note"
                  : note.type === "Study Session"
                    ? "bolt"
                    : "note"
            }
            size={13}
          />
          {tr(note.type)}
        </span>
        <button
          className={`icon-button pin-button ${note.pinned ? "is-pinned" : ""}`}
          aria-label={note.pinned ? tr("Unpin note") : tr("Pin note")}
          onClick={(e) => {
            e.stopPropagation();
            setNotes((ns) => ns.map((n) => (n.id === note.id ? { ...n, pinned: !n.pinned } : n)));
          }}
        >
          <Icon name={note.pinned ? "pin" : "more"} size={16} />
        </button>
      </div>
      <h3 dir="auto">{note.title || tr("Untitled note")}</h3>
      <p dir="auto">{note.raw || tr("A fresh page for your next big thought.")}</p>
      <div className="tag-row">
        {note.tags.map((tag) => (
          <span dir="auto" className="tag" key={tag}>
            {tag}
          </span>
        ))}
      </div>
      <div className="note-card-footer">
        <span>
          <Icon name="clock" size={13} />
          {formatDate(note.date)}
        </span>
        <span>
          {note.shared ? (
            <>
              <span className="tiny-avatar">{tr("MC")}</span>
              <span className="tiny-avatar second">{tr("JL")}</span>
              <span className="shared-label">{tr("Shared")}</span>
            </>
          ) : (
            <>
              <Icon name="lock" size={12} />
              {tr("Private")}
            </>
          )}
        </span>
      </div>
    </article>
  );
  const taskRow = (task: Task) => (
    <div className={`task-row ${task.done ? "completed" : ""}`} key={task.id}>
      <button
        className={`checkbox ${task.done ? "checked" : ""}`}
        aria-label={tr(task.done ? "Reopen {title}" : "Complete {title}", { title: task.title })}
        onClick={() => toggleTask(task.id)}
      >
        {task.done && <Icon name="check" size={17} />}
      </button>
      <button className="task-main" onClick={() => setSelectedTask(task.id)}>
        <strong dir="auto">{task.title}</strong>
        <span dir="auto">{notes.find((n) => n.id === task.noteId)?.title || tr("Untitled note")}</span>
      </button>
      <span
        className={`due-label ${task.done ? "" : task.due < TODAY ? "overdue" : task.due === TODAY ? "today-due" : ""}`}
      >
        {!task.done && task.due < TODAY && <Icon name="clock" size={12} />}{" "}
        {task.due === TODAY
          ? tr("Today")
          : task.due === "2026-03-19"
            ? tr("Tomorrow")
            : formatDate(task.due)}
      </span>
      <span
        className={`avatar small ${task.assignee === "Maya Chen" ? "peach" : task.assignee === "Jordan Lee" ? "lavender" : ""}`}
        title={task.assignee}
      >
        {initials(task.assignee)}
      </span>
    </div>
  );
  const filters = (
    <>
      <Select label={tr("Filter by note type")} value={filterType} onChange={setFilterType}>
        <option value="All types">{tr("All types")}</option>
        {allTypes.map((t) => (
          <option key={t} value={t}>
            {tr(t)}
          </option>
        ))}
      </Select>
      <Select label={tr("Filter by tag")} value={filterTag} onChange={setFilterTag}>
        <option value="All tags">{tr("All tags")}</option>
        {tags.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </Select>
      <Select label={tr("Filter by date range")} value={dateRange} onChange={setDateRange}>
        <option value="This month">{tr("This month")}</option>
        <option value="This week">{tr("This week")}</option>
        <option value="All time">{tr("All time")}</option>
      </Select>
    </>
  );

  if (authMode)
    return (
      <div className="auth-page">
        <div className="auth-story">
          <Brand />
          <div>
            <span className="eyebrow">{tr("A LITTLE CLARITY GOES A LONG WAY")}</span>
            <h1>
              {tr("Big thoughts.")}
              <br />
              {tr("Clear next steps.")}
            </h1>
            <p>
              {tr("Your lectures, meetings, and lightbulb moments.")}
              <br />
              {tr("All connected. All a little more organized.")}
            </p>
            <div className="auth-graphic">
              <Icon name="note" size={48} />
              <Icon name="arrow" size={30} />
              <Icon name="spark" size={48} />
              <Icon name="arrow" size={30} />
              <Icon name="check" size={48} />
            </div>
          </div>
          <small>{tr("More clarity. Less mental clutter.")}</small>
        </div>
        <div className="auth-content">
          {authMode === "TwoFactor" ? (
            <TwoFactorLogin brand={<Brand />} reset={hub.twoFactorReset} />
          ) : authMode === "TwoFactorLink" && twoFactorLink ? (
            <TwoFactorLinkPage brand={<Brand />} link={twoFactorLink} />
          ) : (
            <AuthFlow
              key={`${authMode}-${hub.invitedEmail}`}
              initialMode={authMode}
              brand={<Brand />}
              invitedEmail={hub.invitedEmail}
              verifyToken={hub.verifyToken}
              resetToken={hub.resetToken}
              onComplete={(account) => {
                return hub.authenticate(account);
              }}
              onGoogleCredential={hub.signInWithGoogleOutcome}
              onReactivate={hub.reactivate}
              notice={hub.authNotice}
            />
          )}
        </div>
      </div>
    );

  return (
    <div className="app-shell">
      {drawer && <div className="drawer-backdrop" onClick={() => setDrawer(false)} />}
      <aside className={`sidebar ${drawer ? "open" : ""}`}>
        <Brand />
        <button
          className="mobile-close icon-button"
          aria-label={tr("Close navigation")}
          onClick={() => setDrawer(false)}
        >
          <Icon name="close" />
        </button>
        <WorkspaceSwitcher />
        <div className="nav-label">{tr("YOUR WORKSPACE")}</div>
        <nav>
          {nav.map((item) => (
            <button
              key={item.name}
              onClick={() => navigate(item.name)}
              className={`nav-item ${page === item.name ? "active" : ""}`}
            >
              <Icon name={item.icon} size={19} />
              <span>{tr(item.name)}</span>
              {!!item.count && (
                <span
                  className={`nav-count ${item.name === "Notifications" ? "notification-count" : ""}`}
                >
                  {item.count}
                </span>
              )}
            </button>
          ))}
        </nav>
        {(permissions.people || permissions.auditLog) && (
          <>
            <div className="nav-label management">{tr("MANAGEMENT")}</div>
            <nav>
              {[
                { name: "Workspace", icon: "users", show: permissions.people },
                // Real accounts see the Activity section on the Workspace page instead.
                { name: "Audit Log", icon: "history", show: permissions.auditLog && !hub.serverSession },
              ]
                .filter((item) => item.show)
                .map((item) => (
                <button
                  key={item.name}
                  className={`nav-item ${page === item.name ? "active" : ""}`}
                  onClick={() => navigate(item.name)}
                >
                  <Icon name={item.icon as IconName} size={19} />
                  <span>{tr(item.name)}</span>
                </button>
              ))}
            </nav>
          </>
        )}
        <div className="sidebar-bottom">
          <div className="spark-card">
            <span className="spark-card-icon">
              <Icon name="spark" size={20} />
            </span>
            <strong>
              {tr("Less busywork.")}
              <br />
              {tr("More bright ideas.")}
            </strong>
            <p>
              {tr("Let AI find the clarity")}
              <br />
              {tr("in your rough notes.")}
            </p>
            <button onClick={() => newNote()}>
              {tr("Give it a try ")}
              <Icon name="arrow" size={15} />
            </button>
            <div className="spark-orbit" />
          </div>
          <TeamScope />
          <button
            className={`nav-item ${page === "Settings" ? "active" : ""}`}
            onClick={() => navigate("Settings")}
          >
            <Icon name="settings" size={19} />
            <span>{tr("Settings")}</span>
          </button>
          <button className="sidebar-profile" onClick={() => setUserMenu(!userMenu)}>
            <span className="avatar">
              {user.photo ? <img src={user.photo} alt="" /> : initials(user.name)}
            </span>
            <div>
              <strong dir="auto">{user.name}</strong>
              <span>{user.email}</span>
            </div>
            <Icon name="chevron" size={15} />
          </button>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <button
            className="icon-button mobile-menu"
            aria-label={tr("Open navigation")}
            onClick={() => setDrawer(true)}
          >
            <Icon name="menu" />
          </button>
          <div className="global-search">
            <Icon name="search" size={18} />
            <input
              dir="auto"
              placeholder={tr("Search notes, tasks, and ideas...")}
              aria-label={tr("Global search")} data-global-search
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                if (selectedNote) setSelectedNote(null);
              }}
            />
            <kbd>{tr("⌘ K")}</kbd>
          </div>
          <div className="topbar-right">
            <LanguageSelector compact />
            <span className="workspace-switch">
              <Icon name={personal ? "lock" : "users"} size={16} />
              <span dir="auto">
                {workspaceLabel(space)}
                {team ? ` / ${team.name}` : ""}
              </span>
            </span>
            <span className="topbar-divider" />
            {hub.serverSession ? (
              <NotificationBell
                feed={feed}
                onNotify={notify}
                onShowAll={() => {
                  setFocusInvitations(false);
                  navigate("Notifications");
                }}
                onInvitations={() => {
                  navigate("Notifications");
                  setFocusInvitations(true);
                }}
              />
            ) : (
              <button
                className="icon-button bell-button"
                aria-label={tr("Notifications, {p0} unread", { p0: unread })}
                onClick={() => navigate("Notifications")}
              >
                <Icon name="bell" size={20} />
                {unread > 0 && <span />}
              </button>
            )}
            <div className="dropdown-parent">
              <button
                className="avatar profile-avatar"
                aria-label={tr("Open user menu")}
                onClick={() => setUserMenu(!userMenu)}
              >
                {user.photo ? <img src={user.photo} alt="" /> : initials(user.name)}
              </button>
              {userMenu && (
                <div className="dropdown user-dropdown">
                  <strong dir="auto">{user.name}</strong>
                  <span>
                    {!hub.serverSession && tr("Demo account · ")}
                    {hub.isOwner && !personal ? tr("Owner · Admin") : tr(role)}
                  </span>
                  <button
                    onClick={() => {
                      setUserMenu(false);
                      navigate("Settings");
                    }}
                  >
                    <Icon name="settings" size={16} />
                    {tr("Settings")}
                  </button>
                  <button
                    onClick={() => {
                      setUserMenu(false);
                      void hub.signOut();
                    }}
                  >
                    <Icon name="logout" size={16} />
                    {tr("Sign out")}
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>
        <main>
          {selected ? (
            <NoteEditor
              note={selected}
              tasks={tasks.filter((t) => t.noteId === selected.id)}
              tags={tags}
              role={role}
              onBack={() => setSelectedNote(null)}
              onChange={(updated) =>
                setNotes((ns) => ns.map((n) => (n.id === updated.id ? updated : n)))
              }
              onNotify={notify}
              onTask={(title) => {
                setTasks((ts) => [
                  ...ts,
                  {
                    id: Date.now(),
                    title,
                    description: "",
                    due: selected.date,
                    done: false,
                    assignee: user.name,
                    creator: user.name,
                    noteId: selected.id,
                  },
                ]);
                log("Created", "Task", title);
              }}
              onDelete={() =>
                setConfirm({
                  text: tr("Delete “{p0}” and its linked tasks? This can’t be undone.", {
                    p0: selected.title || tr("Untitled note"),
                  }),
                  action: () => {
                    setNotes((ns) => ns.filter((n) => n.id !== selected.id));
                    setTasks((ts) => ts.filter((t) => t.noteId !== selected.id));
                    setSelectedNote(null);
                    notify("Note deleted");
                  },
                })
              }
            />
          ) : page === "Dashboard" && hub.serverSession && hub.space.serverId !== undefined ? (
            <ServerDashboard
              key={hub.space.serverId}
              onOpenNote={openNoteFromTask}
              onNewNote={() => newNote()}
              onOpenCalendar={() => navigate("Calendar")}
              onOpenTasks={() => navigate("Tasks")}
              onShowTag={(tagId) => {
                setShowServerTag(tagId);
                navigate("Notes");
              }}
              onOpenWorkspace={(section) => {
                setWorkspaceFocus(section);
                navigate("Workspace");
              }}
              onInvite={() => {
                setStartInvite(true);
                setWorkspaceFocus("invitations");
                navigate("Workspace");
              }}
              onNotify={notify}
            />
          ) : page === "My day" && hub.serverSession ? (
            <MyDayPage onNotify={notify} onReadReminder={(id) => void feed.read(id)} />
          ) : page === "Notes" && hub.serverSession && hub.space.serverId !== undefined ? (
            <ServerNotes
              key={hub.space.serverId}
              startNew={startServerNote}
              newNoteDate={startServerNoteDate}
              showTagId={showServerTag}
              onShownTag={clearShowServerTag}
              onStarted={clearStartServerNote}
              openNoteId={openServerNote}
              openCommentId={openServerComment}
              onOpenedNote={clearOpenServerNote}
              onNotify={notify}
            />
          ) : page === "Calendar" && hub.serverSession && hub.space.serverId !== undefined ? (
            <ServerCalendar key={hub.space.serverId} onOpenNote={openNoteFromTask} onNewNote={newServerNoteOn} onNotify={notify} />
          ) : page === "Tasks" && hub.serverSession && hub.space.serverId !== undefined ? (
            <ServerTasks
              key={hub.space.serverId}
              openTaskId={openServerTask}
              openCommentId={openServerComment}
              onOpened={clearOpenServerTask}
              onOpenNote={openNoteFromTask}
              onNotify={notify}
            />
          ) : page === "Settings" ? (
            <Settings />
          ) : (
            <>
              <div className="page-heading">
                <div>
                  {page === "Dashboard" && (
                    <div className="date-eyebrow">
                      <span />
                      {localDate(TODAY, {
                        weekday: "long",
                        year: "numeric",
                        month: "long",
                        day: "numeric",
                      }).toLocaleUpperCase(getLocale())}
                    </div>
                  )}
                  <h1>
                    {page === "Dashboard" ? (
                      <>
                        {tr("Good morning, ")}
                        {user.name.split(" ")[0]}{" "}
                        <span className="greeting-spark">
                          <Icon name="spark" size={28} />
                        </span>
                      </>
                    ) : page === "Notes" ? (
                      tr("Your notes")
                    ) : page === "Tasks" ? (
                      tr("Make things happen.")
                    ) : page === "Calendar" ? (
                      tr("Your days, connected.")
                    ) : page === "Tags" ? (
                      tr("A place for every idea.")
                    ) : page === "Notifications" ? (
                      tr("You’re in the loop.")
                    ) : page === "Workspace" ? (
                      tr("Better, together.")
                    ) : (
                      tr("Workspace activity")
                    )}
                  </h1>
                  <p>
                    {tr(
                      (
                        {
                          Dashboard:
                            "A little clarity for your day. Here’s what’s happening in your workspace.",
                          Notes:
                            "From a passing thought to your next big thing. It all starts here.",
                          Tasks: "Small steps, meaningful progress. Keep your next moves in view.",
                          Calendar: "Your notes and next steps, all in one place.",
                          Tags: "Bring a little order to your notes with thoughtful labels.",
                          Notifications:
                            "The latest updates from your notes, tasks, and teammates.",
                          Workspace: "A shared space for your team’s best thinking.",
                          "Audit Log": "A clear record of what’s happening in your workspace.",
                        } as Record<string, string>
                      )[page],
                    )}
                  </p>
                </div>
                {!["Tags", "Notifications", "Workspace", "Audit Log"].includes(page) && (
                  <Button variant="primary" onClick={() => newNote()}>
                    <Icon name="plus" size={17} />
                    {tr("New note")}
                  </Button>
                )}
                {page === "Notifications" && (
                  <Button
                    onClick={() => {
                      if (hub.serverSession) void feed.readAll();
                      else setNotices((ns) => ns.map((n) => ({ ...n, read: true })));
                      notify("You’re all caught up");
                    }}
                  >
                    <Icon name="check" size={17} />
                    {tr("Mark all as read")}
                  </Button>
                )}
              </div>
              {page === "Dashboard" && (
                <>
                  <section className="welcome-banner">
                    <div>
                      <div className="banner-eyebrow">
                        <Icon name="spark" size={15} />
                        {tr("A CLEARER MIND STARTS HERE")}
                      </div>
                      <h2>{tr("Your ideas deserve a little structure.")}</h2>
                      <p>{tr("Capture the messy thoughts. We’ll help you find the next steps.")}</p>
                      <button onClick={() => newNote()}>
                        {tr("Let’s make something clear ")}
                        <Icon name="arrow" size={16} />
                      </button>
                    </div>
                    <div className="banner-art" aria-hidden="true">
                      <div className="art-orbit orbit-one" />
                      <div className="art-orbit orbit-two" />
                      <span className="art-dot" />
                      <div className="art-note rear">
                        <span />
                        <span />
                        <span />
                      </div>
                      <div className="art-note front">
                        <div className="art-note-head">
                          <Icon name="spark" size={17} />
                          <span>{tr("A little more clarity")}</span>
                        </div>
                        <div className="art-line">
                          <i />
                          <span />
                        </div>
                        <div className="art-line">
                          <i />
                          <span />
                        </div>
                        <div className="art-line">
                          <i />
                          <span />
                        </div>
                        <div className="art-note-tag">
                          {tr("Ready for what’s next ")}
                          <Icon name="check" size={10} />
                        </div>
                      </div>
                      <span className="art-spark">
                        <Icon name="spark" size={25} />
                      </span>
                    </div>
                  </section>
                  <div className="dashboard-toolbar">
                    <h2>{tr("Your workspace at a glance")}</h2>
                    <div className="filter-group">{filters}</div>
                  </div>
                  <section className="stats-grid">
                    <Stat
                      icon="note"
                      color="blue"
                      label={tr("Total notes")}
                      value={visibleNotes.length.toString().padStart(2, "0")}
                      detail={
                        <>
                          <span className="positive">{tr("+2 this week")}</span>
                          <span>{tr("Keep the ideas coming")}</span>
                        </>
                      }
                    />
                    <Stat
                      icon="check"
                      color="teal"
                      label={tr("Open tasks")}
                      value={openTasks.length.toString().padStart(2, "0")}
                      detail={
                        <>
                          <span className="stat-orange">
                            {openTasks.filter((t) => t.due < TODAY).length}
                            {tr("overdue")}
                          </span>
                          <span>{tr("One step at a time")}</span>
                        </>
                      }
                    />
                    <Stat
                      icon="bolt"
                      color="yellow"
                      label={tr("Completed tasks")}
                      value={doneTasks.length.toString().padStart(2, "0")}
                      detail={
                        <>
                          <span className="positive">{tr("Making progress")}</span>
                          <span>
                            {Math.round((doneTasks.length / Math.max(tasks.length, 1)) * 100)}
                            {tr("% of all tasks")}
                          </span>
                        </>
                      }
                    />
                    <Stat
                      icon="tag"
                      color="purple"
                      label={tr("Your top tag")}
                      value={
                        tags
                          .map((t) => ({
                            tag: t,
                            count: visibleNotes.filter((n) => n.tags.includes(t)).length,
                          }))
                          .sort((a, b) => b.count - a.count)[0]?.tag || tr("No tags")
                      }
                      text
                      detail={
                        <>
                          <span className="mini-bar" />
                          <span>{tr("Ideas, connected")}</span>
                        </>
                      }
                    />
                  </section>
                  <div className="dashboard-columns">
                    <div className="dashboard-left">
                      <section className="section-block">
                        <div className="section-title">
                          <h2>
                            {tr("Recent notes")}{" "}
                            <span className="section-count">{visibleNotes.length}</span>
                          </h2>
                          <button className="text-button" onClick={() => navigate("Notes")}>
                            {tr("View all notes")}
                            <Icon name="arrow" size={15} />
                          </button>
                        </div>
                        <div className="recent-notes">
                          {visibleNotes.slice(0, 4).map((n) => noteCard(n, true))}
                        </div>
                        {!visibleNotes.length && <Empty />}
                      </section>
                      <section className="panel task-panel">
                        <div className="section-title">
                          <h2>
                            {tr("Your next steps")}{" "}
                            <span className="section-count">{openTasks.length}</span>
                          </h2>
                          <button className="text-button" onClick={() => navigate("Tasks")}>
                            {tr("View all tasks")}
                            <Icon name="arrow" size={15} />
                          </button>
                        </div>
                        <div className="panel-subtitle">
                          {tr("A little focus goes a long way.")}
                        </div>
                        {openTasks.slice(0, 4).map(taskRow)}
                        {!openTasks.length && (
                          <Empty
                            title={tr("All caught up!")}
                            description={tr("Your next bright idea is waiting.")}
                          />
                        )}
                      </section>
                      <section className="panel completed-panel">
                        <div className="section-title">
                          <h2>
                            <span className="completion-icon">
                              <Icon name="check" size={17} />
                            </span>
                            {tr("Small wins, big progress")}
                          </h2>
                          <span className="subtle">{tr("Recent completions")}</span>
                        </div>
                        {doneTasks.slice(0, 2).map(taskRow)}
                      </section>
                    </div>
                    <div className="dashboard-right">
                      <MiniCalendar onOpen={() => navigate("Calendar")} tasks={tasks} />
                      <section className="panel breakdown-panel">
                        <div className="section-title">
                          <h2>{tr("A mix of good thinking")}</h2>
                          <Icon name="more" size={18} />
                        </div>
                        <p className="panel-subtitle">{tr("Your notes, by type")}</p>
                        <div className="donut-layout">
                          <div className="donut">
                            <div>
                              <strong>{visibleNotes.length}</strong>
                              <span>{tr("total notes")}</span>
                            </div>
                          </div>
                          <div className="chart-legend">
                            {allTypes.map((t) => (
                              <div key={t}>
                                <span className={`legend-dot ${typeStyles[t]}`} />
                                <span>
                                  {t === "Team Meeting"
                                    ? tr("Meetings")
                                    : t === "Study Session"
                                      ? tr("Study sessions")
                                      : t === "Lecture"
                                        ? tr("Lectures")
                                        : tr("General")}
                                </span>
                                <strong>{visibleNotes.filter((n) => n.type === t).length}</strong>
                              </div>
                            ))}
                          </div>
                        </div>
                      </section>
                      <section className="daily-note">
                        <span className="daily-icon">
                          <Icon name="spark" size={19} />
                        </span>
                        <span className="eyebrow">{tr("A LITTLE REMINDER")}</span>
                        <p>
                          {tr("“You don’t have to have it all figured out to take the next step.”")}
                        </p>
                        <div>{tr("One note. One task. One step at a time.")}</div>
                      </section>
                    </div>
                  </div>
                </>
              )}
              {page === "Notes" && (
                <>
                  <div className="page-toolbar">
                    <div className="filter-group">
                      {filters}
                      <Select
                        label={tr("Archived notes")}
                        value={archiveFilter}
                        onChange={setArchiveFilter}
                      >
                        <option value="Active notes">{tr("Active notes")}</option>
                        <option value="Archived">{tr("Archived")}</option>
                        <option value="All notes">{tr("All notes")}</option>
                      </Select>
                      <Select
                        label={tr("Task status")}
                        value={noteTaskFilter}
                        onChange={setNoteTaskFilter}
                      >
                        <option value="Any task status">{tr("Any task status")}</option>
                        <option value="Open tasks">{tr("Open tasks")}</option>
                        <option value="Completed tasks">{tr("Completed tasks")}</option>
                      </Select>
                    </div>
                    <div className="view-toggle">
                      <button
                        aria-label={tr("Grid view")}
                        className={view === "grid" ? "selected" : ""}
                        onClick={() => setView("grid")}
                      >
                        <Icon name="grid" size={17} />
                      </button>
                      <button
                        aria-label={tr("List view")}
                        className={view === "list" ? "selected" : ""}
                        onClick={() => setView("list")}
                      >
                        <Icon name="list" size={18} />
                      </button>
                    </div>
                  </div>
                  <div className="results-label">
                    {visibleNotes.length}
                    {tr("notes ")}
                    <span>{tr("· Pinned notes first")}</span>
                  </div>
                  <div className={view === "grid" ? "notes-grid" : "notes-list"}>
                    {visibleNotes.map((n) => noteCard(n))}
                  </div>
                  {!visibleNotes.length && (
                    <Empty
                      title={tr("No notes found")}
                      description={tr("Try another search, or start with a fresh note.")}
                    />
                  )}
                </>
              )}
              {page === "Tasks" && (
                <>
                  <div className="page-toolbar">
                    <div className="filter-group">
                      <Select label={tr("Task status")} value={taskFilter} onChange={setTaskFilter}>
                        <option value="All tasks">{tr("All tasks")}</option>
                        <option value="Open">{tr("Open")}</option>
                        <option value="Completed">{tr("Completed")}</option>
                      </Select>
                      <Select label={tr("Due date")} value={dueFilter} onChange={setDueFilter}>
                        <option value="Any date">{tr("Any date")}</option>
                        <option value="Overdue">{tr("Overdue")}</option>
                        <option value="Today">{tr("Today")}</option>
                        <option value="Upcoming">{tr("Upcoming")}</option>
                      </Select>
                      {!personal && role !== "Member" && (
                        <Select
                          label={tr("Assignee")}
                          value={assigneeFilter}
                          onChange={setAssigneeFilter}
                        >
                          <option value="Everyone">{tr("Everyone")}</option>
                          {members.map((m) => (
                            <option key={m.name} value={m.name}>
                              {m.name}
                            </option>
                          ))}
                        </Select>
                      )}
                      <Select label={tr("Source note")} value={noteFilter} onChange={setNoteFilter}>
                        <option value="All notes">{tr("All notes")}</option>
                        {notes
                          .filter((n) => !n.archived)
                          .map((n) => (
                            <option value={n.id} key={n.id}>
                              {n.title || tr("Untitled note")}
                            </option>
                          ))}
                      </Select>
                    </div>
                    <Button
                      disabled={!notes.length}
                      onClick={() => {
                        const id = Date.now();
                        setTasks((ts) => [
                          ...ts,
                          {
                            id,
                            title: tr("New task"),
                            description: "",
                            due: TODAY,
                            done: false,
                            assignee: user.name,
                            creator: user.name,
                            noteId: notes[0]?.id || 0,
                          },
                        ]);
                        setSelectedTask(id);
                      }}
                    >
                      <Icon name="plus" size={16} />
                      {tr("Add task")}
                    </Button>
                  </div>
                  <div className="panel all-tasks">
                    <div className="task-table-heading">
                      <span>{tr("TASK & SOURCE NOTE")}</span>
                      <span>{tr("DUE DATE")}</span>
                      {!personal && <span>{tr("ASSIGNEE")}</span>}
                    </div>
                    {tasks
                      .filter(
                        (t) =>
                          (role !== "Member" || t.assignee === user.name) &&
                          (taskFilter === "All tasks" || t.done === (taskFilter === "Completed")) &&
                          (assigneeFilter === "Everyone" || t.assignee === assigneeFilter) &&
                          (noteFilter === "All notes" || t.noteId === Number(noteFilter)) &&
                          (dueFilter === "Any date" ||
                            (dueFilter === "Overdue"
                              ? !t.done && t.due < TODAY
                              : dueFilter === "Today"
                                ? t.due === TODAY
                                : t.due > TODAY)) &&
                          `${t.title} ${t.description}`
                            .toLowerCase()
                            .includes(search.toLowerCase()),
                      )
                      .map(taskRow)}
                    {!tasks.some(
                      (t) =>
                        (taskFilter === "All tasks" || t.done === (taskFilter === "Completed")) &&
                        t.title.toLowerCase().includes(search.toLowerCase()),
                    ) && <Empty title={tr("No tasks to show")} />}
                  </div>
                </>
              )}
              {page === "Calendar" && (
                <Calendar
                  notes={notes}
                  tasks={tasks}
                  tags={tags}
                  members={members.map((m) => m.name)}
                  onNote={openNote}
                  onTask={setSelectedTask}
                  onNewNote={newNote}
                  onNewTask={(date, noteId, title) => {
                    const id = Date.now();
                    setTasks((ts) => [
                      ...ts,
                      {
                        id,
                        title,
                        description: "",
                        due: date,
                        done: false,
                        assignee: user.name,
                        creator: user.name,
                        noteId,
                      },
                    ]);
                    notify("Task added to your calendar");
                  }}
                  onMove={(id, date) => {
                    setTasks((ts) => ts.map((t) => (t.id === id ? { ...t, due: date } : t)));
                    notify(tr("Task rescheduled to {p0}", { p0: formatDate(date) }));
                  }}
                />
              )}
              {page === "Tags" && hub.serverSession && hub.space.serverId !== undefined && (
                <TagManager key={hub.space.serverId} search={search} onNotify={notify} />
              )}
              {page === "Tags" && !hub.serverSession && (
                <>
                  <div className="panel tag-create">
                    <div>
                      <h2>{tr("Good labels. Clear connections.")}</h2>
                      <p className="subtle">
                        {tr("Create a tag to bring related thoughts together.")}
                      </p>
                    </div>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const tag = newTag.trim();
                        if (!tag) return;
                        if (tags.some((t) => t.toLowerCase() === tag.toLowerCase())) {
                          notify("That tag already exists");
                          return;
                        }
                        if (editingTag) {
                          setTags((ts) => ts.map((t) => (t === editingTag ? tag : t)));
                          setNotes((ns) =>
                            ns.map((n) => ({
                              ...n,
                              tags: n.tags.map((t) => (t === editingTag ? tag : t)),
                            })),
                          );
                          setEditingTag(null);
                        } else setTags((ts) => [...ts, tag]);
                        setNewTag("");
                        notify(editingTag ? "Tag updated" : "Tag created");
                      }}
                    >
                      <input
                        dir="auto"
                        aria-label={tr("Tag name")}
                        placeholder={tr("e.g. Bright ideas")}
                        value={newTag}
                        onChange={(e) => setNewTag(e.target.value)}
                        required
                      />
                      <Button variant="teal" type="submit">
                        <Icon name="plus" size={16} />
                        {editingTag ? tr("Save tag") : tr("Create tag")}
                      </Button>
                    </form>
                  </div>
                  <div className="tag-grid">
                    {tags
                      .filter((t) => t.toLowerCase().includes(search.toLowerCase()))
                      .map((tag, i) => {
                        const count = notes.filter((n) => n.tags.includes(tag)).length;
                        return (
                          <div className="panel tag-card" key={tag}>
                            <div className="tag-card-heading">
                              <span className={`tag-symbol tag-color-${i % 4}`}>
                                <Icon name="tag" size={21} />
                              </span>
                              <div className="tag-actions">
                                <button
                                  className="text-button"
                                  onClick={() => {
                                    setEditingTag(tag);
                                    setNewTag(tag);
                                  }}
                                >
                                  {tr("Edit")}
                                </button>
                                <button
                                  className="icon-button"
                                  aria-label={tr("Delete {p0}", { p0: tag })}
                                  onClick={() =>
                                    setConfirm({
                                      text: tr("Delete the “{p0}” tag? Notes will be kept.", {
                                        p0: tag,
                                      }),
                                      action: () => {
                                        setTags((ts) => ts.filter((t) => t !== tag));
                                        setNotes((ns) =>
                                          ns.map((n) => ({
                                            ...n,
                                            tags: n.tags.filter((t) => t !== tag),
                                          })),
                                        );
                                        notify("Tag deleted");
                                      },
                                    })
                                  }
                                >
                                  <Icon name="trash" size={15} />
                                </button>
                              </div>
                            </div>
                            <h3 dir="auto">{tag}</h3>
                            <p>
                              {count} {count === 1 ? tr("note") : tr("notes")}
                            </p>
                            <div className="frequency-track">
                              <span
                                style={{
                                  width: `${Math.max(5, (count / Math.max(notes.length, 1)) * 100)}%`,
                                }}
                              />
                            </div>
                            <button
                              className="text-button"
                              onClick={() => {
                                setFilterTag(tag);
                                navigate("Notes");
                              }}
                            >
                              {tr("Explore notes")}
                              <Icon name="arrow" size={14} />
                            </button>
                          </div>
                        );
                      })}
                  </div>
                </>
              )}
              {page === "Notifications" && hub.serverSession && (
                <ServerNotificationsPage feed={feed} onNotify={notify} focusInvitations={focusInvitations} />
              )}
              {page === "Notifications" && !hub.serverSession && <InvitationNotifications />}
              {page === "Notifications" && !hub.serverSession && (
                <div className="panel notifications-panel">
                  <div className="notification-header">
                    <h2>
                      {tr("All updates ")}
                      <span className="section-count">
                        {unread}
                        {tr("unread")}
                      </span>
                    </h2>
                    <span className="subtle">{tr("You’re right where you need to be.")}</span>
                  </div>
                  {!notices.length && (
                    <Empty
                      title={tr("You’re all caught up.")}
                      description={tr("New updates for this space will appear here.")}
                    />
                  )}
                  {notices.map((n) => (
                    <button
                      key={n.id}
                      className={`notification-row ${!n.read ? "unread" : ""}`}
                      onClick={() => {
                        setNotices((ns) =>
                          ns.map((x) => (x.id === n.id ? { ...x, read: true } : x)),
                        );
                        if (n.id === 1 || n.id === 4) openNote(n.id === 1 ? 1 : 3);
                        else setSelectedTask(n.id === 2 ? 2 : 3);
                      }}
                    >
                      <span className={`notification-icon ${n.icon}`}>
                        <Icon name={n.icon} size={21} />
                      </span>
                      <div>
                        <h3>
                          {tr(n.title)}
                          {!n.read && <i />}
                        </h3>
                        <p>{tr(n.description)}</p>
                        <span>{tr(n.time)}</span>
                      </div>
                      <Icon name="chevron" size={17} />
                    </button>
                  ))}
                </div>
              )}
              {page === "Workspace" && permissions.people && (
                <WorkspaceAdmin
                  onNotify={notify}
                  onTags={() => navigate("Tags")}
                  people={
                    hub.serverSession && hub.space.serverId !== undefined ? (
                      <div id="workspace-people" tabIndex={-1} className="workspace-anchor">
                        <WorkspacePeople key={hub.space.serverId} onNotify={notify} />
                      </div>
                    ) : undefined
                  }
                  activityPanel={
                    hub.serverSession && hub.space.serverId !== undefined ? (
                      <div id="workspace-activity" tabIndex={-1} className="workspace-anchor">
                        <WorkspaceActivity key={hub.space.serverId} workspaceId={hub.space.serverId} />
                      </div>
                    ) : undefined
                  }
                  invitationsPanel={
                    hub.serverSession && hub.space.serverId !== undefined ? (
                      <div id="workspace-invitations" tabIndex={-1} className="workspace-anchor">
                        <WorkspaceInvitations key={hub.space.serverId} onNotify={notify} startInviting={startInvite} />
                      </div>
                    ) : undefined
                  }
                />
              )}
              {page === "Audit Log" && permissions.auditLog && !hub.serverSession && (
                <>
                  <div className="page-toolbar">
                    <div className="search-field">
                      <Icon name="search" size={17} />
                      <input
                        dir="auto"
                        placeholder={tr("Search activity...")}
                        aria-label={tr("Search audit log")}
                        value={auditSearch}
                        onChange={(e) => setAuditSearch(e.target.value)}
                      />
                    </div>
                    <Select
                      label={tr("Audit action filter")}
                      value={auditType}
                      onChange={setAuditType}
                    >
                      <option value="All actions">{tr("All actions")}</option>
                      <option value="Created">{tr("Created")}</option>
                      <option value="Updated">{tr("Updated")}</option>
                      <option value="Completed">{tr("Completed")}</option>
                      <option value="Reopened">{tr("Reopened")}</option>
                    </Select>
                  </div>
                  <div className="panel audit-table">
                    <table>
                      <thead>
                        <tr>
                          {["User", "Action", "Item type", "Item", "Date"].map((h) => (
                            <th key={h}>{tr(h)}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {audit
                          .filter(
                            (a) =>
                              (auditType === "All actions" || a.action === auditType) &&
                              `${a.user} ${a.item === "Private item" ? tr("Private item") : a.item} ${a.type}`
                                .toLowerCase()
                                .includes(auditSearch.toLowerCase()),
                          )
                          .map((a, i) => (
                            <tr key={i}>
                              <td>
                                <span className="audit-user">
                                  <span className="avatar small">{initials(a.user)}</span>
                                  {a.user}
                                </span>
                              </td>
                              <td>
                                <span className="tag">{tr(a.action)}</span>
                              </td>
                              <td>{tr(a.type)}</td>
                              <td>{a.item === "Private item" ? tr("Private item") : a.item}</td>
                              <td className="subtle">
                                {localDate(a.date, { dateStyle: "medium", timeStyle: "short" })}
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </>
          )}
          <footer className="page-footer">
            <span>
              <span className="footer-dot" />
              {tr("A little more organized. A lot more possible.")}
            </span>
            <span>
              {tr("Made for your next bright idea ")}
              <Icon name="spark" size={13} />
            </span>
          </footer>
        </main>
      </div>
      {activeTask && (
        <>
          <div className="panel-backdrop" onClick={() => setSelectedTask(null)} />
          <aside className="detail-panel">
            <div className="detail-header">
              <span className="eyebrow">{tr("THE NEXT SMALL STEP")}</span>
              <button
                className="icon-button"
                aria-label={tr("Close task details")}
                onClick={() => setSelectedTask(null)}
              >
                <Icon name="close" />
              </button>
            </div>
            <TaskDetails
              key={activeTask.id}
              task={activeTask}
              notes={notes}
              members={members.map((m) => m.name)}
              role={role}
              onSave={(updated) => {
                if (!updated.noteId || !notes.some((n) => n.id === updated.noteId)) {
                  notify("Please select a source note");
                  return;
                }
                setTasks((ts) => ts.map((t) => (t.id === updated.id ? updated : t)));
                setSelectedTask(null);
                notify("Task updated");
                log("Updated", "Task", updated.title);
              }}
              onOpenNote={openNote}
              onDelete={() =>
                setConfirm({
                  text: tr("Delete this task? This can’t be undone."),
                  action: () => {
                    setTasks((ts) => ts.filter((t) => t.id !== activeTask.id));
                    setSelectedTask(null);
                    notify("Task deleted");
                  },
                })
              }
            />
          </aside>
        </>
      )}
      {confirm && (
        <div className="modal-backdrop">
          <div
            className="modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-title"
          >
            <span className="delete-symbol">
              <Icon name="trash" size={24} />
            </span>
            <h2 id="confirm-title">{tr("Just making sure.")}</h2>
            <p>{tr(confirm.text)}</p>
            <div className="modal-actions">
              <Button onClick={() => setConfirm(null)}>{tr("Keep it")}</Button>
              <Button
                variant="danger"
                onClick={() => {
                  confirm.action();
                  setConfirm(null);
                }}
              >
                {tr("Yes, delete")}
              </Button>
            </div>
          </div>
        </div>
      )}
      {toast && (
        <div className="toast" role="status">
          <span>
            <Icon name="check" size={18} />
          </span>
          {tr(toast)}
          <button
            className="icon-button"
            aria-label={tr("Dismiss notification")}
            onClick={() => setToast("")}
          >
            <Icon name="close" size={15} />
          </button>
        </div>
      )}
    </div>
  );
}

function Brand() {
  return (
    <div className="brand">
      <span className="brand-icon">
        <Icon name="spark" size={26} />
      </span>
      {tr("NoteSpark")}
      <span className="brand-period">.</span>
    </div>
  );
}
function Stat({
  icon,
  color,
  label,
  value,
  detail,
  text,
}: {
  icon: IconName;
  color: string;
  label: string;
  value: string;
  detail: ReactNode;
  text?: boolean;
}) {
  return (
    <div className="stat-card">
      <div className="stat-top">
        <span>{tr(label)}</span>
        <span className={`stat-icon ${color}`}>
          <Icon name={icon} size={19} />
        </span>
      </div>
      <strong className={text ? "stat-value text-value" : "stat-value"}>
        {text ? value : localNumber(Number(value))}
        {text && <span className="top-tag-dot" />}
      </strong>
      <div className="stat-detail">{detail}</div>
    </div>
  );
}
function MiniCalendar({ onOpen, tasks }: { onOpen: () => void; tasks: Task[] }) {
  const [month, setMonth] = useState(2);
  const [year, setYear] = useState(2026);
  const start = new Date(year, month, 1).getDay();
  const days = new Date(year, month + 1, 0).getDate();
  const move = (amount: number) => {
    const d = new Date(year, month + amount, 1);
    setMonth(d.getMonth());
    setYear(d.getFullYear());
  };
  return (
    <section className="panel mini-calendar">
      <div className="section-title">
        <h2>
          {new Date(year, month).toLocaleDateString(getLocale(), {
            month: "long",
            year: "numeric",
          })}
        </h2>
        <div className="calendar-arrows">
          <button
            className="icon-button"
            aria-label={tr("Previous month")}
            onClick={() => move(-1)}
          >
            <Icon name="chevron" size={15} className="rotate-180" />
          </button>
          <button className="icon-button" aria-label={tr("Next month")} onClick={() => move(1)}>
            <Icon name="chevron" size={15} />
          </button>
        </div>
      </div>
      <div className="mini-cal-grid">
        {Array.from({ length: 7 }, (_, i) =>
          new Date(2026, 2, 15 + i).toLocaleDateString(getLocale(), { weekday: "narrow" }),
        ).map((d, i) => (
          <span className="mini-day-name" key={`day${i}`}>
            {tr(d)}
          </span>
        ))}
        {Array.from({ length: start }, (_, i) => (
          <span className="outside" key={`prev${i}`}>
            {localNumber(new Date(year, month, -start + i + 1).getDate())}
          </span>
        ))}
        {Array.from({ length: days }, (_, i) => {
          const key = dateKey(new Date(year, month, i + 1));
          return (
            <button
              key={key}
              onClick={onOpen}
              className={`${key === TODAY ? "current-day" : ""} ${tasks.some((t) => t.due === key && !t.done) ? "has-events" : ""}`}
            >
              {localNumber(i + 1)}
            </button>
          );
        })}
      </div>
      <div className="calendar-today-note">
        <span className="calendar-accent" />
        <div>
          <strong>{tr("A little focus for today")}</strong>
          <span>
            {tasks.filter((t) => t.due === TODAY && !t.done).length}
            {tr("task to move things forward")}
          </span>
        </div>
        <button className="icon-button" aria-label={tr("View calendar")} onClick={onOpen}>
          <Icon name="arrow" size={17} />
        </button>
      </div>
      <button className="text-button calendar-view-link" onClick={onOpen}>
        {tr("Open calendar")}
        <Icon name="arrow" size={14} />
      </button>
    </section>
  );
}

function NoteEditor({
  note,
  tasks,
  tags,
  role,
  onBack,
  onChange,
  onNotify,
  onTask,
  onDelete,
}: {
  note: Note;
  tasks: Task[];
  tags: string[];
  role: string;
  onBack: () => void;
  onChange: (note: Note) => void;
  onNotify: (message: string) => void;
  onTask: (title: string) => void;
  onDelete: () => void;
}) {
  const { space, team } = useWorkspace();
  const [aiState, setAiState] = useState("idle");
  const [simulateError, setSimulateError] = useState(false);
  const [taskText, setTaskText] = useState("");
  const [generatedTasks, setGeneratedTasks] = useState<string[]>([]);
  const update = (patch: Partial<Note>) => onChange({ ...note, ...patch });
  const runAI = () => {
    if (!note.raw.trim()) {
      onNotify("Add a few rough notes first.");
      return;
    }
    setAiState("loading");
    window.setTimeout(() => {
      if (simulateError) {
        setAiState("error");
        return;
      }
      const sentences = note.raw
        .split(/(?:[.!?]\s+|\n+)/)
        .map((s) => s.trim().replace(/[.!?]$/, ""))
        .filter(Boolean);
      update({
        bullets: sentences.slice(0, 5),
        takeaways:
          sentences.length > 1
            ? [
                sentences[sentences.length - 1],
                `Focus on the main themes from ${note.title || "this note"}.`,
              ]
            : ["Revisit this idea and identify your next step."],
      });
      setGeneratedTasks(
        sentences
          .filter((s) => /\b(will|should|read|prepare|review|by |to finalize)\b/i.test(s))
          .slice(0, 3),
      );
      setAiState("success");
      onNotify("A little more clarity. Your structured notes are ready.");
    }, 1600);
  };
  const itemList = (field: "bullets" | "takeaways") => (
    <div className="editable-list">
      {note[field].map((item, i) => (
        <div className="editable-item" key={`${field}${i}`}>
          <span className={field === "bullets" ? "bullet-dot" : "takeaway-star"}>
            {field === "takeaways" && <Icon name="spark" size={14} />}
          </span>
          <textarea
            dir="auto"
            aria-label={tr(field === "bullets" ? "Bullet point {number}" : "Key takeaway {number}", { number: localNumber(i + 1) })}
            value={item}
            rows={2}
            onChange={(e) =>
              update({ [field]: note[field].map((v, index) => (index === i ? e.target.value : v)) })
            }
          />
          <div className="item-actions">
            <button
              className="icon-button"
              aria-label={tr("Move item up")}
              disabled={i === 0}
              onClick={() => {
                const items = [...note[field]];
                [items[i - 1], items[i]] = [items[i], items[i - 1]];
                update({ [field]: items });
              }}
            >
              <Icon name="chevron" size={13} className="rotate-up" />
            </button>
            <button
              className="icon-button"
              aria-label={tr("Move item down")}
              disabled={i === note[field].length - 1}
              onClick={() => {
                const items = [...note[field]];
                [items[i + 1], items[i]] = [items[i], items[i + 1]];
                update({ [field]: items });
              }}
            >
              <Icon name="chevron" size={13} className="rotate-90" />
            </button>
            <button
              className="icon-button"
              aria-label={tr("Remove item")}
              onClick={() => update({ [field]: note[field].filter((_, index) => index !== i) })}
            >
              <Icon name="close" size={13} />
            </button>
          </div>
        </div>
      ))}
      <button
        className="text-button add-item"
        onClick={() => update({ [field]: [...note[field], ""] })}
      >
        <Icon name="plus" size={14} />
        {tr("Add ")}
        {field === "bullets" ? tr("bullet point") : tr("takeaway")}
      </button>
    </div>
  );
  return (
    <div className="editor-page">
      <div className="editor-top">
        <button className="text-button" onClick={onBack}>
          <Icon name="chevron" size={14} className="rotate-180" />
          {tr("Back to notes")}
        </button>
        <span className="saved-status">
          <span />
          {tr("Changes saved in this demo session")}
        </span>
        <div className="editor-actions">
          <button
            className={`icon-button ${note.pinned ? "is-pinned" : ""}`}
            aria-label={note.pinned ? tr("Unpin note") : tr("Pin note")}
            onClick={() => update({ pinned: !note.pinned })}
          >
            <Icon name="pin" size={19} />
          </button>
          <button
            className="icon-button"
            aria-label={note.archived ? tr("Unarchive note") : tr("Archive note")}
            onClick={() => {
              update({ archived: !note.archived });
              onNotify(note.archived ? "Note restored" : "Note archived");
            }}
          >
            <Icon name="archive" size={19} />
          </button>
          <button
            className="icon-button danger-text"
            aria-label={tr("Delete note")}
            onClick={onDelete}
          >
            <Icon name="trash" size={18} />
          </button>
        </div>
      </div>
      <input
        dir="auto"
        className="note-title-input"
        placeholder={tr("Give your idea a name...")}
        aria-label={tr("Note title")}
        value={note.title}
        onChange={(e) => update({ title: e.target.value })}
      />
      <div className="editor-metadata">
        <Select
          label={tr("Note type")}
          value={note.type}
          onChange={(type) => update({ type: type as NoteType })}
        >
          {allTypes.map((t) => (
            <option key={t} value={t}>
              {tr(t)}
            </option>
          ))}
        </Select>
        <input
          type="date"
          aria-label={tr("Note date")}
          value={note.date}
          onChange={(e) => update({ date: e.target.value })}
        />
        {!space.personal && (
          <button
            className={`button ${note.shared ? "soft-blue" : ""}`}
            disabled={!team}
            title={!team ? tr("Choose a team to share this note") : undefined}
            onClick={() => update({ shared: !note.shared, teamId: team?.id })}
          >
            <Icon name={note.shared ? "users" : "lock"} size={15} />
            {note.shared
              ? tr("Shared with {p0}", { p0: team?.name || "team" })
              : tr("Private note")}
          </button>
        )}
        {note.archived && <span className="type-label gray">{tr("Archived")}</span>}
      </div>
      <div className="editor-tag-row">
        <Icon name="tag" size={16} />
        {note.tags.map((t) => (
          <span className="tag" key={t}>
            {t}
            <button
              aria-label={tr("Remove {p0} tag", { p0: t })}
              onClick={() => update({ tags: note.tags.filter((tag) => tag !== t) })}
            >
              <Icon name="close" size={11} />
            </button>
          </span>
        ))}
        <select
          aria-label={tr("Add tag")}
          value=""
          onChange={(e) => {
            if (e.target.value) update({ tags: [...note.tags, e.target.value] });
          }}
        >
          <option value="">{tr("+ Add tag")}</option>
          {tags
            .filter((t) => !note.tags.includes(t))
            .map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
        </select>
      </div>
      <div className="editor-columns">
        <section className="panel raw-panel">
          <div className="editor-panel-title">
            <span className="editor-heading-icon">
              <Icon name="note" size={19} />
            </span>
            <div>
              <h2>{tr("The rough notes")}</h2>
              <p>{tr("No perfect sentences needed. Just get it down.")}</p>
            </div>
          </div>
          <textarea
            dir="auto"
            className="raw-textarea"
            aria-label={tr("Raw notes")}
            placeholder={tr("A thought, a conversation, a whole lecture. Start anywhere...")}
            value={note.raw}
            onChange={(e) => update({ raw: e.target.value })}
          />
          <div className="raw-footer">
            <span dir="auto">
              {note.raw.trim() ? note.raw.trim().split(/\s+/).length : 0}
              {tr("words")} <span>{tr("· Your original is always kept")}</span>
            </span>
            <Button variant="primary" disabled={aiState === "loading"} onClick={runAI}>
              <Icon name="spark" size={17} />
              {aiState === "loading" ? tr("Finding the clarity...") : tr("Structure with AI")}
            </Button>
          </div>
          <label className="simulate-control">
            <input
              type="checkbox"
              checked={simulateError}
              onChange={(e) => setSimulateError(e.target.checked)}
            />
            {tr("Demo: simulate an AI error")}
          </label>
        </section>
        <section className="panel structured-panel">
          <div className="editor-panel-title">
            <span className="editor-heading-icon ai">
              <Icon name="spark" size={19} />
            </span>
            <div>
              <h2>{tr("A little more clarity")}</h2>
              <p>{tr("Your thinking, organized. Always yours to edit.")}</p>
            </div>
            {aiState === "success" && <span className="type-label green">{tr("Ready")}</span>}
          </div>
          {aiState === "loading" ? (
            <div className="ai-loading" role="status">
              <span className="loading-spark">
                <Icon name="spark" size={30} />
              </span>
              <h3>{tr("Connecting the dots...")}</h3>
              <p>{tr("Your original notes are safe and sound.")}</p>
              {[85, 100, 65, 90, 75].map((w, i) => (
                <div className="skeleton" key={i} style={{ width: `${w}%` }} />
              ))}
            </div>
          ) : (
            <>
              {aiState === "error" && (
                <div className="ai-error" role="alert">
                  <strong>{tr("A small spark, not quite a flame.")}</strong>
                  <p>
                    {tr(
                      "We couldn’t structure this note. Your original is safe. Retry, use basic bullets, or add items manually below.",
                    )}
                  </p>
                  <div>
                    <button onClick={runAI}>{tr("Try again")}</button>
                    <button
                      onClick={() => {
                        update({
                          bullets: note.raw
                            .split(/\n|(?<=[.!?])\s+/)
                            .map((s) => s.trim())
                            .filter(Boolean),
                        });
                        setAiState("idle");
                      }}
                    >
                      {tr("Use basic bullets")}
                    </button>
                    <button
                      onClick={() => {
                        setAiState("idle");
                        update({ bullets: [...note.bullets, ""] });
                      }}
                    >
                      {tr("Enter manually")}
                    </button>
                  </div>
                </div>
              )}
              <div className="structured-section">
                <h3>
                  <Icon name="list" size={17} />
                  {tr("Bullet points ")}
                  <span>{note.bullets.length}</span>
                </h3>
                {itemList("bullets")}
              </div>
              <div className="structured-section">
                <h3>
                  <Icon name="spark" size={17} />
                  {tr("Key takeaways ")}
                  <span>{note.takeaways.length}</span>
                </h3>
                {itemList("takeaways")}
              </div>
              <div className="structured-section">
                <h3>
                  <Icon name="check" size={17} />
                  {tr("Next steps ")}
                  <span>{tasks.length}</span>
                </h3>
                {tasks.map((t) => (
                  <div className={`linked-task ${t.done ? "completed" : ""}`} key={t.id}>
                    <Icon name="check" size={16} />
                    <span dir="auto">{t.title}</span>
                    <small>{formatDate(t.due)}</small>
                  </div>
                ))}
                {generatedTasks.map((t, i) => (
                  <div className="suggested-task" key={i}>
                    <span>{t}</span>
                    <button
                      className="text-button"
                      onClick={() => {
                        onTask(t);
                        setGeneratedTasks((gs) => gs.filter((_, index) => index !== i));
                      }}
                    >
                      {tr("Add task")}
                      <Icon name="plus" size={13} />
                    </button>
                  </div>
                ))}
                <form
                  className="add-task-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (taskText.trim()) {
                      onTask(taskText.trim());
                      setTaskText("");
                    }
                  }}
                >
                  <input
                    dir="auto"
                    aria-label={tr("New linked task")}
                    placeholder={tr("What’s the next small step?")}
                    value={taskText}
                    onChange={(e) => setTaskText(e.target.value)}
                  />
                  <button className="icon-button" type="submit" aria-label={tr("Add task")}>
                    <Icon name="plus" size={17} />
                  </button>
                </form>
                {role === "Member" && (
                  <p className="subtle">{tr("New tasks are assigned to you.")}</p>
                )}
              </div>
            </>
          )}
        </section>
      </div>
      <div className="ai-disclaimer">
        <Icon name="spark" size={14} />
        {tr("A helpful starting point, not the final word. Always review AI-generated content.")}
      </div>
    </div>
  );
}

function TaskDetails({
  task,
  notes,
  members,
  role,
  onSave,
  onOpenNote,
  onDelete,
}: {
  task: Task;
  notes: Note[];
  members: string[];
  role: string;
  onSave: (task: Task) => void;
  onOpenNote: (id: number) => void;
  onDelete: () => void;
}) {
  const { space, user } = useWorkspace();
  const [draft, setDraft] = useState(task);
  return (
    <form
      className="task-details"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(draft);
      }}
    >
      <span
        className={`type-label ${draft.done ? "green" : draft.due < TODAY ? "orange" : "blue"}`}
      >
        <Icon name={draft.done ? "check" : "clock"} size={13} />
        {draft.done ? tr("Completed") : draft.due < TODAY ? tr("Overdue") : tr("Open task")}
      </span>
      <label className="task-title-label">
        {tr("Task title")}
        <input
          dir="auto"
          required
          value={draft.title}
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
        />
      </label>
      <label>
        {tr("Description")}
        <textarea
          dir="auto"
          value={draft.description}
          onChange={(e) => setDraft({ ...draft, description: e.target.value })}
          rows={5}
          placeholder={tr("A little context goes a long way...")}
        />
      </label>
      <label>
        {tr("Status")}
        <Select
          label={tr("Task status")}
          value={draft.done ? "Completed" : "Open"}
          onChange={(v) => setDraft({ ...draft, done: v === "Completed" })}
        >
          <option value="Open">{tr("Open")}</option>
          <option value="Completed">{tr("Completed")}</option>
        </Select>
      </label>
      <label>
        {tr("Due date")}
        <input
          type="date"
          required
          value={draft.due}
          onChange={(e) => setDraft({ ...draft, due: e.target.value })}
        />
      </label>
      {!space.personal && (
        <label>
          {tr("Assignee")}
          <Select
            label={tr("Task assignee")}
            value={draft.assignee}
            onChange={(v) => setDraft({ ...draft, assignee: v })}
          >
            {(role === "Member" ? [user.name] : members).map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </Select>
        </label>
      )}
      <label>
        {tr("Source note")}
        <Select
          label={tr("Source note")}
          value={String(draft.noteId)}
          onChange={(v) => setDraft({ ...draft, noteId: Number(v) })}
        >
          {notes.map((n) => (
            <option value={n.id} key={n.id}>
              {n.title || tr("Untitled note")}
            </option>
          ))}
        </Select>
      </label>
      <button className="text-button" type="button" onClick={() => onOpenNote(draft.noteId)}>
        {tr("Open source note")}
        <Icon name="arrow" size={15} />
      </button>
      <div className="created-by">
        <Icon name="users" size={15} />
        {tr("Created by ")}
        {task.creator}
      </div>
      <div className="task-detail-actions">
        <Button type="submit" variant="teal">
          {tr("Save changes")}
          <Icon name="check" size={17} />
        </Button>
        <button
          className="icon-button danger-text"
          type="button"
          aria-label={tr("Delete task")}
          onClick={onDelete}
        >
          <Icon name="trash" size={19} />
        </button>
      </div>
    </form>
  );
}

function Calendar({
  notes,
  tasks,
  tags,
  members,
  onNote,
  onTask,
  onNewNote,
  onNewTask,
  onMove,
}: {
  notes: Note[];
  tasks: Task[];
  tags: string[];
  members: string[];
  onNote: (id: number) => void;
  onTask: (id: number) => void;
  onNewNote: (date: string) => void;
  onNewTask: (date: string, noteId: number, title: string) => void;
  onMove: (id: number, date: string) => void;
}) {
  const { space } = useWorkspace();
  const [view, setView] = useState("Month");
  const [cursor, setCursor] = useState(new Date(2026, 2, 18));
  const [type, setType] = useState("All items");
  const [tag, setTag] = useState("All tags");
  const [assignee, setAssignee] = useState("Everyone");
  const [createDate, setCreateDate] = useState<string | null>(null);
  const [createType, setCreateType] = useState("Note");
  const [source, setSource] = useState(String(notes[0]?.id || ""));
  const [title, setTitle] = useState("");
  const [selectedDay, setSelectedDay] = useState(TODAY);
  const [detailNote, setDetailNote] = useState<Note | null>(null);
  const y = cursor.getFullYear(),
    m = cursor.getMonth();
  const first =
    view === "Month"
      ? new Date(y, m, 1 - new Date(y, m, 1).getDay())
      : view === "Week"
        ? new Date(y, m, cursor.getDate() - cursor.getDay())
        : cursor;
  const days = Array.from(
    {
      length:
        view === "Month"
          ? 35 + (new Date(y, m, 1).getDay() + new Date(y, m + 1, 0).getDate() > 35 ? 7 : 0)
          : view === "Week"
            ? 7
            : 1,
    },
    (_, i) => new Date(first.getFullYear(), first.getMonth(), first.getDate() + i),
  );
  const move = (amount: number) =>
    setCursor(
      new Date(
        y,
        view === "Month" ? m + amount : m,
        view === "Month" ? 1 : cursor.getDate() + amount * (view === "Week" ? 7 : 1),
      ),
    );
  const dateNotes = (key: string) =>
    notes.filter(
      (n) =>
        !n.archived &&
        n.date === key &&
        type !== "Tasks only" &&
        (tag === "All tags" || n.tags.includes(tag)) &&
        assignee === "Everyone",
    );
  const dateTasks = (key: string) =>
    tasks.filter(
      (t) =>
        t.due === key &&
        type !== "Notes only" &&
        (assignee === "Everyone" || t.assignee === assignee) &&
        (tag === "All tags" || notes.find((n) => n.id === t.noteId)?.tags.includes(tag)),
    );
  const event = (item: Note | Task, isTask: boolean) => {
    const t = item as Task;
    return (
      <button
        key={`${isTask ? "t" : "n"}${item.id}`}
        draggable={isTask}
        onDragStart={(e) => {
          if (isTask) e.dataTransfer.setData("text/plain", String(item.id));
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (isTask) onTask(item.id);
          else setDetailNote(item as Note);
        }}
        className={`calendar-event ${isTask ? (t.done ? "event-done" : t.due < TODAY ? "event-overdue" : "event-upcoming") : "event-note"}`}
        title={`${tr(isTask ? t.done ? "Completed task" : t.due < TODAY ? "Overdue task" : "Upcoming task" : "Note")}: ${item.title}`}
      >
        <Icon name={isTask ? "check" : "note"} size={12} />
        <span dir="auto">{item.title || tr("Untitled note")}</span>
        {isTask && t.due < TODAY && !t.done && <small>{tr("Overdue")}</small>}
      </button>
    );
  };
  return (
    <>
      <div className="calendar-controls">
        <div className="calendar-navigation">
          <h2>
            {cursor.toLocaleDateString(
              getLocale(),
              view === "Day"
                ? { month: "long", day: "numeric", year: "numeric" }
                : { month: "long", year: "numeric" },
            )}
          </h2>
          <button
            className="icon-button"
            aria-label={tr("Previous period")}
            onClick={() => move(-1)}
          >
            <Icon name="chevron" size={17} className="rotate-180" />
          </button>
          <button className="icon-button" aria-label={tr("Next period")} onClick={() => move(1)}>
            <Icon name="chevron" size={17} />
          </button>
          <Button
            onClick={() => {
              setCursor(new Date(2026, 2, 18));
              setSelectedDay(TODAY);
            }}
          >
            {tr("Today")}
          </Button>
        </div>
        <div className="segmented">
          {["Month", "Week", "Day"].map((v) => (
            <button className={view === v ? "selected" : ""} key={v} onClick={() => setView(v)}>
              {tr(v)}
            </button>
          ))}
        </div>
      </div>
      <div className="calendar-filter-row">
        <div className="filter-group">
          <Icon name="filter" size={17} />
          <Select label={tr("Calendar item type")} value={type} onChange={setType}>
            <option value="All items">{tr("All items")}</option>
            <option value="Notes only">{tr("Notes only")}</option>
            <option value="Tasks only">{tr("Tasks only")}</option>
          </Select>
          <Select label={tr("Calendar tag")} value={tag} onChange={setTag}>
            <option value="All tags">{tr("All tags")}</option>
            {tags.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </Select>
          {!space.personal && (
            <Select label={tr("Calendar assignee")} value={assignee} onChange={setAssignee}>
              <option value="Everyone">{tr("Everyone")}</option>
              {members.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </Select>
          )}
        </div>
        <div className="calendar-legend">
          <span>
            <i className="blue" />
            {tr("Notes")}
          </span>
          <span>
            <i className="yellow" />
            {tr("Upcoming")}
          </span>
          <span>
            <i className="orange" />
            {tr("Overdue")}
          </span>
        </div>
      </div>
      <div className={`calendar-grid-panel panel calendar-${view.toLowerCase()}`}>
        <div
          className="calendar-weekdays"
          style={{ gridTemplateColumns: `repeat(${view === "Day" ? 1 : 7}, 1fr)` }}
        >
          {(view === "Day"
            ? [cursor.toLocaleDateString(getLocale(), { weekday: "long" })]
            : Array.from({ length: 7 }, (_, i) =>
                new Date(2026, 2, 15 + i).toLocaleDateString(getLocale(), { weekday: "short" }),
              )
          ).map((d) => (
            <span key={d}>{d}</span>
          ))}
        </div>
        <div
          className="full-calendar-grid"
          style={{ gridTemplateColumns: `repeat(${view === "Day" ? 1 : 7}, 1fr)` }}
        >
          {days.map((date) => {
            const key = dateKey(date);
            return (
              <div
                className={`calendar-cell ${date.getMonth() !== m ? "outside" : ""} ${key === TODAY ? "is-today" : ""} ${key === selectedDay ? "day-selected" : ""}`}
                key={key}
                tabIndex={0}
                role="button"
                aria-label={tr("{p0}. Create a note or task.", { p0: formatDate(key) })}
                onClick={() => {
                  setSelectedDay(key);
                  if (window.innerWidth > 650) setCreateDate(key);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    setSelectedDay(key);
                    setCreateDate(key);
                  }
                }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const id = Number(e.dataTransfer.getData("text/plain"));
                  if (tasks.some((t) => t.id === id)) onMove(id, key);
                }}
              >
                <div className="cell-day">
                  <span>{localNumber(date.getDate())}</span>
                  {key === TODAY && <small>{tr("Today")}</small>}
                  <Icon name="plus" size={13} />
                </div>
                <div className="cell-events">
                  {dateNotes(key).map((n) => event(n, false))}
                  {dateTasks(key).map((t) => event(t, true))}
                </div>
                <div className="mobile-event-dots">
                  {dateNotes(key).length > 0 && <i className="blue" />}
                  {dateTasks(key).length > 0 && <i className="yellow" />}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <p className="calendar-hint">
        <Icon name="calendar" size={14} />
        {tr("Click an empty day to add a note or task. Drag a task to reschedule it.")}
      </p>
      <section className="mobile-agenda panel">
        <div className="section-title">
          <h2>{formatDate(selectedDay, { weekday: "long", month: "short", day: "numeric" })}</h2>
          <button
            className="icon-button"
            aria-label={tr("Add calendar item")}
            onClick={() => setCreateDate(selectedDay)}
          >
            <Icon name="plus" size={19} />
          </button>
        </div>
        {dateNotes(selectedDay).map((n) => event(n, false))}
        {dateTasks(selectedDay).map((t) => event(t, true))}
        {!dateNotes(selectedDay).length && !dateTasks(selectedDay).length && (
          <p className="subtle">{tr("A little room for something new.")}</p>
        )}
      </section>
      {createDate && (
        <div className="modal-backdrop">
          <form
            className="modal calendar-create"
            onSubmit={(e) => {
              e.preventDefault();
              if (createType === "Note") onNewNote(createDate);
              else onNewTask(createDate, Number(source), title);
              setCreateDate(null);
              setTitle("");
            }}
          >
            <div className="section-title">
              <h2>{tr("Make a little space.")}</h2>
              <button
                type="button"
                className="icon-button"
                aria-label={tr("Close")}
                onClick={() => setCreateDate(null)}
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <p>{formatDate(createDate, { weekday: "long", month: "long", day: "numeric" })}</p>
            <label>
              {tr("What would you like to add?")}
              <Select label={tr("Create item type")} value={createType} onChange={setCreateType}>
                <option value="Note">{tr("Note")}</option>
                <option value="Task">{tr("Task")}</option>
              </Select>
            </label>
            {createType === "Task" && (
              <>
                <label>
                  {tr("Task title")}
                  <input
                    dir="auto"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={tr("Your next small step...")}
                  />
                </label>
                <label>
                  {tr("Link to a note")}
                  <Select label={tr("Task source note")} value={source} onChange={setSource}>
                    {notes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.title || tr("Untitled note")}
                      </option>
                    ))}
                  </Select>
                </label>
                <p className="subtle">
                  {tr("Every task stays connected to the thought behind it.")}
                </p>
              </>
            )}
            <Button type="submit" variant="primary" disabled={createType === "Task" && !source}>
              <Icon name="plus" size={16} />
              {tr("Create ")}
              {tr(createType.toLowerCase())}
            </Button>
          </form>
        </div>
      )}
      {detailNote && (
        <>
          <div className="panel-backdrop" onClick={() => setDetailNote(null)} />
          <aside className="detail-panel calendar-note-detail">
            <div className="detail-header">
              <span className="eyebrow">{tr("A THOUGHT WORTH KEEPING")}</span>
              <button
                className="icon-button"
                aria-label={tr("Close note details")}
                onClick={() => setDetailNote(null)}
              >
                <Icon name="close" />
              </button>
            </div>
            <span className={`type-label ${typeStyles[detailNote.type]}`}>
              {tr(detailNote.type)}
            </span>
            <h2>{detailNote.title || tr("Untitled note")}</h2>
            <span className="subtle">
              <Icon name="calendar" size={15} />
              {formatDate(detailNote.date)}
            </span>
            <p dir="auto">{detailNote.raw || tr("No notes yet.")}</p>
            <div className="tag-row">
              {detailNote.tags.map((t) => (
                <span className="tag" key={t}>
                  {t}
                </span>
              ))}
            </div>
            <Button variant="teal" onClick={() => onNote(detailNote.id)}>
              {tr("Open source note")}
              <Icon name="arrow" size={16} />
            </Button>
          </aside>
        </>
      )}
    </>
  );
}
