import { LAST_CLIENT_ERROR_KEY } from "@/features/delivery/main/lib/storage-keys";

export const USAGE_LOG_MAX_ENTRIES = 600;

export type UsageLogLevel = "info" | "warn" | "error";
export type UsageLogCategory = "hud" | "gps" | "action" | "system";

export interface UsageLogEntryLike {
  id: string;
  ts: string;
  level: UsageLogLevel;
  category: UsageLogCategory;
  message: string;
  detail?: string;
}

export const createUsageLogId = () => `log-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export const createUsageLogEntry = (
  level: UsageLogLevel,
  category: UsageLogCategory,
  message: string,
  detail?: string
): UsageLogEntryLike => ({
  id: createUsageLogId(),
  ts: new Date().toISOString(),
  level,
  category,
  message,
  detail: detail ? detail.slice(0, 2000) : undefined,
});

export const trimUsageLogs = <TEntry extends UsageLogEntryLike>(entries: TEntry[]) => {
  if (entries.length <= USAGE_LOG_MAX_ENTRIES) return entries;
  return entries.slice(entries.length - USAGE_LOG_MAX_ENTRIES);
};

export const reportClientError = (scope: string, error: unknown) => {
  console.error(`[${scope}]`, error);
  if (typeof window === "undefined") return;

  try {
    const payload = {
      scope,
      message: String(error instanceof Error ? error.message : error),
      stack: error instanceof Error ? error.stack || "" : "",
      at: new Date().toISOString(),
    };
    localStorage.setItem(LAST_CLIENT_ERROR_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage failures.
  }
};

export const formatWesternDateTimeForFile = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const mins = String(date.getMinutes()).padStart(2, "0");
  const secs = String(date.getSeconds()).padStart(2, "0");
  return `${year}-${month}-${day}_${hours}-${mins}-${secs}`;
};