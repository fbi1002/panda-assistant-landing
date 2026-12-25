/**
 * 熊貓小費反推（2026-12-21 使用者設計）。
 *
 * 依據（平台薪資明細 990 筆驗證，0 誤差）：
 * - 平台報價 = round(max(45, 4.0833 × 分鐘 + 0.007), 2)
 * - 小費固定檔：15 / 30 / 50 / 100（熊貓無法自訂）
 * - 接單前只知「有小費」不知金額 → 用「輸入金額 − 分鐘階梯值」反推小費
 * - 撞號（同一個輸入金額對到多組 base+小費）→ 回傳 options 讓使用者選
 */
export const PLATFORM_QUOTE_FLOOR = 45;
export const PLATFORM_QUOTE_RATE = 4.0833;
export const PLATFORM_QUOTE_OFFSET = 0.007;
/** 小費固定四檔（元）；熊貓不能自訂。 */
export const TIP_TIERS = [15, 30, 50, 100] as const;
/** 階梯表上限分鐘數。 */
export const TIP_LADDER_MAX_MINUTES = 120;

const MATCH_EPS = 0.011;

export type TipTier = (typeof TIP_TIERS)[number];

export interface TipOption {
  /** 不含小費的基準（階梯值或快捷常數）。 */
  base: number;
  /** 小費金額（0 = 無小費）。 */
  tip: number;
  /** 階梯分鐘（只有 source==='ladder' 才有值）。 */
  minutes: number | null;
  source: 'ladder' | 'preset';
}

export type TipInference =
  | { status: 'none' }
  | { status: 'no-tip'; option: TipOption }
  | { status: 'tip'; option: TipOption }
  | { status: 'ambiguous'; options: TipOption[] };

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** 平台預估報酬：分鐘 → 元（兩位小數）。 */
export function platformQuoteForMinutes(minutes: number): number {
  if (!Number.isFinite(minutes) || minutes <= 0) return 0;
  return round2(Math.max(PLATFORM_QUOTE_FLOOR, PLATFORM_QUOTE_RATE * minutes + PLATFORM_QUOTE_OFFSET));
}

function matchTier(diff: number): TipTier | null {
  for (const tier of TIP_TIERS) {
    if (Math.abs(diff - tier) <= MATCH_EPS) return tier;
  }
  return null;
}

let ladderCache: { base: number; minutes: number }[] | null = null;

/** 完整分鐘階梯表（相同 base 只留最小分鐘數；1~11 分都收斂成 45）。 */
export function platformTipLadder(): { base: number; minutes: number }[] {
  if (ladderCache) return ladderCache;
  const seen = new Map<number, number>();
  for (let m = 1; m <= TIP_LADDER_MAX_MINUTES; m += 1) {
    const base = platformQuoteForMinutes(m);
    if (!seen.has(base)) seen.set(base, m);
  }
  ladderCache = Array.from(seen, ([base, minutes]) => ({ base, minutes }));
  return ladderCache;
}

export interface InferTipOptions {
  /** 預估分鐘；有值就走確定判定。 */
  minutes?: number | null;
  /** 快捷常數（元）：後備 45/60/80/100 或歷史學到的金額。 */
  presets?: readonly number[];
}

export function inferTip(amount: number, opts: InferTipOptions = {}): TipInference {
  if (!Number.isFinite(amount) || amount <= 0) return { status: 'none' };
  const amt = round2(amount);
  const minutes = typeof opts.minutes === 'number' && Number.isFinite(opts.minutes) && opts.minutes > 0 ? opts.minutes : null;

  if (minutes !== null) {
    const base = platformQuoteForMinutes(minutes);
    const diff = round2(amt - base);
    if (Math.abs(diff) <= MATCH_EPS) return { status: 'no-tip', option: { base, tip: 0, minutes, source: 'ladder' } };
    const tier = matchTier(diff);
    if (tier !== null) return { status: 'tip', option: { base, tip: tier, minutes, source: 'ladder' } };
    return { status: 'none' };
  }

  const options: TipOption[] = [];
  const push = (option: TipOption) => {
    if (!options.some((o) => o.base === option.base && o.tip === option.tip)) options.push(option);
  };
  for (const { base, minutes: m } of platformTipLadder()) {
    const diff = round2(amt - base);
    if (Math.abs(diff) <= MATCH_EPS) {
      push({ base, tip: 0, minutes: m, source: 'ladder' });
    } else {
      const tier = matchTier(diff);
      if (tier !== null) push({ base, tip: tier, minutes: m, source: 'ladder' });
    }
  }
  const presets = Array.isArray(opts.presets) ? opts.presets : [];
  for (const p of presets) {
    if (!Number.isFinite(p) || p <= 0) continue;
    const base = round2(p);
    const diff = round2(amt - base);
    if (Math.abs(diff) <= MATCH_EPS) {
      push({ base, tip: 0, minutes: null, source: 'preset' });
    } else {
      const tier = matchTier(diff);
      if (tier !== null) push({ base, tip: tier, minutes: null, source: 'preset' });
    }
  }

  if (options.length === 0) return { status: 'none' };
  if (options.length === 1) {
    const only = options[0];
    return only.tip > 0 ? { status: 'tip', option: only } : { status: 'no-tip', option: only };
  }
  options.sort((a, b) => {
    const am = a.minutes === null ? 1 : 0;
    const bm = b.minutes === null ? 1 : 0;
    return am - bm || a.base - b.base;
  });
  return { status: 'ambiguous', options };
}
