/**
 * 接單評估（算單）核心：把「總運費 / 預估時間 / 單數 / 倍率 / 每公里成本」換算成
 * 隱藏里程費、預估距離、成本、淨利、分鐘收益、評級，以及專法要求的
 * 基本報酬／獎金分開揭示與每單最低報酬。
 * 規則來源：
 * - 常數與公式＝產品說明書 v1.2.1.11 §6 ＋ V1.2.1.11 打包檔 `page-*.js` 實際落地的
 *   評估函式（固定費 10、單筆 23.03、夾單 14.81、高風險 33／隱藏里程費 2、
 *   分鐘收益 4.5／3.0、隱藏里程費 ≤ 0 時保底 1.5 km）。
 * - 法規＝《外送員權益保障及外送平臺管理法》施行細則（2026-07-21 施行）：
 *   第2條 報酬排除小費、第3條 服務期間 30 秒規則、第4條 每單基本報酬下限且無條件進位
 *   至小數第 1 位、第7條 基本報酬與獎金須分開揭示。細節集中在 `rate-rules.ts`。
 * 未提供 rules 時一律使用 ACTIVE_RATE_RULES（專法），要回舊行為請明確傳 RATE_RULES_LEGACY。
 * 注意：`netProfit` 以**法定保底後報酬**計算，與 `level` 的計算基準一致（避免「評級說可接、
 * 淨利卻顯示很低」的矛盾）；未保底的值可看 `rawMinuteYield` / `rawLevel`。
 * 本模組純函式、無 React、無 I/O、不 throw。
 */
import type { OfferEvalLevel, OrderType, VehicleProfile } from '@/features/delivery/main/types';
import { calcVehicleVariableCostPerKm } from '@/features/delivery/main/lib/settings-utils';
import {
  ACTIVE_RATE_RULES,
  RATE_RULES_ACT_20260721,
  resolveRateRules,
  roundMoney,
  roundServiceMinutes,
  roundUpRewardToTenth,
  type RateRules,
} from '@/features/delivery/main/lib/rate-rules';

/**
 * 固定費（保留給既有元件 import）。
 * 由「目前生效的規則」推導，因此日後只改 `RATE_RULES_ACT_20260721` 的數字，
 * 這裡的顯示值與計算值會一起更新（單點修改）。
 */
export const HUALIEN_FIXED_FEE = RATE_RULES_ACT_20260721.fixedFee;
/** 單筆基本成本（元）。 */
export const HUALIEN_SINGLE_BASE_COST = RATE_RULES_ACT_20260721.singleBaseCost;
/** 夾單基本成本（元／每單）。 */
export const HUALIEN_ADDON_BASE_COST = RATE_RULES_ACT_20260721.addonBaseCost;
/** 高風險夾單的「總額」門檻：報酬 ≤ 33 視為高風險（說明書 §6.4）。 */
export const HUALIEN_ADDON_RISK_FEE = RATE_RULES_ACT_20260721.addonRiskFee;
/** 高風險夾單的「隱藏里程費」門檻：≤ 2 元視為高風險（說明書 §6.4）。 */
export const HUALIEN_ADDON_HIDDEN_DISTANCE_RISK_FEE =
  RATE_RULES_ACT_20260721.addonHiddenDistanceRiskFee;
/** 分鐘收益高於此值偏優質（說明書 §6.5）。 */
export const GOOD_MINUTE_YIELD_THRESHOLD = RATE_RULES_ACT_20260721.goodMinuteYield;
/** 分鐘收益低於此值偏不建議（說明書 §6.5）。 */
export const BAD_MINUTE_YIELD_THRESHOLD = RATE_RULES_ACT_20260721.badMinuteYield;
/** 倍率下限，避免除以 0。 */
export const MIN_MULTIPLIER = RATE_RULES_ACT_20260721.minMultiplier;
/** 隱藏里程費回推距離時的保底公里數。 */
export const MIN_ESTIMATED_KM = RATE_RULES_ACT_20260721.minEstimatedKm;

/** 依單數與（可選的）明確情境決定訂單型態。 */
export const resolveOrderType = (
  orderCount: number,
  orderType?: OrderType | null
): OrderType => {
  if (orderType === 'single' || orderType === 'stack' || orderType === 'addon') {
    return orderType;
  }
  const count = Math.max(1, Math.floor(Number(orderCount) || 1));
  return count <= 1 ? 'single' : 'stack';
};

