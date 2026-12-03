import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../lib/prismaClient";
import {
  ACCOUNT_AUDIT_ACTIONS,
  AUDIT_ACTIONS,
  WORKSPACE_AUDIT_ACTIONS,
  auditCategoryOf,
} from "../types/auditTypes";
import type { AuditAction, AuditCategory, AuditEntry, AuditLogItem, AuditLogPage, AuditMetadata } from "../types/auditTypes";

// The audit log: append-only. Entries are written inside the action's own transaction (pass
// its `tx`), so the action and its entry can't disagree. There is no update, and the only
// deletes are the retention cleanup below and the database cascade when a workspace is deleted.
// See AUDIT_LOG.md.

type Db = Prisma.TransactionClient | PrismaClient;

export const AUDIT_RETENTION_DAYS = 365;
export const AUDIT_MAX_PAGE_SIZE = 50;
export const AUDIT_DEFAULT_PAGE_SIZE = 20;
const DAY_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Privacy guard

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const LINK_OR_TOKEN = /https?:\/\/|www\.|token=/i;
const FORBIDDEN_KEY = /password|hash|token|link|url|secret|cookie|content|^ip$|ipaddress|useragent/i;

// Ids, names, roles, counts and flags only. Refuses values that look like an email address, a
// link or a token, and keys about passwords, hashes, tokens, links, IPs, user agents or content.
// The one exception: invitation events keep the invited address under `email`, because the
// workspace's admins already see it in the invitations list.
export function assertSafeMetadata(action: AuditAction, metadata: AuditMetadata): void {
  const invitation = auditCategoryOf(action) === "invitations";
  for (const [key, value] of Object.entries(metadata)) {
    if (FORBIDDEN_KEY.test(key)) {
      throw new Error("Audit metadata key is not allowed.");
    }
    if (value !== null && !["string", "number", "boolean"].includes(typeof value)) {
      throw new Error("Audit metadata values must be plain values.");
    }
    if (typeof value !== "string") continue;
    if (key === "email" && invitation && EMAIL.test(value) && !LINK_OR_TOKEN.test(value)) continue;
    if (EMAIL.test(value) || LINK_OR_TOKEN.test(value)) {
      throw new Error("Audit metadata can't contain emails, links or tokens.");
    }
  }
}

// Names are typed by people (a workspace called "Write to sara@example.com"): anything that
// looks like an address or a link is hidden, so an entry can always be written.
export function safeName(value: string): string {
  return value
    .replace(new RegExp(EMAIL.source, "g"), "…")
    .replace(/\S*(?:https?:\/\/|www\.|token=)\S*/gi, "…")
    .trim()
    .slice(0, 120);
}

// ---------------------------------------------------------------------------
// Writing

export class AuditWriteError extends Error {
  constructor() {
    super("The activity log could not be updated.");
    this.name = "AuditWriteError";
  }
}

// The only place rows are written, so tests can make it fail on purpose.
export const auditStore = {
  insert(db: Db, data: Prisma.AuditLogUncheckedCreateInput) {
    return db.auditLog.create({ data, select: { id: true } });
  },
};

async function displayName(db: Db, userId: number): Promise<string> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true } });
  return user ? safeName(`${user.firstName} ${user.lastName}`) : "";
}

// Writes one entry. Pass the action's transaction client so both commit (or fail) together.
// Adds snapshots of the actor's and target's display names, so the entry stays readable after
// a rename, a deactivation or a removal. On any failure it logs one generic line (no names,
// addresses or ids) and throws AuditWriteError, which rolls the action back with it.
export async function record(entry: AuditEntry, db: Db = prisma): Promise<void> {
  try {
    const names: AuditMetadata = {};
    for (const [key, value] of Object.entries(entry.metadata ?? {})) {
      names[key] = typeof value === "string" && key.endsWith("Name") ? safeName(value) : value;
    }
    const metadata: AuditMetadata = {
      ...names,
      actorName: await displayName(db, entry.actorId),
      ...(entry.targetUserId
        ? { targetUserId: entry.targetUserId, targetName: await displayName(db, entry.targetUserId) }
        : {}),
    };
    assertSafeMetadata(entry.action, metadata);
    await auditStore.insert(db, {
      userId: entry.actorId,
      workspaceId: entry.workspaceId ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      metadata,
    });
  } catch {
    console.error("Audit log entry could not be written.");
    throw new AuditWriteError();
  }
}

