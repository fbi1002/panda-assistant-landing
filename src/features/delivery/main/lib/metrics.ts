/**
 * 跑單期間的效益指標純函式：每分鐘收益（CPM）、每公里淨利、動態時薪、上線時數、接單率。
 * 規則來源：
 * - 每公里淨利門檻（≥ 1 km 且 ≥ 180 秒才顯示）與動態時薪曲線＝V1.2.1.11 打包檔
 *   `page-*.js` 內實際落地的函式（`RunningPanel` 直接以常數判斷是否顯示，故常數不可改）。
 * - 接單率＝已接單事件／出現單事件；原始版本取「近 1 小時」，新版戰績頁文案為「最近 10 筆」，
 *   兩者都已實作（見 calcRecentTakeRate），預設維持近 1 小時以免行為漂移。
 * - 上線時數／時薪／閒置率＝產品說明書 §8.1 今日戰績欄位定義。
 * 全部純函式、無 React、無 I/O；所有除法都先處理分母為 0。
 */
import type { OfferEvent, Order } from '@/features/delivery/main/types';

/**
 * 第3條（外送專法）：服務期間換算分鐘。實作放在 `rate-rules.ts`（單一事實來源），
 * 這裡轉出一個入口，讓只需要指標函式的呼叫端不必同時 import 兩個模組。
 */
export { roundServiceMinutes } from '@/features/delivery/main/lib/rate-rules';

/** 顯示每公里淨利所需的最小累計里程（km）。 */
export const NET_PER_KM_MIN_DISTANCE_KM = 1;
/** 顯示每公里淨利所需的最短經過時間（秒）＝3 分鐘。 */
export const NET_PER_KM_MIN_ELAPSED_SECONDS = 180;

/** 動態時薪開始由「預估值」切換到「實測值」的秒數。 */
export const DYNAMIC_HOURLY_RAMP_START_SECONDS = 180;
/** 動態時薪混合窗口：佔預估總時間的比例。 */
export const DYNAMIC_HOURLY_RAMP_RATIO = 0.55;
/** 動態時薪混合窗口下限（秒）。 */
export const DYNAMIC_HOURLY_RAMP_MIN_SECONDS = 300;
/** 動態時薪混合窗口上限（秒）。 */
export const DYNAMIC_HOURLY_RAMP_MAX_SECONDS = 1500;
/** 動態時薪相對預估值的容許上浮比例。 */
export const DYNAMIC_HOURLY_UPPER_BAND = 0.2;

/** 「最近接單率」的預設時間窗（1 小時）。 */
export const TAKE_RATE_RECENT_WINDOW_MS = 60 * 60 * 1000;
/** 「最近 N 筆接單率」的預設樣本數。 */
export const TAKE_RATE_RECENT_SAMPLE_SIZE = 10;

/** 數值收斂（等價於原始程式的 clamp）。 */
export const clampNumber = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/** 安全除法：分母 ≤ 0 或非有限值時回 0。 */
const safeDivide = (numerator: number, denominator: number): number => {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return 0;
  return numerator / denominator;
};

/** 單筆（或整趟）每分鐘收益：金額 ÷ 分鐘數。 */
export const calcMinuteYield = (fee: number, minutes: number): number =>
  Number.isFinite(fee) && fee > 0 ? safeDivide(fee, minutes) : 0;

/** 用「秒」算每分鐘收益（歷史紀錄的 breakdown.cpm 就是這個）。 */
export const calcCpmFromSeconds = (fee: number, elapsedSeconds: number): number =>
  safeDivide(Number.isFinite(fee) ? fee : 0, (Number.isFinite(elapsedSeconds) ? elapsedSeconds : 0) / 60);

/** 整趟每分鐘收益：總預估收入 ÷ 總預估分鐘。 */
export const calcGlobalCpm = (totalPlannedFee: number, totalPlannedMinutes: number): number =>
  safeDivide(Number.isFinite(totalPlannedFee) ? totalPlannedFee : 0, totalPlannedMinutes);

/** 每小時收益（元/時）。 */
export const calcHourlyRate = (amount: number, seconds: number): number =>
  safeDivide(Number.isFinite(amount) ? amount : 0, (Number.isFinite(seconds) ? seconds : 0) / 3600);

/** 上線時數。 */
export const calcOnlineHours = (onlineSeconds: number): number =>
  Number.isFinite(onlineSeconds) && onlineSeconds > 0 ? onlineSeconds / 3600 : 0;

