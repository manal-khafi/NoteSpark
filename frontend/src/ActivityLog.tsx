import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { auditCategory, auditSentence } from "./auditText";
import type { AuditCategoryIcon } from "./auditText";
import { getLocale, t as tr } from "./i18n";
import { relativeTime } from "./notificationText";
import * as auditService from "./services/auditService";
import * as memberService from "./services/memberService";
import { AUDIT_FILTER_CATEGORIES } from "./types/auditTypes";
import type { AuditEntry, AuditFilters, AuditPage } from "./types/auditTypes";
import type { Member } from "./types/memberTypes";
import "./activity.css";

// The Activity section of a team workspace (admins only) and the account activity in Settings.
// Real data only: the demo keeps its own audit screen.

const CATEGORY_LABELS: Record<string, string> = {
  workspace: "Workspace",
  members: "Members",
  teams: "Teams",
  invitations: "Invitations",
  notes: "Notes",
  tasks: "Tasks",
};

function CategoryIcon({ category }: { category: AuditCategoryIcon }) {
  const paths: Record<AuditCategoryIcon, ReactNode> = {
    workspace: (
      <>
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </>
    ),
    members: (
      <>
        <circle cx="9" cy="8" r="3" />
        <path d="M3 20a6 6 0 0 1 12 0M16 4a3 3 0 0 1 0 6M21 20a6 6 0 0 0-4-5.6" />
      </>
    ),
    teams: (
      <>
        <circle cx="12" cy="7" r="3" />
        <circle cx="5" cy="10" r="2" />
        <circle cx="19" cy="10" r="2" />
        <path d="M7 20a5 5 0 0 1 10 0M2 19a3 3 0 0 1 4-3M22 19a3 3 0 0 0-4-3" />
      </>
    ),
    invitations: (
      <>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="m3 7 9 6 9-6" />
      </>
    ),
    notes: (
      <>
        <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
        <path d="M14 3v6h6M8 13h8M8 17h5" />
      </>
    ),
    tasks: (
      <>
        <rect x="3" y="3" width="18" height="18" rx="4" />
        <path d="m8 12 3 3 5-6" />
      </>
    ),
    account: (
      <>
        <rect x="5" y="11" width="14" height="9" rx="2" />
        <path d="M8 11V8a4 4 0 0 1 8 0v3" />
      </>
    ),
    other: <circle cx="12" cy="12" r="8" />,
  };
  return (
    <span className={`activity-icon ${category}`} aria-hidden="true">
      <svg width={17} height={17} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
        {paths[category]}
      </svg>
    </span>
  );
}

export function ActivityItem({ entry }: { entry: AuditEntry }) {
  const exact = new Date(entry.createdAt).toLocaleString(getLocale(), { dateStyle: "medium", timeStyle: "short" });
  return (
    <li className="activity-item">
      <CategoryIcon category={auditCategory(entry.action)} />
      <div>
        <p dir="auto">{auditSentence(entry)}</p>
        <time dateTime={entry.createdAt} title={exact}>
          {relativeTime(entry.createdAt)}
          <span className="sr-only"> ({exact})</span>
        </time>
      </div>
    </li>
  );
}

function Skeleton({ rows = 4 }: { rows?: number }) {
  return (
    <ul className="activity-list" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <li className="activity-item skeleton" key={i}>
          <span className="activity-icon" />
          <div>
            <span className="skeleton-line" style={{ width: `${70 - i * 9}%` }} />
            <span className="skeleton-line short" />
          </div>
        </li>
      ))}
    </ul>
  );
}

type Load = "loading" | "ready" | "error";

// Pages of entries with "Load more". `fetchPage` changes when the filters change.
function usePages(fetchPage: (cursor: number | null) => Promise<AuditPage>) {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [state, setState] = useState<Load>("loading");
  const [more, setMore] = useState<"idle" | "loading" | "error">("idle");
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(0);

  useEffect(() => {
    const request = ++latest.current;
    setState("loading");
    setMore("idle");
    fetchPage(null)
      .then((page) => {
        if (request !== latest.current) return;
        setEntries(page.entries);
        setNextCursor(page.nextCursor);
        setState("ready");
      })
      .catch(() => {
        if (request === latest.current) setState("error");
      });
  }, [fetchPage, attempt]);

  const loadMore = async () => {
    if (!nextCursor || more === "loading") return;
    const request = latest.current;
    setMore("loading");
    try {
      const page = await fetchPage(nextCursor);
      if (request !== latest.current) return;
      setEntries((current) => [...current, ...page.entries]);
      setNextCursor(page.nextCursor);
      setMore("idle");
    } catch {
      if (request === latest.current) setMore("error");
    }
  };
  return { entries, nextCursor, state, more, loadMore, retry: () => setAttempt((n) => n + 1) };
}

