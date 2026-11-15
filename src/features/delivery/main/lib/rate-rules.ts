/**
 * 版本化計價規則包：把算單數學的「常數」與「法規旗標」集中成可切換的 RateRules。
 * 規則來源：
 * - `legacy`＝程式中原本的算單常數（固定費 10、單筆成本 23.03、夾單 14.81、
 *   高風險門檻 33／隱藏里程費 2、分鐘收益 4.5／3.0），出自產品說明書 v1.2.1.11 §6
 *   與 V1.2.1.11 打包檔 `page-*.js` 實際落地的評估函式。
 * - `act-20260721`＝《外送員權益保障及外送平臺管理法》施行細則（勞動部 115/6/26
 *   勞動關2字第1150142510號，2026-07-21 施行）：
 *   第2條 報酬不含小費；第3條 服務期間以分鐘計、未滿 30 秒不計／滿 30 秒進 1 分鐘；
 *   第4條 每筆訂單基本報酬最低金額算至小數第 2 位後無條件進位至小數第 1 位；
 *   第7條 預估報酬須分開揭示基本報酬與獎金；第9條 平台須提供預估里程與完成時間等資訊；
 *   第14條 外送員自負職災保險費得向平台申請支付。
 * 本模組純資料 + 純函式，不 throw、不依賴網路；localStorage 讀取有完整 try/catch。
 */

/** 一套完整的計價規則。 */
export interface RateRules {
  /** 'legacy' | 'act-20260721'。 */
  version: string;
  /** 生效日（ISO date）。 */
  effectiveFrom: string;
  /** UI 顯示名稱。 */
  label: string;
  /** 固定費（每次評估先扣）。 */
  fixedFee: number;
  /** 單筆基本成本（元）。 */
  singleBaseCost: number;
  /** 夾單基本成本（元／每單）。 */
  addonBaseCost: number;
  /** 高風險夾單的總額門檻。 */
  addonRiskFee: number;
  /** 高風險夾單的隱藏里程費門檻。 */
  addonHiddenDistanceRiskFee: number;
  /** 分鐘收益偏優質門檻。 */
  goodMinuteYield: number;
  /** 分鐘收益偏不建議門檻。 */
  badMinuteYield: number;
  /** 倍率下限。 */
  minMultiplier: number;
  /** 隱藏里程費 ≤ 0 時的保底公里數。 */
  minEstimatedKm: number;
  /**
   * true＝這套規則的「基礎成本」還是過渡值（平台實際費率尚未提供），已有 TODO(real-rates) 註記。
   * 法規類旗標（法定下限／進位／小費排除／30 秒規則）不受此影響，一律照法律生效。
   */
  placeholder: boolean;

  /* ── 專法欄位（legacy 全關） ── */
  /** 第4條：每筆訂單基本報酬最低金額（元）。 */
  legalMinBasicRewardPerOrder: number;
  /** 最低工資時薪（元），採用對應期間的官方資料。 */
  legalHourlyMinimumWage: number;
  legalRatesThrough?: string;
  /** 是否啟用逐筆訂單基本報酬檢查。 */
  legalMinRewardAppliesPerOrder: boolean;
  /** 第4條：無條件進位到小數第 1 位。 */
  rewardRoundUpToTenth: boolean;
  /** 第2條：報酬不含小費（計算與輸入皆排除）。 */
  excludeTipsFromReward: boolean;
  /** 第3條：服務期間換算分鐘的秒數門檻（0＝不做此法規換算）。 */
  serviceMinuteRoundingSeconds: number;
  /** 第7條：須分開揭示基本報酬與獎金。 */
  splitBasicAndBonus: boolean;
  /** 第14條：職災保險費得向平台申請支付。 */
  accidentInsuranceRefundable: boolean;
  /**
   * 平台每分鐘費率（元／分）。以 foodpanda 2026-10-26～11-08 報酬明細反推：
   * 12 分→49.01、20 分→81.67、29 分→118.42、48 分→196.01，斜率約 4.0833 元/分
   * （＝最低時薪 196 × 1.25 ÷ 60）。用於「法定每筆下限」與「實際超時補償」試算。
   * legacy 為 0（不做時間項）。
   */
  legalPerMinuteRate: number;
  /**
   * 每期跨行手續費（元）。平台是「每期扣一次」而不是每單扣，所以不進單筆評級。
   */
  bankFeePerPeriod: number;
}