/**
 * 基本成本：單筆 singleBaseCost；夾單每單 addonBaseCost；
 * 疊單 = 第一單單筆成本 + 之後每單夾單成本（說明書 §6.3）。
 */
export const calcBaseCost = (
  orderType: OrderType,
  orderCount: number,
  rules: RateRules = ACTIVE_RATE_RULES
): number => {
  const count = Math.max(1, Math.floor(Number(orderCount) || 1));
  if (orderType === 'single') return rules.singleBaseCost;
  if (orderType === 'addon') return rules.addonBaseCost * count;
  return rules.singleBaseCost + rules.addonBaseCost * Math.max(0, count - 1);
};

/** 底線總額 = 固定費 + 基本成本 × 倍率（四捨五入到分）。 */
export const calcMinExpectedFee = (
  orderCount: number,
  multiplier: number,
  orderType?: OrderType | null,
  rules: RateRules = ACTIVE_RATE_RULES
): number => {
  const count = Math.max(1, Math.floor(Number(orderCount) || 1));
  const safeMultiplier = Number.isFinite(multiplier)
    ? Math.max(rules.minMultiplier, multiplier)
    : 1;
  const base = calcBaseCost(resolveOrderType(count, orderType), count, rules);
  return roundMoney(rules.fixedFee + base * safeMultiplier);
};

/**
 * 倍率 = 總運費 ÷ 最低每單價（UI 上的「倍率基準」）。
 * 說明書只說「依最低每單價換算出的倍率」；除以 0 時退化為 1 以維持評估可用。
 */
export const calcMultiplier = (
  totalFee: number,
  baseFee: number,
  rules: RateRules = ACTIVE_RATE_RULES
): number => {
  const fee = Number.isFinite(totalFee) ? Math.max(0, totalFee) : 0;
  const base = Number.isFinite(baseFee) ? baseFee : 0;
  if (base <= 0) return 1;
  return Math.max(rules.minMultiplier, fee / base);
};

/** 依分鐘收益給評級；分鐘收益 ≤ 0 或無效時回 'neutral'。 */
export const resolveMinuteYieldLevel = (
  minuteYield: number,
  rules: RateRules = ACTIVE_RATE_RULES
): OfferEvalLevel => {
  if (!Number.isFinite(minuteYield) || minuteYield <= 0) return 'neutral';
  if (minuteYield > rules.goodMinuteYield) return 'good';
  if (minuteYield < rules.badMinuteYield) return 'reject';
  return 'consider';
};

/** 評估輸入。 */
export interface OfferEvaluationInput {
  /** 這一趟看到的總運費（元）。專法下若含小費請另外帶 `tips`。 */
  totalFee: number;
  /** 預估總時間（分）。 */
  minutes: number;
  /** 單數（1～3 為主）。 */
  orderCount: number;
  /** 明確情境；未給則依單數推導。 */
  orderType?: OrderType | null;
  /** 倍率；未給則視為 1。 */
  multiplier: number;
  /** 當前車輛每公里變動成本（元/km）。 */
  variableCostPerKm: number;
  /** 是否啟用底線提醒（決定 lowFeeWarning）。 */
  bottomLineAlertEnabled?: boolean;
  /**
   * 第2條：小費金額。**不計入報酬、也不計入評級**，只用於「實拿」顯示；
   * 報酬基礎 = totalFee − tipAmount（僅在規則的 excludeTipsFromReward 為 true 時）。
   */
  tipAmount?: number;
  /** @deprecated 舊欄位名，等同 `tipAmount`；新程式請用 `tipAmount`。 */
  tips?: number;
  /** 第7條：獎金金額（需 splitBasicAndBonus 才會拆出）。 */
  bonusFee?: number;
  /** 若已知服務秒數，可用第3條 30 秒規則換算分鐘（優先於 minutes）。 */
  serviceSeconds?: number;
}

