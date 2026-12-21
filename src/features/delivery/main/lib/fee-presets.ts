import { resolveHistoryRunDateKey } from './archive-date';
import type { Run, OldRun } from '../types';

/** 法定每單最低報酬（元）；低於此視為打錯。 */
export const FEE_PRESET_FLOOR = 45;
/** 單筆上限（元）；超過視為打錯或輸入分制數字忘換算。 */
export const FEE_PRESET_CEILING = 2000;
/** 常用金額不足時顯示的後備四檔（元）。 */
export const FALLBACK_FEE_PRESETS = [45, 60, 80, 100] as const;
/** 取樣視窗（天）：保留近 90 天內樣本並依新舊分層加權。 */
export const FEE_PRESET_WINDOWS = [30, 90] as const;
/** 視窗內只要有有效樣本就立即補位自學習，不再苦等 15 筆。 */
export const FEE_PRESET_MIN_SAMPLES = 1;
/** 顯示幾顆 chip。 */
export const FEE_PRESET_COUNT = 4;

/** 近期加權倍率：越新的報價權重越高，平台調價時可快速自適應。 */
export function recencyWeight(daysAgo: number): number {
  if (daysAgo <= 7) return 3;
  if (daysAgo <= 30) return 1.5;
  return 1;
}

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
 * 從本機歷史算出金額快捷 chips（精準至小數點後兩位、支援即時補位與近期加權）。
 *
 * 規則：
 * 1. 取最近 90 天內的有效逐單金額（剔除 < 45 或 > 2000 的異常值）。
 * 2. 以整數「分」（Math.round(fee * 100)）作為計數與去重鍵，保留小數點後兩位且避免浮點誤差。
 * 3. 近期加權：近 7 天 ×3、8–30 天 ×1.5、31–90 天 ×1；依加權總分取前 4 名（同分金額小的優先）。
 * 4. 只要有 1 筆有效樣本就立即進榜；不足 4 名以後備 45/60/80/100（分制去重）補齊。
 * 5. 最後轉回元（最多兩位小數）由小到大排序，位置固定。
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

  const maxWindowDays = FEE_PRESET_WINDOWS[FEE_PRESET_WINDOWS.length - 1];
  const scores = new Map<number, number>();
  let sampleCount = 0;
  let maxObservedDiff = 0;

  for (const run of runs) {
    if (!run) continue;
    const key = resolveHistoryRunDateKey(run as Run | OldRun);
    const dayNo = dayNumber(key);
    if (dayNo === null) continue;
    const diff = todayNo - dayNo;
    if (diff < 0 || diff > maxWindowDays) continue;
    const weight = recencyWeight(diff);
    for (const fee of extractOrderFees(run)) {
      if (!isPlausibleOrderFee(fee)) continue;
      const cents = Math.round(fee * 100);
      scores.set(cents, (scores.get(cents) ?? 0) + weight);
      sampleCount += 1;
      if (diff > maxObservedDiff) maxObservedDiff = diff;
    }
  }

  if (sampleCount < FEE_PRESET_MIN_SAMPLES) return fallback();

  const rankedCents = [...scores.entries()]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, FEE_PRESET_COUNT)
    .map(([cents]) => cents);

  const presetCents = [...rankedCents];
  for (const back of FALLBACK_FEE_PRESETS) {
    if (presetCents.length >= FEE_PRESET_COUNT) break;
    const backCents = Math.round(back * 100);
    if (!presetCents.includes(backCents)) presetCents.push(backCents);
  }
  presetCents.sort((a, b) => a - b);

  return {
    presets: presetCents.map((cents) => Number((cents / 100).toFixed(2))),
    sampleCount,
    windowDays: maxObservedDiff <= FEE_PRESET_WINDOWS[0] ? FEE_PRESET_WINDOWS[0] : maxWindowDays,
    source: 'history',
  };
}


/** WO-C-1：單筆統計（前 15 名金額＋平均分鐘＋遠近分區）。 */
export interface FeePresetStat {
  /** 金額（元，最多兩位小數）。 */
  fee: number;
  /** 該金額級的平均服務分鐘（一位小數；取 breakdown 的 serviceMinutes 或 duration 秒）。 */
  avgMinutes: number;
  /** 遠近分區：near（≤11 分）／mid（12–14 分）／far（≥15 分）。 */
  zone: 'near' | 'mid' | 'far';
}

/** 金額＋分鐘配對樣本：與 extractOrderFees 同源，但保留服務分鐘。 */
interface FeeMinuteSample {
  fee: number;
  minutes: number;
}

/**
 * 每單的金額＋服務分鐘配對（breakdown 優先；只留分鐘可解析的樣本）：
 * - 有 breakdown → 每項 fee ＋ serviceMinutes（缺時以 duration 秒／60 推估）。
 * - 無 breakdown 的舊紀錄 → run.fee ÷ orderCount 與 run.duration ÷ 60 ÷ orderCount。
 */
