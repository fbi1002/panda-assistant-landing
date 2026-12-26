/**
 * 跑單快照的時間還原（純函式）。
 *
 * 背景 bug：快照只存 `startTime`，而「App 被關掉／隔天再開」的期間也會被算進工時。
 * 實測：隔約 3 小時再開模擬器，畫面顯示「本單資訊 191:53、累計 191 分」，
 * 造成 CPM、淨利與戰績工時全部失真。
 *
 * 解法：以「存檔當下已累計的秒數」為準，把 `startTime` 平移成 `now − 已累計`，
 * 讓關閉期間不被計入，同時保留原本已經跑過的時間。
 * 舊版快照沒有 `elapsedSeconds` 時，退回用 `savedAt − startTime` 推算。
 */

export interface RunSnapshotTiming {
  /** 快照建立時的執行起點（epoch ms）。 */
  startTime: number;
  /** 快照建立時間（epoch ms）。 */
  savedAt: number;
  /** 存檔當下已累計的秒數；舊資料可能沒有。 */
  elapsedSeconds?: number;
}

export interface RestoredRunTiming {
  /** 可用於「現在」的起點：`now − elapsedSeconds × 1000`。 */
  startTime: number;
  /** 還原後的已累計秒數（不含關閉期間）。 */
  elapsedSeconds: number;
  /** 從存檔到現在經過多久（ms），用來判斷是否過期。 */
  ageMs: number;
  /** 是否超過允許的最大停放時間。 */
  expired: boolean;
}

const toFinite = (value: unknown, fallback = 0): number => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
};

/** 推算「存檔當下已累計秒數」：優先信任 elapsedSeconds，否則用 savedAt − startTime。 */
export const resolveSavedElapsedSeconds = (snapshot: RunSnapshotTiming): number => {
  const explicit = toFinite(snapshot.elapsedSeconds, Number.NaN);
  if (Number.isFinite(explicit) && explicit >= 0) {
    return explicit;
  }
  const start = toFinite(snapshot.startTime, 0);
  const saved = toFinite(snapshot.savedAt, 0);
  if (start <= 0 || saved <= 0 || saved < start) {
    return 0;
  }
  return (saved - start) / 1000;
};

/**
 * 還原快照時間。
 * @param snapshot 快照中的時間欄位
 * @param now 目前時間（epoch ms）
 * @param maxAgeMs 允許的最大停放時間（超過視為過期，不自動恢復）
 */
export const resolveRestoredRunTiming = (
  snapshot: RunSnapshotTiming,
  now: number,
  maxAgeMs: number
): RestoredRunTiming => {
  const safeNow = Number.isFinite(now) ? now : 0;
  const elapsedSeconds = Math.max(0, resolveSavedElapsedSeconds(snapshot));
  const savedAt = toFinite(snapshot.savedAt, 0);
  const ageMs = savedAt > 0 ? Math.max(0, safeNow - savedAt) : 0;
  const limit = Number.isFinite(maxAgeMs) && maxAgeMs > 0 ? maxAgeMs : 0;
  return {
    startTime: safeNow - elapsedSeconds * 1000,
    elapsedSeconds,
    ageMs,
    expired: limit > 0 ? ageMs >= limit : false,
  };
};

/** 便利函式：直接算出恢復後該套用的 startTime。 */
export const shiftStartTimeForResume = (
  snapshot: RunSnapshotTiming,
  now: number
): number => resolveRestoredRunTiming(snapshot, now, 0).startTime;
