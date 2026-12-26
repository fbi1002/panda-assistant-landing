/**
 * 戰績分析純函式：餐期時段淨時薪熱區 × 平台補差額／低效趟統計。
 * 無 React／localStorage／時鐘讀取；輸入 Run（含舊版 OldRun），輸出純物件供測試與統計卡使用。
 */
import type { Run, OldRun } from '../types';
import { TAIPEI_TIME_ZONE } from './archive-date';
/** 餐期時段：宵夜（21-06）跨午夜；其餘為 [startHour, endHour) 半開區間。 */
const SLOTS = [
  { key: 'early', label: '早班', startHour: 6, endHour: 9 },
  { key: 'morning', label: '上午', startHour: 9, endHour: 11 },
  { key: 'lunch', label: '午餐', startHour: 11, endHour: 14 },
  { key: 'offpeak', label: '離峰', startHour: 14, endHour: 17 },
  { key: 'dinner', label: '晚餐', startHour: 17, endHour: 21 },
  { key: 'latenight', label: '宵夜', startHour: 21, endHour: 6 },
] as const;
export interface SlotAnalytics {
  key: string; label: string; runCount: number; orderCount: number;
  netProfit: number; serviceSeconds: number;
  /** 淨時薪＝netProfit÷服務時數；分母 0 回 0，四捨五入至小數 1 位。 */
  netHourlyRate: number;
  /** 疊單率＝orderCount≥2 趟次佔本時段百分比，四捨五入至小數 1 位。 */
  multiOrderRate: number;
}
/** adjustedRuns＝payoutAdjustment>0 或 breakdown 含 shortfall>0；lowEfficiencyRuns＝0<cpm<4.5。 */
export interface AdjustmentStats {
  totalRuns: number; adjustedRuns: number; adjustedRatioPercent: number;
  totalAdjustmentAmount: number; lowEfficiencyRuns: number;
}
export interface HistoryAnalytics {
  /** 固定 6 時段（早班→宵夜），含零資料時段。 */
  slots: SlotAnalytics[];
  /** 有跑單且 netHourlyRate 最高之時段 key；無資料回 null。 */
  bestSlotKey: string | null;
  adjustmentStats: AdjustmentStats;
}
const round1 = (x: number): number => Math.round(x * 10) / 10;
const hourFmt = new Intl.DateTimeFormat('en-US', { timeZone: TAIPEI_TIME_ZONE, hour: 'numeric', hourCycle: 'h23' });
/** 小時：優先 startedAt（轉 Asia/Taipei），否則解析 time 字串 HH:mm；皆無回 null（不歸類）。 */
const runHour = (run: Run | OldRun): number | null => {
  const startedAt = 'startedAt' in run ? run.startedAt : undefined;
  if (typeof startedAt === 'number' && Number.isFinite(startedAt) && startedAt > 0) return Number(hourFmt.format(startedAt));
  const m = /^(\d{1,2}):/.exec(run.time);
  return m ? Number(m[1]) : null;
};
const slotKeyForHour = (hour: number): string | null => {
  for (const s of SLOTS) {
    const hit = s.startHour < s.endHour ? hour >= s.startHour && hour < s.endHour : hour >= s.startHour || hour < s.endHour;
    if (hit) return s.key;
  }
  return null;
};
const payoutAdj = (run: Run | OldRun): number => ('payoutAdjustment' in run ? Number(run.payoutAdjustment ?? 0) : 0);
const hasShortfall = (run: Run | OldRun): boolean => (run.breakdown ?? []).some((b) => Number(b.shortfall ?? 0) > 0);
/** 彙整全部戰績：時段熱區＋最佳時段＋補差額／低效統計。純函式、無副作用。 */
export function computeHistoryAnalytics(runs: readonly (Run | OldRun)[]): HistoryAnalytics {
  const acc = new Map<string, { runCount: number; orderCount: number; netProfit: number; serviceSeconds: number; multiOrderRuns: number }>();
  for (const s of SLOTS) acc.set(s.key, { runCount: 0, orderCount: 0, netProfit: 0, serviceSeconds: 0, multiOrderRuns: 0 });
  let adjustedRuns = 0, totalAdj = 0, lowEff = 0;
  for (const run of runs) {
    const hour = runHour(run), key = hour === null ? null : slotKeyForHour(hour);
    if (key !== null) {
      const a = acc.get(key)!;
      const orders = Number.isFinite(Number(run.orderCount ?? 0)) ? Number(run.orderCount ?? 0) : 0;
      a.runCount += 1; a.orderCount += orders;
      a.netProfit += Number.isFinite(Number(run.netProfit ?? 0)) ? Number(run.netProfit ?? 0) : 0;
      a.serviceSeconds += Number.isFinite(Number(run.duration ?? 0)) ? Number(run.duration ?? 0) : 0;
      if (orders >= 2) a.multiOrderRuns += 1;
    }
    const adj = payoutAdj(run);
    if (adj > 0 || hasShortfall(run)) adjustedRuns += 1;
    totalAdj += adj;
    const cpm = Number(run.cpm ?? 0);
    if (cpm > 0 && cpm < 4.5) lowEff += 1;
  }
  const slots: SlotAnalytics[] = SLOTS.map((s) => {
    const a = acc.get(s.key)!, hours = a.serviceSeconds / 3600;
    return {
      key: s.key, label: s.label, runCount: a.runCount, orderCount: a.orderCount,
      netProfit: round1(a.netProfit), serviceSeconds: a.serviceSeconds,
      netHourlyRate: hours > 0 ? round1(a.netProfit / hours) : 0,
      multiOrderRate: a.runCount > 0 ? round1((a.multiOrderRuns * 100) / a.runCount) : 0,
    };
  });
  let bestSlotKey: string | null = null, bestRate = -Infinity;
  for (const s of slots) if (s.runCount > 0 && s.netHourlyRate > bestRate) { bestRate = s.netHourlyRate; bestSlotKey = s.key; }
  const totalRuns = runs.length;
  return {
    slots, bestSlotKey,
    adjustmentStats: {
      totalRuns, adjustedRuns,
      adjustedRatioPercent: totalRuns > 0 ? round1((adjustedRuns * 100) / totalRuns) : 0,
      totalAdjustmentAmount: round1(totalAdj), lowEfficiencyRuns: lowEff,
    },
  };
}