/** 舊版（專法施行前）規則：與原本程式行為完全一致。 */
export const RATE_RULES_LEGACY: RateRules = {
  version: 'legacy',
  effectiveFrom: '2025-01-01',
  label: '舊版規則（專法前）',
  fixedFee: 10,
  singleBaseCost: 23.03,
  addonBaseCost: 14.81,
  addonRiskFee: 33,
  addonHiddenDistanceRiskFee: 2,
  goodMinuteYield: 4.5,
  badMinuteYield: 3,
  minMultiplier: 0.1,
  minEstimatedKm: 1.5,
  placeholder: false,
  legalMinBasicRewardPerOrder: 0,
  legalHourlyMinimumWage: 0,
  legalMinRewardAppliesPerOrder: false,
  rewardRoundUpToTenth: false,
  excludeTipsFromReward: false,
  serviceMinuteRoundingSeconds: 0,
  splitBasicAndBonus: false,
  accidentInsuranceRefundable: false,
  legalPerMinuteRate: 0,
  bankFeePerPeriod: 0,
};

/**
 * 專法規則（2026-07-21 施行細則）。
 *
 * ⚠️ TODO(real-rates)：`fixedFee / singleBaseCost / addonBaseCost / addonRiskFee /
 * addonHiddenDistanceRiskFee` 目前沿用舊版數字，屬**過渡值**（`placeholder: true`）。
 * 使用者之後提供的實際平台費率只改「這個物件裡的數字」，上面的邏輯與其他模組都不用動；
 * `offer-evaluation.ts` 對外揭露的 HUALIEN_* 常數也是從這個物件推導，因此會一起更新。
 *
 * 法規欄位（第2/3/4/7/14 條）已依法律生效，不隨平台費率改變。
 */
export const RATE_RULES_ACT_20260721: RateRules = {
  version: 'act-20260721',
  effectiveFrom: '2026-07-21',
  label: '外送專法（2026-07-21 施行）',
  // TODO(real-rates): 換成實際費率後把 placeholder 改 false。
  fixedFee: 10,
  singleBaseCost: 23.03,
  addonBaseCost: 14.81,
  addonRiskFee: 33,
  addonHiddenDistanceRiskFee: 2,
  goodMinuteYield: 4.5,
  badMinuteYield: 3,
  minMultiplier: 0.1,
  minEstimatedKm: 1.5,
  placeholder: true,
  legalMinBasicRewardPerOrder: 45,
  legalHourlyMinimumWage: 196,
  legalRatesThrough: '2026-12-31',
  legalMinRewardAppliesPerOrder: true,
  rewardRoundUpToTenth: true,
  excludeTipsFromReward: true,
  serviceMinuteRoundingSeconds: 30,
  splitBasicAndBonus: true,
  accidentInsuranceRefundable: true,
  legalPerMinuteRate: 4.0833,
  bankFeePerPeriod: 10,
};

/** 目前預設使用的規則（專法已於 2026-07-21 施行）。 */
export const ACTIVE_RATE_RULES: RateRules = RATE_RULES_ACT_20260721;

/** 可選規則清單（設定頁下拉用）。 */
export const RATE_RULES_OPTIONS: readonly RateRules[] = [
  RATE_RULES_ACT_20260721,
  RATE_RULES_LEGACY,
];

/** 保存規則版本的 localStorage key。 */
export const RATE_RULES_STORAGE_KEY = 'panda_rate_rules_version';

/** 依版本代號取規則；未知版本一律回目前預設規則。 */
export const resolveRateRules = (version?: string | null): RateRules => {
  const normalized = typeof version === 'string' ? version.trim() : '';
  if (!normalized) return ACTIVE_RATE_RULES;
  const matched = RATE_RULES_OPTIONS.find((rules) => rules.version === normalized);
  return matched ?? ACTIVE_RATE_RULES;
};

/** 讀取可用於 localStorage 的最小介面（方便測試注入）。 */
export interface ReadableStorage {
  getItem: (key: string) => string | null;
}

/**
 * 由 localStorage 決定要用哪一套規則（第9條／第14條等旗標隨規則包一起切換）。
 * 任何例外（無 window、被封鎖的 storage、壞值）都退回 ACTIVE_RATE_RULES，永不 throw。
 */