/** 評估結果（欄位名稱與原始程式碼回傳物件一致，並追加專法欄位）。 */
export interface OfferEvaluation {
  orderType: OrderType;
  /** 報酬基礎 − 固定費（報酬基礎已排除小費）。 */
  variableFee: number;
  /** 用倍率回推後的基準金額。 */
  unscaledFee: number;
  /** 隱藏里程費 = unscaledFee − 基本成本。 */
  hiddenDistanceFee: number;
  /** 依隱藏里程費回推的預估距離（km）。 */
  estimatedKm: number;
  /** 預估成本 = 距離 × 每公里成本。 */
  tripCost: number;
  /** 淨利 = 預估報酬（已含法定保底）− 預估成本。不含小費（小費只影響「實拿」）。 */
  netProfit: number;
  /**
   * 分鐘收益（元/分）＝ **保底後預估報酬** ÷ 分鐘。
   * 專法 45 元下限是實際會拿到的錢，因此評級與時薪一律用保底後金額；
   * 未保底的值請看 `rawMinuteYield`。
   */
  minuteYield: number;
  /** 淨分鐘收益；與 minuteYield 同值，保留原欄位名。 */
  netCpm: number;
  /** 每分鐘收益的別名（部分 UI 使用 minCpm 命名）。 */
  minCpm: number;
  /** 未計入法定保底的分鐘收益（診斷／比較用，UI 不應顯示）。 */
  rawMinuteYield: number;
  /** 換算時薪（元/時）。 */
  netHourly: number;
  /** 四捨五入後時薪。 */
  netHourlyRounded: number;
  /** 底線總額（固定費 + 基本成本 × 倍率）。 */
  minExpectedFee: number;
  /** 是否為高風險夾單。 */
  highRiskAddon: boolean;
  /** 是否要跳低價警示（需開啟底線提醒）。 */
  lowFeeWarning: boolean;
  /** 評級（已計入法定保底；UI 一律用這個）。 */
  level: OfferEvalLevel;
  /** 未計入法定保底的評級（診斷／比較用，UI 不應顯示）。 */
  rawLevel: OfferEvalLevel;

  /* ── 專法（2026-07-21）欄位 ── */
  /**
   * 第4條：**套用法定下限後的「每單」基本報酬**（已無條件進位至小數第 1 位）。
   * 定義固定為「單一訂單的金額」，不是整批；整批請看 `totalReward`。
   */
  basicReward: number;
  /** 第7條：獎金金額（與基本報酬分開揭示）。 */
  bonusAmount: number;
  /**
   * 整批預估報酬 =
   * `basicReward × orderCount + bonusAmount`（規則以「每單」套用下限時，即
   * `legalMinRewardAppliesPerOrder === true`）。
   * 若日後改成整批套用下限（false），為避免總額被低估會取 `max(報酬基礎, basicReward)`。
   */
  totalReward: number;
  /** 是否套用了法定每單最低報酬。 */
  legalMinApplied: boolean;
  /** 本次計算使用的規則版本。 */
  rulesVersion: string;
  /** 第2條：本次帶入的小費（原樣透傳，不計入報酬與評級，僅供「實拿」顯示）。 */
  tipAmount: number;
  /** 第2條：排除小費後的報酬基礎（＝本模組計算報酬與評級的基準）。 */
  rewardExcludingTip: number;
}

/** 把未知輸入收斂成非負有限數。 */
const toNonNegative = (value: unknown): number => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.max(0, numeric) : 0;
};

/**
 * 主評估函式。
 * 計算順序：
 * 1. 第2條 排除小費得「報酬基礎」→ 2. 扣固定費 → 3. 用倍率回推 → 4. 減基本成本得隱藏里程費
 * 5. 回推距離 → 6. 距離 × 每公里成本 = 預估成本 → 7. 淨利 → 8. 第3條 分鐘換算
 * 9. 分鐘收益與評級 → 10. 第4條 每單基本報酬下限＋進位 → 11. 第7條 基本報酬／獎金拆分
 */
