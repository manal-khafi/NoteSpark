import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { getLocale, t as tr } from "./i18n";
import { notificationText, relativeTime } from "./notificationText";
import type { NotificationText } from "./notificationText";
import { useWorkspace } from "./WorkspaceHub";
import * as invitationService from "./services/invitationService";
import * as notificationService from "./services/notificationService";
import type { ApiError } from "./services/api";
import type { AppNotification, MyInvitation } from "./types/notificationTypes";
import type { AcceptedInvitation } from "./types/invitationTypes";

// Real (server) notifications: the bell with its unread count and panel, the Notifications
// page list and the pending invitations block. The demo keeps its own demo notifications.

const POLL_MS = 30_000;

export type NotificationFeed = ReturnType<typeof useNotificationFeed>;

// One feed per app screen. Polls the unread count every 30 seconds while the tab is visible
// (and at once when it becomes visible again); the list is only fetched when it is shown.
export function useNotificationFeed(enabled: boolean) {
  const [count, setCount] = useState(0);
  const [items, setItems] = useState<AppNotification[]>([]);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [listState, setListState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [invitations, setInvitations] = useState<MyInvitation[] | null>(null);
  const listShown = useRef(0);
  const lastCount = useRef<number | null>(null);

  const loadList = useCallback(async () => {
    try {
      const page = await notificationService.listNotifications();
      setItems(page.notifications);
      setNextCursor(page.nextCursor);
      setListState("ready");
    } catch {
      setListState("error");
    }
  }, []);

  const loadInvitations = useCallback(async () => {
    try {
      setInvitations(await notificationService.myInvitations());
    } catch {
      setInvitations((current) => current ?? []);
    }
  }, []);

  const refreshCount = useCallback(async () => {
    try {
      const next = await notificationService.unreadCount();
      setCount(next);
      // Something changed while the list is on screen: show it.
      if (lastCount.current !== null && next !== lastCount.current && listShown.current > 0) {
        void loadList();
        void loadInvitations();
      }
      lastCount.current = next;
    } catch {
      // Keeps the last count; the next poll tries again.
    }
  }, [loadInvitations, loadList]);

  useEffect(() => {
    if (!enabled) return;
    let timer: number | undefined;
    const start = () => {
      window.clearInterval(timer);
      timer = window.setInterval(() => void refreshCount(), POLL_MS);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void refreshCount();
        start();
      } else {
        window.clearInterval(timer);
      }
    };
    void refreshCount();
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled, refreshCount]);

  // A list (panel or page) is on screen while show() is held.
  const show = useCallback(() => {
    listShown.current += 1;
    // Never shows an old empty list as "all caught up" while the fresh one loads.
    setListState("loading");
    void loadList();
    void loadInvitations();
    return () => {
      listShown.current -= 1;
    };
  }, [loadInvitations, loadList]);

  const loadMore = useCallback(async () => {
    if (!nextCursor) return;
    try {
      const page = await notificationService.listNotifications(nextCursor);
      setItems((current) => [...current, ...page.notifications.filter((n) => !current.some((c) => c.id === n.id))]);
      setNextCursor(page.nextCursor);
    } catch {
      setListState("error");
    }
  }, [nextCursor]);

  const read = useCallback(
    async (id: number) => {
      setItems((current) => current.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
      setCount((c) => Math.max(0, c - 1));
      try {
        await notificationService.markRead(id);
      } finally {
        void refreshCount();
      }
    },
    [refreshCount],
  );

  const readAll = useCallback(async () => {
    setItems((current) => current.map((n) => ({ ...n, isRead: true })));
    setCount(0);
    try {
      await notificationService.markAllRead();
    } finally {
      void refreshCount();
    }
  }, [refreshCount]);

  const dismiss = useCallback(
    async (id: number) => {
      setItems((current) => current.filter((n) => n.id !== id));
      try {
        await notificationService.dismiss(id);
      } finally {
        void refreshCount();
      }
    },
    [refreshCount],
  );

  // After an invitation was answered (or turned out to be gone): drop it everywhere.
  const invitationAnswered = useCallback(
    (invitationId: number) => {
      setItems((current) =>
        current.filter((n) => !(n.type === "INVITATION_RECEIVED" && n.payload.invitationId === invitationId)),
      );
      setInvitations((current) => current?.filter((i) => i.id !== invitationId) ?? current);
      void refreshCount();
    },
    [refreshCount],
  );

  return {
    count,
    items,
    nextCursor,
    listState,
    invitations,
    show,
    loadMore,
    read,
    readAll,
    dismiss,
    invitationAnswered,
    refreshCount,
  };
}

// Accepting and declining an invitation by id (from the bell or the invitations block).
function useInvitationAnswer(feed: NotificationFeed, onNotify: (message: string) => void) {
  const hub = useWorkspace();
  const [busy, setBusy] = useState<{ id: number; action: "accept" | "decline" } | null>(null);
  const [errors, setErrors] = useState<Record<number, string>>({});

  const answer = async (invitationId: number, action: "accept" | "decline") => {
    if (busy) return;
    setBusy({ id: invitationId, action });
    setErrors((e) => ({ ...e, [invitationId]: "" }));
    try {
      if (action === "accept") {
        const result: AcceptedInvitation = await notificationService.acceptInvitation(invitationId);
        const name = result.workspace.name;
        feed.invitationAnswered(invitationId);
        // Switches to the workspace (the app reloads its screen there).
        await hub.joinWorkspace(
          result.workspace,
          result.alreadyMember
            ? tr("You’re already a member of {p0}.", { p0: name })
            : result.teamRemoved
              ? tr("You joined {p0}. The team you were invited to no longer exists.", { p0: name })
              : tr("You joined {p0}.", { p0: name }),
        );
        return;
      }
      await notificationService.declineInvitation(invitationId);
      feed.invitationAnswered(invitationId);
      onNotify(tr("Invitation declined."));
    } catch (error) {
      const failure = error as Partial<ApiError>;
      const reason = invitationService.invitationErrorState(error);
      const message =
        failure.status === 404
          ? tr("This invitation is no longer available.")
          : reason === "expired"
            ? tr("This invitation has expired.")
            : reason === "cancelled"
              ? tr("This invitation was cancelled.")
              : reason === "accepted"
                ? tr("This invitation was already used.")
                : reason === "declined"
                  ? tr("This invitation was declined.")
                  : reason === "network"
                    ? tr("We couldn’t reach the server. Check your connection and try again.")
                    : tr("Something went wrong. Please try again.");
      if (failure.status === 404 || invitationService.FINAL_STATES.includes(reason)) {
        // It can't be answered any more: it leaves the list, so the message goes in a toast.
        onNotify(message);
        feed.invitationAnswered(invitationId);
      } else {
        setErrors((e) => ({ ...e, [invitationId]: message }));
      }
    }
    setBusy(null);
  };
  return { busy, errors, answer };
}

function Glyph({ name }: { name: NotificationText["icon"] | "bell" | "close" | "check" }) {
  const paths: Record<string, ReactNode> = {
    bell: (
      <>
        <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
        <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
      </>
    ),
    close: <path d="M18 6 6 18M6 6l12 12" />,
    check: <path d="m5 12 5 5L20 7" />,
    comment: <path d="M21 12a8 8 0 0 1-8 8H4l2-3.2A8 8 0 1 1 21 12Z" />,
    invite: (
      <>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="m3 7 9 6 9-6" />
      </>
    ),
    people: (
      <>
        <circle cx="9" cy="8" r="3" />
        <path d="M3 20a6 6 0 0 1 12 0M16 4a3 3 0 0 1 0 6M21 20a6 6 0 0 0-4-5.6" />
      </>
    ),
    team: (
      <>
        <circle cx="12" cy="7" r="3" />
        <circle cx="5" cy="10" r="2" />
        <circle cx="19" cy="10" r="2" />
        <path d="M7 20a5 5 0 0 1 10 0M2 19a3 3 0 0 1 4-3M22 19a3 3 0 0 0-4-3" />
      </>
    ),
    role: <path d="m12 3 2.6 5.6 6.1.6-4.6 4.1 1.3 6-5.4-3.1-5.4 3.1 1.3-6-4.6-4.1 6.1-.6Z" />,
    leave: (
      <>
        <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11" />
      </>
    ),
    task: (
      <>
        <rect x="3" y="3" width="18" height="18" rx="4" />
        <path d="m8 12 3 3 5-6" />
      </>
    ),
  };
  return (
    <svg
      width={18}
      height={18}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

const badgeText = (count: number) => (count > 99 ? "99+" : new Intl.NumberFormat(getLocale()).format(count));

type ItemProps = {
  notification: AppNotification;
  feed: NotificationFeed;
  answers: ReturnType<typeof useInvitationAnswer>;
  onOpen: (notification: AppNotification, text: NotificationText) => void;
};

function NotificationItem({ notification, feed, answers, onOpen }: ItemProps) {
  const text = notificationText(notification);
  const invitationId = text.target.kind === "invitation" ? text.target.invitationId : null;
  const busy = invitationId !== null && answers.busy?.id === invitationId ? answers.busy.action : null;
  const error = invitationId !== null ? answers.errors[invitationId] : "";
  return (
    <li className={`server-notification ${notification.isRead ? "" : "unread"}`}>
      <button
        type="button"
        className="server-notification-main"
        onClick={() => onOpen(notification, text)}
        aria-label={notification.isRead ? undefined : `${tr("Unread")}: ${text.title}`}
      >
        <span className={`notification-icon ${text.icon}`}>
          <Glyph name={text.icon} />
        </span>
        <span className="server-notification-text">
          <strong dir="auto">
            {text.title}
            {!notification.isRead && <i aria-hidden="true" />}
          </strong>
          {text.body && <span dir="auto">{text.body}</span>}
          <time dateTime={notification.createdAt} title={new Date(notification.createdAt).toLocaleString(getLocale())}>
            {relativeTime(notification.createdAt)}
          </time>
        </span>
      </button>
      <button
        type="button"
        className="server-notification-dismiss"
        aria-label={tr("Dismiss notification: {title}", { title: text.title })}
        onClick={() => void feed.dismiss(notification.id)}
      >
        <Glyph name="close" />
      </button>
      {invitationId !== null && (
        <div className="server-notification-actions">
          <button
            type="button"
            className="button primary"
            disabled={!!answers.busy}
            onClick={() => void answers.answer(invitationId, "accept")}
          >
            {busy === "accept" ? tr("Joining…") : tr("Accept")}
          </button>
          <button
            type="button"
            className="button"
            disabled={!!answers.busy}
            onClick={() => void answers.answer(invitationId, "decline")}
          >
            {busy === "decline" ? tr("Declining…") : tr("Decline")}
          </button>
          {error && (
            <p className="server-notification-error" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </li>
  );
}

// Opening a notification: marks it read, then goes where it points.
function useOpenNotification(feed: NotificationFeed, onNotify: (m: string) => void, onInvitations: () => void) {
  const hub = useWorkspace();
  return (notification: AppNotification, text: NotificationText) => {
    if (!notification.isRead) void feed.read(notification.id);
    if (text.target.kind === "workspace") {
      if (!hub.openWorkspacePage(text.target.workspaceId, "Workspace")) {
        onNotify(tr("This workspace is no longer available."));
      }
    } else if (text.target.kind === "task" || text.target.kind === "note") {
      // The page opens that task's panel or that note (or says it is gone), at the comment if any.
      const { target } = text;
      const item = target.kind === "task" ? `Tasks:${target.taskId}` : `Notes:${target.noteId}`;
      if (!hub.openWorkspacePage(target.workspaceId, target.commentId ? `${item}:${target.commentId}` : item)) {
        onNotify(tr("This workspace is no longer available."));
      }
    } else if (text.target.kind === "invitation") {
      onInvitations();
    }
  };
}

function NotificationList({
  feed,
  answers,
  onOpen,
  compact,
}: {
  feed: NotificationFeed;
  answers: ReturnType<typeof useInvitationAnswer>;
  onOpen: ItemProps["onOpen"];
  compact?: boolean;
}) {
  if ((feed.listState === "loading" || feed.listState === "idle") && !feed.items.length) {
    return <p className="server-notifications-state">{tr("Loading…")}</p>;
  }
  if (feed.listState === "error" && !feed.items.length) {
    return (
      <p className="server-notifications-state" role="alert">
        {tr("Notifications couldn’t be loaded. Please try again.")}
      </p>
    );
  }
  if (!feed.items.length) {
    return (
      <div className="server-notifications-empty">
        <span className="notification-icon">
          <Glyph name="bell" />
        </span>
        <strong>{tr("You’re all caught up.")}</strong>
        <span>{tr("New updates about your workspaces will appear here.")}</span>
      </div>
    );
  }
  return (
    <>
      <ul className={`server-notifications ${compact ? "compact" : ""}`}>
        {feed.items.map((n) => (
          <NotificationItem key={n.id} notification={n} feed={feed} answers={answers} onOpen={onOpen} />
        ))}
      </ul>
      {feed.nextCursor && (
        <button type="button" className="text-button server-notifications-more" onClick={() => void feed.loadMore()}>
          {tr("Show older notifications")}
        </button>
      )}
    </>
  );
}

// The bell in the top bar: the unread badge and a panel (popover on desktop, sheet on mobile).
export function NotificationBell({
  feed,
  onNotify,
  onShowAll,
  onInvitations,
}: {
  feed: NotificationFeed;
  onNotify: (message: string) => void;
  onShowAll: () => void;
  onInvitations: () => void;
}) {
  const [open, setOpen] = useState(false);
  const bell = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const answers = useInvitationAnswer(feed, onNotify);
  const close = useCallback((returnFocus = true) => {
    setOpen(false);
    if (returnFocus) bell.current?.focus();
  }, []);
  const openNotification = useOpenNotification(feed, onNotify, () => {
    close(false);
    onInvitations();
  });
  const { show } = feed;

  useEffect(() => {
    if (!open) return;
    const release = show();
    panel.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
      }
    };
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !bell.current?.contains(target)) close(false);
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      release();
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open, show, close]);

  const label = tr("Notifications, {p0} unread", { p0: feed.count });
  return (
    <div className="dropdown-parent notification-bell">
      <button
        ref={bell}
        type="button"
        className="icon-button bell-button"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? "notification-panel" : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        <Glyph name="bell" />
        {feed.count > 0 && (
          <b className="bell-badge" aria-hidden="true">
            {badgeText(feed.count)}
          </b>
        )}
      </button>
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {feed.count > 0 ? tr("{count} unread notifications", { count: feed.count }) : ""}
      </span>
      {open && (
        <>
          <div className="notification-sheet-backdrop" aria-hidden="true" onClick={() => close()} />
          <div
            ref={panel}
            id="notification-panel"
            className="notification-popover"
            role="dialog"
            aria-label={tr("Notifications")}
            tabIndex={-1}
          >
            <div className="notification-popover-head">
              <h2>{tr("Notifications")}</h2>
              <div>
                {feed.count > 0 && (
                  <button type="button" className="text-button" onClick={() => void feed.readAll()}>
                    <Glyph name="check" />
                    {tr("Mark all as read")}
                  </button>
                )}
                <button
                  type="button"
                  className="icon-button"
                  aria-label={tr("Close notifications")}
                  onClick={() => close()}
                >
                  <Glyph name="close" />
                </button>
              </div>
            </div>
            <div className="notification-popover-body">
              <NotificationList
                feed={feed}
                answers={answers}
                onOpen={(notification, text) => {
                  openNotification(notification, text);
                  // Or this panel would cover the task or note it opened (all of it on a phone).
                  if (text.target.kind === "task" || text.target.kind === "note") close(false);
                }}
                compact
              />
            </div>
            <button
              type="button"
              className="notification-popover-all"
              onClick={() => {
                close(false);
                onShowAll();
              }}
            >
              {tr("See all notifications")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// The Notifications page for real accounts: pending invitations, then every notification.
export function ServerNotificationsPage({
  feed,
  onNotify,
  focusInvitations,
}: {
  feed: NotificationFeed;
  onNotify: (message: string) => void;
  focusInvitations: boolean;
}) {
  const answers = useInvitationAnswer(feed, onNotify);
  const block = useRef<HTMLElement>(null);
  const openNotification = useOpenNotification(feed, onNotify, () =>
    block.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
  );
  const { show } = feed;
  useEffect(() => show(), [show]);
  useEffect(() => {
    if (focusInvitations && feed.invitations !== null) {
      block.current?.scrollIntoView({ block: "start" });
      block.current?.focus();
    }
  }, [focusInvitations, feed.invitations]);

  const invitations = feed.invitations ?? [];
  const unread = feed.items.filter((n) => !n.isRead).length;
  return (
    <>
      <section ref={block} className="panel hub-incoming" id="my-invitations" tabIndex={-1} aria-labelledby="my-invitations-title">
        <div className="section-title">
          <h2 id="my-invitations-title">
            {tr("Workspace invitations ")}
            <span className="section-count">{invitations.length}</span>
          </h2>
        </div>
        {invitations.length ? (
          invitations.map((i) => {
            const busy = answers.busy?.id === i.id ? answers.busy.action : null;
            return (
              <div className="hub-incoming-row" key={i.id}>
                <span className="avatar peach" aria-hidden="true">
                  {i.inviterFirstName.slice(0, 1).toUpperCase()}
                </span>
                <div>
                  <strong dir="auto">
                    {tr("{inviter} invited you to {workspace}", { inviter: i.inviterFirstName, workspace: i.workspaceName })}
                  </strong>
                  <p>
                    {i.workspaceRole === "admin" ? tr("Admin") : tr("Member")}
                    {i.team ? ` · ${i.team.name} (${i.team.role === "lead" ? tr("Team Lead") : tr("Member")})` : ""}
                    {" · "}
                    {tr("Expires {date}", { date: new Date(i.expiresAt).toLocaleDateString(getLocale()) })}
                  </p>
                  {answers.errors[i.id] && (
                    <p className="server-notification-error" role="alert">
                      {answers.errors[i.id]}
                    </p>
                  )}
                </div>
                <div className="hub-incoming-actions">
                  <button
                    type="button"
                    className="button primary"
                    disabled={!!answers.busy}
                    onClick={() => void answers.answer(i.id, "accept")}
                  >
                    {busy === "accept" ? tr("Joining…") : tr("Accept")}
                  </button>
                  <button
                    type="button"
                    className="button"
                    disabled={!!answers.busy}
                    onClick={() => void answers.answer(i.id, "decline")}
                  >
                    {busy === "decline" ? tr("Declining…") : tr("Decline")}
                  </button>
                </div>
              </div>
            );
          })
        ) : (
          <p className="subtle hub-incoming-empty">{tr("No pending invitations.")}</p>
        )}
      </section>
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
        <NotificationList feed={feed} answers={answers} onOpen={openNotification} />
      </div>
    </>
  );
}