/** 閒置率（%）：閒置秒數 ÷ 上線秒數。 */
export const calcIdleRatePercent = (idleSeconds: number, onlineSeconds: number): number =>
  clampNumber(
    safeDivide(Number.isFinite(idleSeconds) ? idleSeconds : 0, onlineSeconds) * 100,
    0,
    100
  );

/**
 * 每公里淨利（元/km）。里程或時間不足時回 null，呼叫端據此顯示 '--'。
 * 條件（與原始程式碼一致）：總收入 > 0、距離 ≥ NET_PER_KM_MIN_DISTANCE_KM、
 * 經過時間 ≥ NET_PER_KM_MIN_ELAPSED_SECONDS；結果再以總收入為上限夾住。
 */
export const calcNetPerKm = (input: {
  totalFee: number;
  distanceKm: number;
  variableCostPerKm: number;
  elapsedSeconds?: number;
}): number | null => {
  const { totalFee, distanceKm, variableCostPerKm } = input;
  if (!Number.isFinite(totalFee) || totalFee <= 0) return null;
  if (!Number.isFinite(distanceKm) || distanceKm < NET_PER_KM_MIN_DISTANCE_KM) return null;
  // 未提供 elapsedSeconds 時不做時間門檻（與原始程式碼一致：只有明確給了時間才檢查）。
  if (
    typeof input.elapsedSeconds === 'number' &&
    Number.isFinite(input.elapsedSeconds) &&
    input.elapsedSeconds < NET_PER_KM_MIN_ELAPSED_SECONDS
  ) {
    return null;
  }
  const perKmCost = Number.isFinite(variableCostPerKm) ? Math.max(0, variableCostPerKm) : 0;
  const netPerKm = (totalFee - distanceKm * perKmCost) / distanceKm;
  return Math.min(totalFee, netPerKm);
};

/**
 * 動態時薪（元/時）：前 3 分鐘用預估時薪；之後在混合窗口內以 smoothstep 過渡到實測時薪，
 * 避免剛開始跑時數字亂跳，也避免長途跑單被預估值拖住。
 * 上界允許比預估時薪高 20%（隨進度遞增），不會無限放大。
 */
export const calcDynamicHourlyRate = (input: {
  totalFee: number;
  elapsedSeconds: number;
  projectedTotalSeconds: number;
}): number => {
  const totalFee = input.totalFee;
  if (!Number.isFinite(totalFee) || totalFee <= 0) return 0;

  const elapsed = Math.max(0, Number.isFinite(input.elapsedSeconds) ? input.elapsedSeconds : 0);
  const projected = Math.max(
    0,
    Number.isFinite(input.projectedTotalSeconds) ? input.projectedTotalSeconds : 0
  );
  const actualHourly = elapsed > 0 ? (totalFee / elapsed) * 3600 : 0;

  if (projected <= 0) return Math.max(0, actualHourly);

  const projectedHourly = (totalFee / projected) * 3600;
  if (elapsed <= 0 || elapsed < DYNAMIC_HOURLY_RAMP_START_SECONDS) {
    return Math.max(0, projectedHourly);
  }

  const rampWindow = Math.max(
    1,
    clampNumber(
      DYNAMIC_HOURLY_RAMP_RATIO * projected,
      DYNAMIC_HOURLY_RAMP_MIN_SECONDS,
      DYNAMIC_HOURLY_RAMP_MAX_SECONDS
    ) - DYNAMIC_HOURLY_RAMP_START_SECONDS
  );
  const progress = clampNumber((elapsed - DYNAMIC_HOURLY_RAMP_START_SECONDS) / rampWindow, 0, 1);
  const weight = progress * progress * (3 - 2 * progress);
  const blended = projectedHourly * (1 - weight) + actualHourly * weight;
  const upperBound = projectedHourly * (1 + DYNAMIC_HOURLY_UPPER_BAND * progress);
  return clampNumber(Math.max(0, blended), 0, upperBound);
};

/** 接單率（%）：已接單數 ÷ 出現單數。 */
export const calcTakeRatePercent = (acceptedCount: number, appearedCount: number): number => {
  const appeared = Number.isFinite(appearedCount) ? Math.max(0, appearedCount) : 0;
  const accepted = Number.isFinite(acceptedCount) ? Math.max(0, acceptedCount) : 0;
  if (appeared <= 0) return 0;
  return (accepted / appeared) * 100;
};