export const evaluateOffer = (
  input: OfferEvaluationInput,
  rules: RateRules = ACTIVE_RATE_RULES
): OfferEvaluation => {
  const grossFee = Number.isFinite(input.totalFee) ? Math.max(0, input.totalFee) : 0;
  // tipAmount 為正式欄位；tips 為舊別名（保留相容）。
  const tipAmount = toNonNegative(input.tipAmount ?? input.tips);
  // 第2條：報酬不含小費、實物及其他非勞務對價。
  const rewardBase = rules.excludeTipsFromReward ? Math.max(0, grossFee - tipAmount) : grossFee;
  const minutes =
    typeof input.serviceSeconds === 'number' && Number.isFinite(input.serviceSeconds)
      ? roundServiceMinutes(input.serviceSeconds, rules)
      : Number.isFinite(input.minutes)
        ? Math.max(0, input.minutes)
        : 0;
  const orderCount = Math.max(1, Math.floor(Number(input.orderCount) || 1));
  const orderType = resolveOrderType(orderCount, input.orderType);
  const multiplier = Number.isFinite(input.multiplier)
    ? Math.max(rules.minMultiplier, input.multiplier)
    : 1;
  const variableCostPerKm = Number.isFinite(input.variableCostPerKm)
    ? Math.max(0, input.variableCostPerKm)
    : 0;

  const baseCost = calcBaseCost(orderType, orderCount, rules);
  const variableFee = Math.max(0, rewardBase - rules.fixedFee);
  const unscaledFee = multiplier > 0 ? variableFee / multiplier : variableFee;
  const hiddenDistanceFee = unscaledFee - baseCost;
  const estimatedKm =
    hiddenDistanceFee <= 0
      ? rules.minEstimatedKm
      : hiddenDistanceFee / 10 + rules.minEstimatedKm;
  const tripCost = estimatedKm * variableCostPerKm;
  const minExpectedFee = calcMinExpectedFee(orderCount, multiplier, orderType, rules);
  const highRiskAddon =
    orderType === 'addon' &&
    (hiddenDistanceFee <= rules.addonHiddenDistanceRiskFee || rewardBase <= rules.addonRiskFee);

  // 第7條：獎金只在規則要求分開揭示時才從基本報酬中拆出。
  const bonusInput = rules.splitBasicAndBonus
    ? Math.min(toNonNegative(input.bonusFee), rewardBase)
    : 0;
  const basicBasis = Math.max(0, rewardBase - bonusInput);
  const perOrderBasic = basicBasis / orderCount;
  let basicReward = perOrderBasic;
  let legalMinApplied = false;
  // 第4條：每筆訂單基本報酬不得低於法定最低金額。
  if (rules.legalMinBasicRewardPerOrder > 0 && basicReward < rules.legalMinBasicRewardPerOrder) {
    basicReward = rules.legalMinBasicRewardPerOrder;
    legalMinApplied = true;
  }
  // 第4條：無條件進位至小數第 1 位。
  if (rules.rewardRoundUpToTenth) {
    basicReward = roundUpRewardToTenth(basicReward);
  }
  // 整批基本報酬：
  // - 法定下限以「每單」套用時（專法，legalMinRewardAppliesPerOrder = true）
  //   → basicReward × orderCount（即 lead 定案的公式）
  // - 若規則改成整批套用（false）→ 取 max(報酬基礎, basicReward)，避免總額被低估
  const basicRewardTotal = rules.legalMinRewardAppliesPerOrder
    ? basicReward * orderCount
    : Math.max(basicBasis, basicReward);
  const totalReward = roundMoney(basicRewardTotal + bonusInput);

  // 分鐘收益／評級一律以「保底後報酬」為準（專法下限是實際會拿到的錢）；
  // rawMinuteYield / rawLevel 保留未保底結果，僅供診斷與比較。
  const rawMinuteYield = minutes > 0 ? rewardBase / minutes : 0;
  const minuteYield = minutes > 0 ? totalReward / minutes : 0;
  const netHourly = 60 * minuteYield;
  const netHourlyRounded = Math.round(netHourly);

  /** 依報酬金額與分鐘收益算評級；高風險夾單一律 reject。 */
  const resolveLevel = (rewardAmount: number, yieldValue: number): OfferEvalLevel => {
    if (rewardAmount <= 0) return 'neutral';
    if (highRiskAddon) return 'reject';
    if (minutes <= 0) return 'neutral';
    return resolveMinuteYieldLevel(yieldValue, rules);
  };
  const level = resolveLevel(totalReward, minuteYield);
  const rawLevel = resolveLevel(rewardBase, rawMinuteYield);

  return {
    orderType,
    variableFee,
    unscaledFee,
    hiddenDistanceFee,
    estimatedKm,
    tripCost,
    netProfit: roundMoney(totalReward - tripCost),
    minuteYield,
    netCpm: minuteYield,
    minCpm: minuteYield,
    rawMinuteYield,
    netHourly,
    netHourlyRounded,
    minExpectedFee,
    highRiskAddon,
    lowFeeWarning: Boolean(input.bottomLineAlertEnabled) && highRiskAddon,
    level,
    rawLevel,
    basicReward: roundMoney(basicReward),
    bonusAmount: roundMoney(bonusInput),
    totalReward,
    legalMinApplied,
    rulesVersion: rules.version,
    tipAmount,
    rewardExcludingTip: roundMoney(rewardBase),
  };
};

