import { ACTIVE_RATE_RULES, type RateRules } from '@/features/delivery/main/lib/rate-rules';

export type AddOnRoute = 'straight' | 'detour';
export type AddOnAdviceLevel = 'good' | 'warn' | 'bad' | 'unknown';

export interface AddOnAdviceInput {
  /** 目前整趟已賺金額。 */
  baseFee: number;
  /** 目前整趟計畫分鐘。 */
  plannedMinutes: number;
  /** 整趟已跑分鐘。 */
  elapsedMinutes: number;
  /** 新單金額。 */
  addFee: number;
  /** 新單預估分鐘。 */
  addMinutes: number;
  /** straight＝順路（時間重疊）、detour＝繞路（整段加上去）。 */
  route: AddOnRoute;
  /** 目標每分鐘收入（使用者指定 4.1）。 */
  targetPerMinute: number;
  /** 可容許的稀釋比例（0.15 = 15%）。 */
  dilutionTolerance: number;
  rules?: RateRules;
}

export interface AddOnAdvice {
  level: AddOnAdviceLevel;
  /** 一行算式：加單後 $X / Y 分 → $Z/分（目標 $T）。 */
  summary: string;
  /** 一句建議：建議接／可接／不建議＋理由。 */
  verdict: string;
  newTotalFee: number;
  newTotalMinutes: number;
  newPerMinute: number;
  dilution: number;
}

export const EMPTY_ADD_ON_ADVICE: AddOnAdvice = {
  level: 'unknown',
  summary: '填入金額與時間後會顯示建議',
  verdict: '',
  newTotalFee: 0,
  newTotalMinutes: 0,
  newPerMinute: 0,
  dilution: 0,
};

/**
 * 加單建議：與 HUD 原生端同一套算式（HudOverlayService.computeAddOnAdvice），
 * 兩邊必須一致，否則使用者在 HUD 與主頁會看到兩種結論。
 *
 * 順路＝時間重疊：整趟 = 已跑 + max(剩餘, 新單時間)
 * 繞路＝整段加上去：整趟 = 已跑 + 剩餘 + 新單時間
 */
export const computeAddOnAdvice = (input: AddOnAdviceInput): AddOnAdvice => {
  const rules = input.rules ?? ACTIVE_RATE_RULES;
  const addFee = Number.isFinite(input.addFee) ? input.addFee : 0;
  const addMinutes = Number.isFinite(input.addMinutes) ? input.addMinutes : 0;
  if (addFee <= 0 || addMinutes <= 0) return EMPTY_ADD_ON_ADVICE;

  const plannedMinutes = Number.isFinite(input.plannedMinutes) && input.plannedMinutes > 0 ? input.plannedMinutes : addMinutes;
  const elapsedMinutes = Number.isFinite(input.elapsedMinutes) ? Math.max(0, input.elapsedMinutes) : 0;
  const remainingMinutes = Math.max(0, plannedMinutes - elapsedMinutes);
  const newTotalMinutes = input.route === 'detour'
    ? elapsedMinutes + remainingMinutes + addMinutes
    : elapsedMinutes + Math.max(remainingMinutes, addMinutes);
  const newTotalFee = (Number.isFinite(input.baseFee) ? Math.max(0, input.baseFee) : 0) + addFee;
  const newPerMinute = newTotalFee / Math.max(0.1, newTotalMinutes);
  const originalPerMinute = Number.isFinite(input.baseFee) && input.baseFee > 0 && plannedMinutes > 0 ? input.baseFee / plannedMinutes : 0;
  const dilution = originalPerMinute > 0 ? (originalPerMinute - newPerMinute) / originalPerMinute : 0;
  const target = input.targetPerMinute > 0 ? input.targetPerMinute : 4.1;
  const tolerance = Number.isFinite(input.dilutionTolerance) ? input.dilutionTolerance : 0.15;

  const summary = `加單後 $${newTotalFee.toFixed(0)} / ${Math.round(newTotalMinutes)} 分 → $${newPerMinute.toFixed(2)}/分（目標 $${target.toFixed(1)}）`;

  let level: AddOnAdviceLevel;
  let verdict: string;
  if (addFee < rules.legalMinBasicRewardPerOrder) {
    level = 'bad';
    verdict = `不建議　單筆 $${addFee.toFixed(0)} 低於 $${rules.legalMinBasicRewardPerOrder} 地板`;
  } else if (newPerMinute >= target && dilution <= 0) {
    level = 'good';
    verdict = `建議接　多 $${addFee.toFixed(0)}、時間沒被拖長`;
  } else if (newPerMinute >= target && dilution <= tolerance) {
    level = 'warn';
    verdict = `可接　會稀釋 ${(dilution * 100).toFixed(0)}%（仍在 ${(tolerance * 100).toFixed(0)}% 內）`;
  } else {
    level = 'bad';
    verdict = `不建議　$${newPerMinute.toFixed(2)}/分 低於目標 $${target.toFixed(1)}/分`;
  }

  return {
    level,
    summary,
    verdict,
    newTotalFee,
    newTotalMinutes,
    newPerMinute,
    dilution,
  };
};
