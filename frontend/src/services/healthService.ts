import { api } from "./api";

export type HealthStatus = {
  status: string;
};

export async function getHealth(): Promise<HealthStatus> {
  const { data } = await api.get<HealthStatus>("/health");
  return data;
}