/** 用車輛設定檔直接評估（自動帶入每公里成本）。 */
export const evaluateOfferForVehicle = (
  input: Omit<OfferEvaluationInput, 'variableCostPerKm'>,
  vehicle: VehicleProfile | null | undefined,
  rules: RateRules = ACTIVE_RATE_RULES
): OfferEvaluation =>
  evaluateOffer(
    { ...input, variableCostPerKm: calcVehicleVariableCostPerKm(vehicle) },
    rules
  );

/**
 * 評級對應的建議文字（給 UI / HUD 顯示用，非計算）。
 * `legalMinApplied = true` 時會在提示後補上「已套用法定下限 X 元/單」，
 * 讓外送員知道這個評級是用保底後金額算的（第4條）。
 */
export const describeOfferLevel = (
  level: OfferEvalLevel,
  highRiskAddon = false,
  rules: RateRules = ACTIVE_RATE_RULES,
  legalMinApplied = false
): { title: string; hint: string } => {
  const legalNote =
    legalMinApplied && rules.legalMinBasicRewardPerOrder > 0
      ? `（已套用法定下限 ${rules.legalMinBasicRewardPerOrder} 元/單）`
      : '';
  if (highRiskAddon) {
    return {
      title: '高風險夾單',
      hint: `隱藏里程費偏低或總額過低，建議跳過${legalNote}`,
    };
  }
  switch (level) {
    case 'good':
      return {
        title: '偏優質',
        hint: `分鐘收益高於 ${rules.goodMinuteYield} 元/分${legalNote}`,
      };
    case 'consider':
      return { title: '建議再看情況', hint: `分鐘收益介於中間區間${legalNote}` };
    case 'reject':
      return {
        title: '偏不建議',
        hint: `分鐘收益低於 ${rules.badMinuteYield} 元/分${legalNote}`,
      };
    default:
      return { title: '等待評估', hint: '請輸入總運費與預估時間' };
  }
};

/** 直接吃 `evaluateOffer` 的結果產生建議文字（自動判斷是否套用法定下限）。 */
export const describeOfferLevelFromEvaluation = (
  evaluation: OfferEvaluation
): { title: string; hint: string } =>
  describeOfferLevel(
    evaluation.level,
    evaluation.highRiskAddon,
    resolveRateRules(evaluation.rulesVersion),
    evaluation.legalMinApplied
  );

/**
 * 第7條揭示用的文字：把基本報酬與獎金分開列出，避免只顯示合計。
 */
export const formatRewardBreakdown = (evaluation: OfferEvaluation): string => {
  const bonus = evaluation.bonusAmount > 0 ? ` + 獎金 $${evaluation.bonusAmount.toFixed(2)}` : '';
  return `基本報酬 $${evaluation.basicReward.toFixed(2)}${bonus} = 預估 $${evaluation.totalReward.toFixed(2)}`;
};

/**
 * 把總預估分鐘拆成各單的預估分鐘（疊單顯示用，例如 3 疊單顯示 (24+10+10 分)）。
 * 說明書未載明每單固定分鐘，原始程式碼由呼叫端傳入；此處預設 10 分並可覆寫。
 */
export const splitMinutesAcrossOrders = (
  totalMinutes: number,
  orderCount: number,
  perOrderMinutes = 10
): number[] => {
  const count = Math.max(1, Math.floor(Number(orderCount) || 1));
  const total = Number.isFinite(totalMinutes) ? Math.max(0, totalMinutes) : 0;
  const per = Number.isFinite(perOrderMinutes) && perOrderMinutes > 0 ? perOrderMinutes : 10;
  const first = total - (count - 1) * per;
  if (count === 1) return [Math.round(total)];
  if (first < per) return Array.from({ length: count }, () => Math.round(total / count));
  return [Math.round(first), ...Array.from({ length: count - 1 }, () => per)];
};