function extractOrderFeeMinutes(run: Run | OldRun): FeeMinuteSample[] {
  const breakdown = Array.isArray((run as Run).breakdown) ? (run as Run).breakdown : [];
  if (breakdown.length > 0) {
    const out: FeeMinuteSample[] = [];
    for (const item of breakdown) {
      const fee = Number(item?.fee);
      if (!Number.isFinite(fee) || fee <= 0) continue;
      const sm = Number(item?.serviceMinutes);
      const dur = Number(item?.duration);
      const minutes =
        Number.isFinite(sm) && sm > 0 ? sm : Number.isFinite(dur) && dur > 0 ? dur / 60 : 0;
      if (minutes > 0) out.push({ fee, minutes });
    }
    return out;
  }
  const fee = Number(run?.fee);
  if (!Number.isFinite(fee) || fee <= 0) return [];
  const count = Math.max(1, Math.floor(Number(run?.orderCount) || 1));
  const dur = Number(run?.duration);
  const minutes = Number.isFinite(dur) && dur > 0 ? dur / 60 / count : 0;
  return minutes > 0 ? [{ fee: fee / count, minutes }] : [];
}

/** WO-C-1：統計顯示幾級（2026-12-21：前 15→前 18，地板價 45 釘第一顆；HUD 每頁 9 顆×2 頁）。 */
export const FEE_PRESET_STATS_COUNT = 18;

/**
 * WO-C-1：前 18 名金額＋對應平均服務分鐘＋遠近分區（near/mid/far）；地板價 45 永遠釘在第一顆。
 * 與 computeFeePresets 同源、同窗口、同加權（90 天；≤7 天 ×3、8–30 ×1.5、31–90 ×1）；
 * 只計分鐘可解析的樣本；無樣本回空陣列（原生端退回舊 feePresets）。
 * 純函數：同輸入必同輸出，now 可注入。
 */
export function computeFeePresetStats(
  history: readonly (Run | OldRun)[] | null | undefined,
  nowMs: number = Date.now()
): FeePresetStat[] {
  const runs = Array.isArray(history) ? history : [];
  const todayKey = new Date(nowMs + 8 * 3_600_000).toISOString().slice(0, 10);
  const todayNo = dayNumber(todayKey);
  if (todayNo === null) return [];

  const maxWindowDays = FEE_PRESET_WINDOWS[FEE_PRESET_WINDOWS.length - 1];
  // 以「分」為整數鍵分組：加權分數（排序用）＋分鐘清單（平均用）。
  const groups = new Map<number, { score: number; minutes: number[] }>();
  for (const run of runs) {
    if (!run) continue;
    const key = resolveHistoryRunDateKey(run as Run | OldRun);
    const dayNo = dayNumber(key);
    if (dayNo === null) continue;
    const diff = todayNo - dayNo;
    if (diff < 0 || diff > maxWindowDays) continue;
    const weight = recencyWeight(diff);
    for (const sample of extractOrderFeeMinutes(run)) {
      if (!isPlausibleOrderFee(sample.fee)) continue;
      const cents = Math.round(sample.fee * 100);
      const g = groups.get(cents) ?? { score: 0, minutes: [] };
      g.score += weight;
      g.minutes.push(sample.minutes);
      groups.set(cents, g);
    }
  }

  // 2026-12-21：地板價（45）釘在第一顆快捷鍵、不被使用排名挤掉；其餘依分數補滿 FEE_PRESET_STATS_COUNT。
  const floorCents = Math.round(FEE_PRESET_FLOOR * 100);
  const toStat = (cents: number, g: { score: number; minutes: number[] }): FeePresetStat => {
    const avgMinutes =
      Math.round((g.minutes.reduce((sum, m) => sum + m, 0) / g.minutes.length) * 10) / 10;
    return {
      fee: Number((cents / 100).toFixed(2)),
      avgMinutes,
      zone: avgMinutes <= 11 ? 'near' : avgMinutes >= 15 ? 'far' : 'mid',
    };
  };
  const ranked = [...groups.entries()]
    .sort((a, b) => b[1].score - a[1].score || a[0] - b[0])
    .filter(([cents]) => cents !== floorCents);
  const out: FeePresetStat[] = [];
  const floorGroup = groups.get(floorCents);
  out.push(
    floorGroup
      ? toStat(floorCents, floorGroup)
      : { fee: FEE_PRESET_FLOOR, avgMinutes: 0, zone: 'near' }
  );
  for (const [cents, g] of ranked) {
    if (out.length >= FEE_PRESET_STATS_COUNT) break;
    out.push(toStat(cents, g));
  }
  return out;
}