// ---------------------------------------------------------------------------
// Reading

const itemSelect = {
  id: true,
  action: true,
  userId: true,
  entityType: true,
  entityId: true,
  metadata: true,
  createdAt: true,
} as const;

// Only these fields leave the server: the actor and target come from the snapshots.
function toItem(row: Prisma.AuditLogGetPayload<{ select: typeof itemSelect }>): AuditLogItem {
  const stored =
    row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
      ? (row.metadata as AuditMetadata)
      : {};
  const { actorName, targetName, ...metadata } = stored;
  const targetLabel =
    targetName ?? metadata.teamName ?? (row.entityType === "invitation" ? metadata.email : null) ?? null;
  return {
    id: row.id,
    action: row.action,
    actor: { id: row.userId, name: typeof actorName === "string" ? actorName : "" },
    target: {
      type: row.entityType,
      id: row.entityId,
      name: typeof targetLabel === "string" ? targetLabel : null,
    },
    metadata,
    createdAt: row.createdAt,
  };
}

type Page = { limit: number; cursor: number | null };

async function page(where: Prisma.AuditLogWhereInput, { limit, cursor }: Page): Promise<AuditLogPage> {
  const rows = await prisma.auditLog.findMany({
    where: { ...where, ...(cursor ? { id: { lt: cursor } } : {}) },
    orderBy: { id: "desc" },
    take: limit + 1,
    select: itemSelect,
  });
  const entries = rows.slice(0, limit);
  return {
    entries: entries.map(toItem),
    nextCursor: rows.length > limit ? entries[entries.length - 1].id : null,
  };
}

export type WorkspaceAuditFilters = Page & {
  // One action name, or a category (members, teams...).
  action: AuditAction | AuditCategory | null;
  actorId: number | null;
  from: Date | null;
  to: Date | null;
};

// One workspace's entries, newest first (never another workspace's, never account events).
export async function listWorkspaceAudit(workspaceId: number, filters: WorkspaceAuditFilters): Promise<AuditLogPage> {
  const actions: readonly string[] =
    filters.action === null
      ? WORKSPACE_AUDIT_ACTIONS
      : filters.action in AUDIT_ACTIONS
        ? AUDIT_ACTIONS[filters.action as AuditCategory]
        : [filters.action];
  return page(
    {
      workspaceId,
      action: { in: [...actions] },
      ...(filters.actorId ? { userId: filters.actorId } : {}),
      ...(filters.from || filters.to
        ? { createdAt: { ...(filters.from ? { gte: filters.from } : {}), ...(filters.to ? { lte: filters.to } : {}) } }
        : {}),
    },
    filters,
  );
}

// The caller's own account events (sign-up, verification, passwords, deactivation...).
export async function listAccountActivity(userId: number, pagination: Page): Promise<AuditLogPage> {
  return page({ userId, workspaceId: null, action: { in: [...ACCOUNT_AUDIT_ACTIONS] } }, pagination);
}

// ---------------------------------------------------------------------------
// Retention

// Deletes entries older than 365 days. `userIds` limits it to some actors (used by the tests).
export async function deleteOldAuditLogs(now = new Date(), userIds?: number[]): Promise<number> {
  const { count } = await prisma.auditLog.deleteMany({
    where: {
      createdAt: { lt: new Date(now.getTime() - AUDIT_RETENTION_DAYS * DAY_MS) },
      ...(userIds ? { userId: { in: userIds } } : {}),
    },
  });
  return count;
}

// Runs the cleanup once at startup and then every 24 hours. unref() lets the process exit.
export function scheduleAuditCleanup(): NodeJS.Timeout {
  const run = () =>
    void deleteOldAuditLogs().catch((error: unknown) => {
      console.error("Audit log cleanup failed:", error instanceof Error ? error.name : typeof error);
    });
  run();
  const timer = setInterval(run, DAY_MS);
  timer.unref();
  return timer;
}
