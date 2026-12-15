import { resolveHistoryRunDateKey } from './archive-date';
import type { Run, OldRun } from '../types';

/** 法定每單最低報酬（元）；低於此視為打錯。 */
export const FEE_PRESET_FLOOR = 45;
/** 單筆上限（元）；超過視為打錯或輸入分制數字忘換算。 */
export const FEE_PRESET_CEILING = 2000;
/** 常用金額不足時顯示的後備四檔（元）。 */
export const FALLBACK_FEE_PRESETS = [45, 60, 80, 100] as const;
/** 取樣視窗（天）：先看 30 天，樣本不足 15 筆才拉長到 90 天。 */
export const FEE_PRESET_WINDOWS = [30, 90] as const;
/** 視窗內至少要這麼多單才採用；不足就走後備。 */
export const FEE_PRESET_MIN_SAMPLES = 15;
/** 顯示幾顆 chip。 */
export const FEE_PRESET_COUNT = 4;

export interface FeePresetResult {
  /** 由小到大的金額（元），含後備補位。 */
  presets: number[];
  /** 實際採用的樣本數（走後備時為 0 或不足的數）。 */
  sampleCount: number;
  /** 採用的視窗天數；走後備時為 0。 */
  windowDays: number;
  /** 'history' = 真的從歷史統計出來；'fallback' = 全都後備值。 */
  source: 'history' | 'fallback';
}

/** 把 'YYYY-MM-DD' 轉成台北日編號（回傳自 1970-01-01 起的天數）；格式不對回 null。 */
function dayNumber(dateKey: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
  const [y, m, d] = dateKey.split('-').map(Number);
  const ms = Date.UTC(y, m - 1, d);
  if (!Number.isFinite(ms)) return null;
  return Math.floor(ms / 86_400_000);
}

/**
 * 逐單金額（元）：
 * - 有 breakdown 就逐筆取 fee（疊單也拆得開）。
 * - 沒有 breakdown 的舊紀錄 → run.fee ÷ max(1, orderCount)。
 */
export function extractOrderFees(run: Run | OldRun): number[] {
  const breakdown = Array.isArray((run as Run).breakdown) ? (run as Run).breakdown : [];
  if (breakdown.length > 0) {
    return breakdown
      .map((item) => Number(item?.fee))
      .filter((fee) => Number.isFinite(fee) && fee > 0);
  }
  const fee = Number(run?.fee);
  if (!Number.isFinite(fee) || fee <= 0) return [];
  const count = Math.max(1, Math.floor(Number(run?.orderCount) || 1));
  return [fee / count];
}

/** 金額是否落在合理範圍（法定下限 ~ 2000 元）。 */
export function isPlausibleOrderFee(fee: number): boolean {
  return Number.isFinite(fee) && fee >= FEE_PRESET_FLOOR && fee <= FEE_PRESET_CEILING;
}

/**
 * 從本機歷史算出金額快捷 chips。
 *
 * 規則（與設計報告 §六 一致）：
 * 1. 只看最近 30 天內的單；樣本 < 15 筆 → 拉長到 90 天；再不足 → 後備 45/60/80/100。
 * 2. 剔除 < 45 或 > 2000 的異常值。
 * 3. 四捨五入到 1 元 → 計數 → 取前 4 名（同票金額小的優先）。
 * 4. 不足 4 名用後備補（去重）。
 * 5. 最後金額由小到大排序，位置固定。
 *
 * 純函式：同樣輸入永遠同樣輸出，不讀 localStorage、不看時鐘（now 可注入）。
 */
export function computeFeePresets(
  history: readonly (Run | OldRun)[] | null | undefined,
  nowMs: number = Date.now()
): FeePresetResult {
  const runs = Array.isArray(history) ? history : [];
  const todayKey = new Date(nowMs + 8 * 3_600_000).toISOString().slice(0, 10);
  const todayNo = dayNumber(todayKey);

  const fallback = (): FeePresetResult => ({
    presets: [...FALLBACK_FEE_PRESETS],
    sampleCount: 0,
    windowDays: 0,
    source: 'fallback',
  });
  if (todayNo === null) return fallback();

  let picked: number[] = [];
  let usedWindow = 0;
  for (const windowDays of FEE_PRESET_WINDOWS) {
    const samples: number[] = [];
    for (const run of runs) {
      if (!run) continue;
      const key = resolveHistoryRunDateKey(run as Run | OldRun);
      const dayNo = dayNumber(key);
      if (dayNo === null) continue;
      const diff = todayNo - dayNo;
      if (diff < 0 || diff > windowDays) continue;
      for (const fee of extractOrderFees(run)) {
        if (isPlausibleOrderFee(fee)) samples.push(Math.round(fee));
      }
    }
    if (samples.length >= FEE_PRESET_MIN_SAMPLES) {
      picked = samples;
      usedWindow = windowDays;
      break;
    }
  }

  if (picked.length === 0) return fallback();

  const counts = new Map<number, number>();
  for (const fee of picked) counts.set(fee, (counts.get(fee) ?? 0) + 1);
  const ranked = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, FEE_PRESET_COUNT)
    .map(([fee]) => fee);

  const presets = [...ranked];
  for (const back of FALLBACK_FEE_PRESETS) {
    if (presets.length >= FEE_PRESET_COUNT) break;
    if (!presets.includes(back)) presets.push(back);
  }
  presets.sort((a, b) => a - b);

  return {
    presets,
    sampleCount: picked.length,
    windowDays: usedWindow,
    source: 'history',
  };
}
