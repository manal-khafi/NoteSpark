import { api } from "./api";
import type { Dashboard } from "../types/dashboardTypes";
import { localToday } from "./taskService";

// The workspace's dashboard for the caller, with the browser's date and time zone so "today",
// "overdue" and the 14-day charts match the user's own days (backend/DASHBOARD.md).
export async function getDashboard(workspaceId: number, signal?: AbortSignal): Promise<Dashboard> {
  const { data } = await api.get<Dashboard>(`/workspaces/${workspaceId}/dashboard`, {
    params: { today: localToday(), tzOffset: new Date().getTimezoneOffset() },
    signal,
  });
  return data;
}