export const resolveRuleVersionFromStorage = (storage?: ReadableStorage | null): string => {
  try {
    const target =
      storage ??
      (typeof window !== 'undefined' && window.localStorage ? window.localStorage : null);
    if (!target) return ACTIVE_RATE_RULES.version;
    const raw = target.getItem(RATE_RULES_STORAGE_KEY);
    return resolveRateRules(raw).version;
  } catch {
    return ACTIVE_RATE_RULES.version;
  }
};

/** 把浮點誤差壓掉的四捨五入到指定小數。 */
export const roundToDecimal = (value: number, digits: number): number => {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

/** 金額四捨五入到分（2 位）。 */
export const roundMoney = (value: number): number => roundToDecimal(value, 2);

/**
 * 第4條：無條件進位到小數第 1 位。
 * 以 `Math.ceil(value*10 - 1e-9)` 實作，避免 33.1*10 = 331.00000000000006 被誤進位成 33.2。
 */
export const roundUpRewardToTenth = (value: number): number => {
  if (!Number.isFinite(value)) return 0;
  return Math.ceil(value * 10 - 1e-9) / 10;
};

/**
 * 第3條：服務期間換算分鐘。
 * - 規則未啟用（門檻 ≤ 0）→ 直接以秒 ÷ 60 保留小數（舊版行為）
 * - 未滿門檻秒數不計；滿門檻進 1 分鐘
 */
export const roundServiceMinutes = (
  totalSeconds: number,
  rules: RateRules = ACTIVE_RATE_RULES
): number => {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return 0;
  const threshold = Number.isFinite(rules.serviceMinuteRoundingSeconds)
    ? rules.serviceMinuteRoundingSeconds
    : 0;
  if (threshold <= 0) return totalSeconds / 60;
  const wholeMinutes = Math.floor(totalSeconds / 60);
  const remainderSeconds = totalSeconds - wholeMinutes * 60;
  return remainderSeconds >= threshold ? wholeMinutes + 1 : wholeMinutes;
};

/** 依本法第 5 條和細則第 3、4 條，計算單筆最低基本報酬。 */
export const minimumBasicRewardForOrder = (serviceSeconds: number, rules: RateRules): number => {
  const minutes = roundServiceMinutes(serviceSeconds, rules);
  // 優先使用「每分鐘費率」（由平台明細反推）；沒有時才退回時薪換算。
  const cents = rules.legalPerMinuteRate > 0
    ? Math.floor(rules.legalPerMinuteRate * 100 * minutes)
    : Math.floor(rules.legalHourlyMinimumWage * 125 * minutes / 60);
  const timeMinimum = rules.rewardRoundUpToTenth ? Math.ceil(cents / 10) / 10 : cents / 100;
  return Math.max(rules.legalMinBasicRewardPerOrder, timeMinimum);
};

/**
 * 平台單筆結算：**最終發放 = max(預估報酬, 實際報酬)**。
 *
 * 依 foodpanda 2026-10-26～11-08 報酬明細驗證：
 * - 實際比預估久 → 平台補差額（明細「金額調整」欄為正值）
 * - 實際比預估短 → 不扣，仍付預估報酬
 * 舊版 App 只用預估報酬，因此「跑得比預估久」的情況會低估收入。
 */
export const calcOrderPayout = (
  estimatedReward: number,
  actualSeconds: number,
  rules: RateRules
): { estimatedReward: number; actualReward: number; payout: number; adjustment: number } => {
  const estimated = Math.max(0, Number.isFinite(estimatedReward) ? estimatedReward : 0);
  const actual = minimumBasicRewardForOrder(Math.max(0, actualSeconds), rules);
  const payout = Math.max(estimated, actual);
  return {
    estimatedReward: roundMoney(estimated),
    actualReward: actual,
    payout: roundMoney(payout),
    adjustment: roundMoney(Math.max(0, payout - estimated)),
  };
};

/** 第14條：職災保險費是否得向平台申請支付（legacy 為 false）。 */
export const canClaimAccidentInsurance = (rules: RateRules = ACTIVE_RATE_RULES): boolean =>
  Boolean(rules.accidentInsuranceRefundable);
