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
 * 評級與淨利以報價估算，法定下限獨立列出。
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
  minimumBasicRewardForOrder,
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
  /** 每筆訂單自接單至完成的秒數。疊單不能由總工時平均推得。 */
  orderServiceSeconds?: readonly number[];
  /** 台灣日期 YYYY-MM-DD，缺省時以所選規則的生效日試算。 */
  serviceDate?: string;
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
  /** 預估淨利採報價（扣除小費）減預估成本。 */
  netProfit: number;
  /**
   * 分鐘收益（元/分）使用輸入的預估報酬。
   * 未保底的值請看 `rawMinuteYield`。
   */
  minuteYield: number;
  /** 淨分鐘收益；與 minuteYield 同值，保留原欄位名。 */
  netCpm: number;
  /** 每分鐘收益的別名（部分 UI 使用 minCpm 命名）。 */
  minCpm: number;
  /** 相容欄位，與 minuteYield 相同。 */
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
  /** 以平台報價和預估工時評級。 */
  level: OfferEvalLevel;
  /** 相容欄位，與 level 相同。 */
  rawLevel: OfferEvalLevel;

  /** 平均每筆基本報酬，供舊呼叫端使用。 */
  basicReward: number;
  /** 輸入報價中，扣除獎金與小費後的整批基本報酬。 */
  basicRewardTotal: number;
  bonusAmount: number;
  totalReward: number;
  /** 法定基本報酬下限。缺逐筆時間時只含固定保障額。 */
  legalMinimumReward: number | null;
  legalShortfall: number;
  legalCheck: 'disabled' | 'out-of-range' | 'fixed-only' | 'estimated';
  /** 報價中的獎金是否已明確填寫或為零。 */
  bonusKnown: boolean;
  /** 本次計算使用的規則版本。 */
  rulesVersion: string;
  /** 第2條：本次帶入的小費（原樣透傳，不計入報酬與評級，僅供「實拿」顯示）。 */
  tipAmount: number;
  /** 第2條：排除小費後的報酬基礎（＝本模組計算報酬與評級的基準）。 */
  rewardExcludingTip: number;

  /**
   * 這次評估用哪一套模型：
   * - `platform`：專法生效後的平台線性公式 `max(45, 4.0833 × 每單分鐘)`（真實計價）
   * - `legacy`：舊花蓮模型（固定費／隱藏里程費／底線總額），保留作對照
   */
  model: 'platform' | 'legacy';
  /**
   * 平台公式「應該付」的報酬（逐單試算）；legacy 或無時間資訊時為 null。
   * 用來檢核使用者輸入的報價有沒有低於平台應付金額。
   */
  platformExpectedReward: number | null;
  /** 輸入報價 − 平台應付（負值＝平台少給、正值＝多給）。 */
  platformRewardGap: number | null;
}

/** 把未知輸入收斂成非負有限數。 */
const toNonNegative = (value: unknown): number => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.max(0, numeric) : 0;
};

