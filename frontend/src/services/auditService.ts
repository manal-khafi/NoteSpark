import { api } from "./api";
import type { AuditFilters, AuditPage } from "../types/auditTypes";

const PAGE_SIZE = 20;

// A local day from a date input, as the first or last moment of that day (ISO, UTC).
const startOfDay = (day: string) => new Date(`${day}T00:00:00`).toISOString();
const endOfDay = (day: string) => new Date(`${day}T23:59:59.999`).toISOString();

// A team workspace's activity (workspace admins only), newest first.
export async function listWorkspaceActivity(
  workspaceId: number,
  filters: AuditFilters,
  cursor: number | null = null,
): Promise<AuditPage> {
  const { data } = await api.get<AuditPage>(`/workspaces/${workspaceId}/audit-logs`, {
    params: {
      limit: PAGE_SIZE,
      ...(cursor ? { cursor } : {}),
      ...(filters.category ? { action: filters.category } : {}),
      ...(filters.actorId ? { actorId: filters.actorId } : {}),
      ...(filters.from ? { from: startOfDay(filters.from) } : {}),
      ...(filters.to ? { to: endOfDay(filters.to) } : {}),
    },
  });
  return data;
}

// The logged-in user's own account events.
export async function listMyActivity(cursor: number | null = null, limit = 10): Promise<AuditPage> {
  const { data } = await api.get<AuditPage>("/users/me/activity", { params: { limit, ...(cursor ? { cursor } : {}) } });
  return data;
}
