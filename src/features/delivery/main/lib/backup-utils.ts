/**
 * 完整 JSON 備份匯出與驗證還原（純函式）。
 *
 * 為什麼需要：AndroidManifest 設定 allowBackup="false"，解除安裝、換機或重簽 APK 會清空
 * WebView localStorage；既有僅有 CSV 匯出、無法還原。本模組提供結構化 JSON 備份與安全合併還原。
 */
import type { DailySnapshot, MessageTemplate, OldRun, Run, VehicleProfile } from '../types';

export const BACKUP_SCHEMA_VERSION = 1;

export interface AppBackupPayload<TSettings = Record<string, unknown>> {
  schemaVersion: number;
  appVersion: string;
  exportedAt: string;
  data: {
    vehicles?: VehicleProfile[];
    activeVehicleId?: string;
    history: Array<Run | OldRun>;
    dailySnapshots: DailySnapshot[];
    monthlyMaintenanceCosts: Record<string, number>;
    settings?: TSettings;
    messageTemplates?: MessageTemplate[];
  };
}

export interface ParsedBackupResult {
  ok: true;
  history: Array<Run | OldRun>;
  dailySnapshots: DailySnapshot[];
  monthlyMaintenanceCosts: Record<string, number>;
  vehicles?: VehicleProfile[];
  activeVehicleId?: string;
  settings?: Record<string, unknown>;
  messageTemplates?: MessageTemplate[];
}

export interface ParsedBackupError {
  ok: false;
  reason: string;
}

export function buildBackupJson<TSettings = unknown>(
  appVersion: string,
  data: AppBackupPayload<TSettings>['data'],
  nowMs: number = Date.now()
): string {
  const payload: AppBackupPayload<TSettings> = {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    appVersion,
    exportedAt: new Date(nowMs).toISOString(),
    data: {
      vehicles: data.vehicles,
      activeVehicleId: data.activeVehicleId,
      history: Array.isArray(data.history) ? data.history : [],
      dailySnapshots: Array.isArray(data.dailySnapshots) ? data.dailySnapshots : [],
      monthlyMaintenanceCosts:
        data.monthlyMaintenanceCosts && typeof data.monthlyMaintenanceCosts === 'object'
          ? data.monthlyMaintenanceCosts
          : {},
      settings: data.settings,
      messageTemplates: Array.isArray(data.messageTemplates) ? data.messageTemplates : undefined,
    },
  };
  return JSON.stringify(payload, null, 2);
}

export function buildBackupFileName(dateKey: string): string {
  const safe = (dateKey || 'backup').replace(/[^0-9A-Za-z_-]/g, '');
  return `接單輔助程式_完整備份_${safe}.json`;
}

/**
 * 驗證並解析匯入的 JSON 備份字串。不 throw、不信任未驗證結構。
 */
export function parseBackupJson(rawText: string): ParsedBackupResult | ParsedBackupError {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return { ok: false, reason: '備份內容為空' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, reason: 'JSON 格式錯誤，無法解析' };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, reason: '備份檔案結構無效' };
  }
  const root = parsed as Record<string, unknown>;
  const source = (root.data && typeof root.data === 'object'
    ? root.data
    : root) as Record<string, unknown>;

  if (!Array.isArray(source.history) && !Array.isArray(source.dailySnapshots)) {
    return { ok: false, reason: '檔案中找不到戰績或每日快照資料' };
  }

  const history = Array.isArray(source.history)
    ? source.history.filter(
        (item): item is Run | OldRun =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as { id?: unknown }).id === 'string' &&
          Number.isFinite(Number((item as { fee?: unknown }).fee))
      )
    : [];

  const dailySnapshots = Array.isArray(source.dailySnapshots)
    ? source.dailySnapshots.filter(
        (item): item is DailySnapshot =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as { date?: unknown }).date === 'string' &&
          (item as { date: string }).date.length >= 10
      )
    : [];

  const monthlyMaintenanceCosts: Record<string, number> = {};
  if (source.monthlyMaintenanceCosts && typeof source.monthlyMaintenanceCosts === 'object') {
    for (const [key, value] of Object.entries(source.monthlyMaintenanceCosts as Record<string, unknown>)) {
      const num = Number(value);
      if (key && Number.isFinite(num) && num >= 0) {
        monthlyMaintenanceCosts[key] = num;
      }
    }
  }

  return {
    ok: true,
    history,
    dailySnapshots,
    monthlyMaintenanceCosts,
    vehicles: Array.isArray(source.vehicles) ? (source.vehicles as VehicleProfile[]) : undefined,
    activeVehicleId: typeof source.activeVehicleId === 'string' ? source.activeVehicleId : undefined,
    settings:
      source.settings && typeof source.settings === 'object'
        ? (source.settings as Record<string, unknown>)
        : undefined,
    messageTemplates: Array.isArray(source.messageTemplates)
      ? (source.messageTemplates as MessageTemplate[])
      : undefined,
  };
}

/**
 * 合併匯入的戰績與既有戰績（以 run.id 去重，保留最新順序）。
 */
export function mergeHistoryRuns(
  existing: readonly (Run | OldRun)[],
  incoming: readonly (Run | OldRun)[],
  limit: number = 500
): Array<Run | OldRun> {
  const byId = new Map<string, Run | OldRun>();
  for (const run of existing) {
    if (run && run.id) byId.set(run.id, run);
  }
  for (const run of incoming) {
    if (run && run.id && !byId.has(run.id)) byId.set(run.id, run);
  }
  const sortKey = (run: Run | OldRun): number => {
    const r = run as Run;
    if (Number.isFinite(r.endedAt) && (r.endedAt ?? 0) > 0) return r.endedAt as number;
    if (Number.isFinite(r.startedAt) && (r.startedAt ?? 0) > 0) return r.startedAt as number;
    const rawId = String(run.id ?? '');
    if (rawId.startsWith('run-')) {
      const ep = Number(rawId.slice(4));
      if (Number.isFinite(ep)) return ep;
    }
    return 0;
  };
  return Array.from(byId.values())
    .sort((a, b) => sortKey(b) - sortKey(a))
    .slice(0, Math.max(1, limit));
}

/**
 * 合併每日快照（依 date 去重，更新時間較新者勝出）。
 */
export function mergeDailySnapshots(
  existing: readonly DailySnapshot[],
  incoming: readonly DailySnapshot[]
): DailySnapshot[] {
  const byDate = new Map<string, DailySnapshot>();
  for (const snap of existing) {
    if (snap && snap.date) byDate.set(snap.date, snap);
  }
  for (const snap of incoming) {
    if (!snap || !snap.date) continue;
    const prev = byDate.get(snap.date);
    if (!prev || Number(snap.updatedAt || 0) >= Number(prev.updatedAt || 0)) {
      byDate.set(snap.date, snap);
    }
  }
  return Array.from(byDate.values()).sort((a, b) => b.date.localeCompare(a.date));
}