/* 報價用於評級與淨利，法定下限和差額另行計算。 */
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
  /**
   * 專法計價只有時間維度（`max(45, 4.0833 × 分鐘)`），里程不參與報酬計算，
   * 所以 platform 模式下距離模型（隱藏里程費 → 回推公里 → 里程成本）全部歸零；
   * 這些欄位保留給 legacy 對照與舊資料相容。
   */
  const platformPricing = rules.legalMinRewardAppliesPerOrder;
  const hiddenDistanceFee = platformPricing ? 0 : unscaledFee - baseCost;
  const estimatedKm = platformPricing
    ? 0
    : hiddenDistanceFee <= 0
      ? rules.minEstimatedKm
      : hiddenDistanceFee / 10 + rules.minEstimatedKm;
  const tripCost = platformPricing ? 0 : estimatedKm * variableCostPerKm;
  const minExpectedFee = calcMinExpectedFee(orderCount, multiplier, orderType, rules);
  const highRiskAddon =
    orderType === 'addon' &&
    (platformPricing
      ? rewardBase <= rules.addonRiskFee
      : hiddenDistanceFee <= rules.addonHiddenDistanceRiskFee || rewardBase <= rules.addonRiskFee);

  const bonusKnown = rules.splitBasicAndBonus && typeof input.bonusFee === 'number'
    && Number.isFinite(input.bonusFee) && input.bonusFee >= 0 && input.bonusFee <= rewardBase;
  const bonusInput = bonusKnown ? roundMoney(input.bonusFee ?? 0) : 0;
  const totalReward = roundMoney(rewardBase);
  const basicBasis = roundMoney(Math.max(0, totalReward - bonusInput));

  const serviceDate = input.serviceDate ?? rules.effectiveFrom;
  /**
   * 沒有逐單服務時間時的推定：**每一單都用整趟 ETA**。
   *
   * 疊單（一個金額含多單）時，平台只給一個整體 ETA，兩單的服務期間是重疊的；
   * 若把 ETA 除以單數（20 分 / 2 單 = 每單 10 分），每單都會掉到 45 元地板，
   * 法定下限被算成 90 元，於是 110 元看似達標——實際下限是 163 元，差 53 元。
   * 因此這裡一律以整趟時間套用到每一單。
   */
  const totalSeconds = input.serviceSeconds ?? input.minutes * 60;
  const orderSeconds = input.orderServiceSeconds
    ?? (totalSeconds > 0 ? Array.from({ length: orderCount }, () => totalSeconds) : []);
  const hasOrderTimes = orderSeconds.length === orderCount
    && orderSeconds.every((seconds) => Number.isFinite(seconds) && seconds >= 0);
  let legalCheck: OfferEvaluation['legalCheck'] = 'disabled';
  let legalMinimumReward: number | null = null;
  if (rules.legalMinRewardAppliesPerOrder) {
    if (serviceDate < rules.effectiveFrom || (rules.legalRatesThrough && serviceDate > rules.legalRatesThrough)) {
      legalCheck = 'out-of-range';
    } else {
      legalCheck = hasOrderTimes ? 'estimated' : 'fixed-only';
      legalMinimumReward = hasOrderTimes
        ? roundMoney(orderSeconds.reduce((sum, seconds) => sum + minimumBasicRewardForOrder(seconds, rules), 0))
        : roundMoney(rules.legalMinBasicRewardPerOrder * orderCount);
    }
  }

  const rawMinuteYield = minutes > 0 ? totalReward / minutes : 0;
  const minuteYield = minutes > 0 ? totalReward / minutes : 0;
  const netHourly = 60 * minuteYield;
  const netHourlyRounded = Math.round(netHourly);

  /**
   * 評估模型：專法生效後，平台的真實計價就是 `max(45, 4.0833 × 每單分鐘)`，
   * 不再有「隱藏里程費／底線總額」這種花蓮舊模型。因此把 model 明確標出來，
   * UI 才能把舊模型欄位降級為對照資訊。
   */
  const model: OfferEvaluation['model'] = rules.legalMinRewardAppliesPerOrder ? 'platform' : 'legacy';
  const platformSeconds = hasOrderTimes
    ? orderSeconds
    : minutes > 0
      ? Array.from({ length: orderCount }, () => minutes * 60)
      : null;
  const platformExpectedReward =
    model === 'platform' && platformSeconds
      ? roundMoney(
          platformSeconds.reduce((sum, seconds) => sum + minimumBasicRewardForOrder(seconds, rules), 0)
        )
      : null;
  const platformRewardGap =
    platformExpectedReward === null ? null : roundMoney(basicBasis - platformExpectedReward);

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
    netProfit: grossFee > 0 ? roundMoney(totalReward - tripCost) : 0,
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
    basicReward: roundMoney(basicBasis / orderCount),
    basicRewardTotal: basicBasis,
    bonusAmount: roundMoney(bonusInput),
    totalReward,
    legalMinimumReward,
    legalShortfall: grossFee > 0 && legalMinimumReward !== null
      ? roundMoney(Math.max(0, legalMinimumReward - basicBasis))
      : 0,
    legalCheck,
    bonusKnown,
    rulesVersion: rules.version,
    tipAmount,
    rewardExcludingTip: roundMoney(rewardBase),
    model,
    platformExpectedReward,
    platformRewardGap,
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

/** 依評級產生畫面提示。 */
export const describeOfferLevel = (
  level: OfferEvalLevel,
  highRiskAddon = false,
  rules: RateRules = ACTIVE_RATE_RULES
): { title: string; hint: string } => {
  if (highRiskAddon) {
    return {
      title: '高風險夾單',
      hint: `隱藏里程費偏低或總額過低，建議跳過`,
    };
  }
  switch (level) {
    case 'good':
      return {
        title: '偏優質',
        hint: `分鐘收益高於 ${rules.goodMinuteYield} 元/分`,
      };
    case 'consider':
      return { title: '建議再看情況', hint: `分鐘收益介於中間區間` };
    case 'reject':
      return {
        title: '偏不建議',
        hint: `分鐘收益低於 ${rules.badMinuteYield} 元/分`,
      };
    default:
      return { title: '等待評估', hint: '請輸入總運費與預估時間' };
  }
};

/** 依這次評估採用的規則產生建議文字。 */
export const describeOfferLevelFromEvaluation = (
  evaluation: OfferEvaluation
): { title: string; hint: string } =>
  describeOfferLevel(
    evaluation.level,
    evaluation.highRiskAddon,
    resolveRateRules(evaluation.rulesVersion)
  );

/**
 * 第7條揭示用的文字：把基本報酬與獎金分開列出，避免只顯示合計。
 */
export const formatRewardBreakdown = (evaluation: OfferEvaluation): string => {
  if (!evaluation.bonusKnown) return '獎金未填，請依平台明細確認基本報酬。';
  return `基本報酬 $${evaluation.basicRewardTotal.toFixed(2)} · 獎金 $${evaluation.bonusAmount.toFixed(2)}`;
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
