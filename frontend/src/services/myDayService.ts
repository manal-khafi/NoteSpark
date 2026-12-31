import { api } from "./api";
import { localToday } from "./taskService";
import type { MyDay, MyDayPage, MyDaySection } from "../types/myDayTypes";

// My tasks and reminders in all my workspaces, with this device's date (the server checks it).
export async function getMyDay(signal?: AbortSignal): Promise<MyDay> {
  const { data } = await api.get<MyDay>("/my-day", { params: { today: localToday() }, signal });
  return data;
}

// date: the day the page was loaded for, so every part of a section is about the same day.
export async function getMore(section: MyDaySection, cursor: string, date: string, signal?: AbortSignal): Promise<MyDayPage> {
  const { data } = await api.get<MyDayPage>(`/my-day/${section}`, { params: { today: date, cursor }, signal });
  return data;
}