/** 取時間窗內的事件。 */
export const countEventsWithinWindow = (
  events: readonly OfferEvent[],
  windowMs: number,
  now: number = Date.now()
): number => {
  if (!Array.isArray(events)) return 0;
  const safeWindow = Number.isFinite(windowMs) ? Math.max(0, windowMs) : 0;
  return events.filter((event) => now - Number(event?.ts || 0) <= safeWindow).length;
};

/** 取最近 N 筆事件。 */
export const takeRecentEvents = <TEvent extends OfferEvent>(
  events: readonly TEvent[],
  sampleSize: number
): TEvent[] => {
  if (!Array.isArray(events) || events.length === 0) return [];
  const size = Math.max(1, Math.floor(Number(sampleSize) || TAKE_RATE_RECENT_SAMPLE_SIZE));
  return events.slice(Math.max(0, events.length - size));
};

/** 最近接單率結果。 */
export interface RecentTakeRateResult {
  acceptedCount: number;
  appearedCount: number;
  percent: number;
}

/**
 * 最近接單率。兩種取樣方式都支援：
 * - mode 'window'（預設，等於原始版本行為）：只算近 windowMs 內的事件
 * - mode 'sample'：只算最後 sampleSize 筆（對應新版戰績頁「最近 10 筆」文案）
 * 'sample' 模式會以出現單事件為基準取出最後 N 筆，再計算其中已接單數。
 */
export const calcRecentTakeRate = (
  acceptedEvents: readonly OfferEvent[],
  offerEvents: readonly OfferEvent[],
  options?: {
    mode?: 'window' | 'sample';
    windowMs?: number;
    sampleSize?: number;
    now?: number;
  }
): RecentTakeRateResult => {
  const mode = options?.mode === 'sample' ? 'sample' : 'window';
  const appearedAll = Array.isArray(offerEvents) ? offerEvents : [];
  const acceptedAll = Array.isArray(acceptedEvents) ? acceptedEvents : [];

  if (mode === 'sample') {
    const sampleSize = options?.sampleSize ?? TAKE_RATE_RECENT_SAMPLE_SIZE;
    const recentAppeared = takeRecentEvents(appearedAll, sampleSize);
    if (recentAppeared.length === 0) {
      return { acceptedCount: 0, appearedCount: 0, percent: 0 };
    }
    const oldestTs = Math.min(...recentAppeared.map((event) => Number(event?.ts || 0)));
    const acceptedCount = acceptedAll.filter((event) => Number(event?.ts || 0) >= oldestTs).length;
    return {
      acceptedCount,
      appearedCount: recentAppeared.length,
      percent: calcTakeRatePercent(acceptedCount, recentAppeared.length),
    };
  }

  const now = Number.isFinite(options?.now) ? (options?.now as number) : Date.now();
  const windowMs = options?.windowMs ?? TAKE_RATE_RECENT_WINDOW_MS;
  const appearedCount = countEventsWithinWindow(appearedAll, windowMs, now);
  const acceptedCount = countEventsWithinWindow(acceptedAll, windowMs, now);
  return {
    acceptedCount,
    appearedCount,
    percent: calcTakeRatePercent(acceptedCount, appearedCount),
  };
};

/** 尚未送達的預估剩餘秒數（不含目前站點）。 */
export const calcRemainingSeconds = (orders: readonly Order[], currentLegIndex: number): number => {
  if (!Array.isArray(orders)) return 0;
  return orders.reduce((sum, order, index) => {
    if (index <= currentLegIndex) return sum;
    if (order.status === 'completed') return sum;
    return sum + Math.max(0, Number(order.estTime) || 0) * 60;
  }, 0);
};

/** 整趟總預估分鐘（所有未刪除站點）。 */
export const calcPlannedMinutes = (orders: readonly Order[]): number => {
  if (!Array.isArray(orders)) return 0;
  return orders.reduce((sum, order) => sum + Math.max(0, Number(order.estTime) || 0), 0);
};

/** 整趟總計畫收入。 */
export const calcPlannedFee = (orders: readonly Order[]): number => {
  if (!Array.isArray(orders)) return 0;
  return orders.reduce((sum, order) => sum + (Number.isFinite(order.fee) ? Math.max(0, order.fee) : 0), 0);
};

/** 已完成站數。 */
export const countCompletedOrders = (orders: readonly Order[]): number =>
  Array.isArray(orders) ? orders.filter((order) => order.status === 'completed').length : 0;