function PagedList({
  pages,
  empty,
  errorText,
}: {
  pages: ReturnType<typeof usePages>;
  empty: string;
  errorText: string;
}) {
  if (pages.state === "loading") {
    return (
      <div role="status" aria-label={tr("Loading activity…")}>
        <Skeleton />
      </div>
    );
  }
  if (pages.state === "error") {
    return (
      <div className="activity-state" role="alert">
        <p>{errorText}</p>
        <button type="button" className="button" onClick={pages.retry}>
          {tr("Try again")}
        </button>
      </div>
    );
  }
  if (!pages.entries.length) return <p className="activity-state">{empty}</p>;
  return (
    <>
      <ul className="activity-list">
        {pages.entries.map((entry) => (
          <ActivityItem entry={entry} key={entry.id} />
        ))}
      </ul>
      {pages.nextCursor && (
        <div className="activity-more">
          <button type="button" className="button" onClick={() => void pages.loadMore()} disabled={pages.more === "loading"}>
            {pages.more === "loading" ? tr("Loading…") : tr("Load more")}
          </button>
          {pages.more === "error" && (
            <span className="activity-error" role="alert">
              {tr("More activity couldn’t be loaded. Please try again.")}
            </span>
          )}
        </div>
      )}
    </>
  );
}

const NO_FILTERS: AuditFilters = { category: "", actorId: null, from: "", to: "" };

// The workspace's Activity section, for admins of a team workspace.
export function WorkspaceActivity({ workspaceId }: { workspaceId: number }) {
  const [filters, setFilters] = useState<AuditFilters>(NO_FILTERS);
  const [members, setMembers] = useState<Member[]>([]);
  const id = useId();
  useEffect(() => {
    memberService
      .listMembers(workspaceId)
      .then(setMembers)
      .catch(() => setMembers([]));
  }, [workspaceId]);
  // The "to" date can't be before the "from" date (nothing is asked of the server then).
  const badRange = !!filters.from && !!filters.to && filters.from > filters.to;
  const fetchPage = useCallback(
    (cursor: number | null) =>
      badRange
        ? Promise.resolve({ entries: [], nextCursor: null })
        : auditService.listWorkspaceActivity(workspaceId, filters, cursor),
    [workspaceId, filters, badRange],
  );
  const pages = usePages(fetchPage);
  const filtered = JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);
  const set = (patch: Partial<AuditFilters>) => setFilters((f) => ({ ...f, ...patch }));

  return (
    <section className="panel activity-panel" aria-labelledby={`${id}-title`}>
      <div className="section-title">
        <h2 id={`${id}-title`}>{tr("Activity")}</h2>
        <span className="subtle">{tr("Who did what in this workspace. Only admins see this.")}</span>
      </div>
      <div className="activity-filters">
        <label>
          <span>{tr("Type")}</span>
          <select value={filters.category} onChange={(e) => set({ category: e.target.value as AuditFilters["category"] })}>
            <option value="">{tr("All activity")}</option>
            {AUDIT_FILTER_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {tr(CATEGORY_LABELS[c])}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{tr("Member")}</span>
          <select
            value={filters.actorId ?? ""}
            onChange={(e) => set({ actorId: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">{tr("Everyone")}</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {`${m.firstName} ${m.lastName}`.trim()}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{tr("From")}</span>
          <input type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => set({ from: e.target.value })} />
        </label>
        <label>
          <span>{tr("To")}</span>
          <input type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => set({ to: e.target.value })} />
        </label>
        {filtered && (
          <button type="button" className="text-button" onClick={() => setFilters(NO_FILTERS)}>
            {tr("Clear filters")}
          </button>
        )}
      </div>
      {badRange ? (
        <p className="activity-state" role="alert">
          {tr("The end date must be after the start date.")}
        </p>
      ) : (
        <PagedList
          pages={pages}
          empty={filtered ? tr("No activity matches these filters.") : tr("No activity yet.")}
          errorText={tr("The activity couldn’t be loaded. Please try again.")}
        />
      )}
    </section>
  );
}

// Settings: the user's own recent account events.
export function AccountActivity() {
  const fetchPage = useCallback((cursor: number | null) => auditService.listMyActivity(cursor), []);
  const pages = usePages(fetchPage);
  const id = useId();
  return (
    <section className="account-activity" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>{tr("Recent account activity")}</h3>
      <p className="settings-help">{tr("Sign-ups, password changes and other changes to your account. Only you see this.")}</p>
      <PagedList
        pages={pages}
        empty={tr("No account activity yet.")}
        errorText={tr("Your account activity couldn’t be loaded. Please try again.")}
      />
    </section>
  );
}
