/**
 * 估時（estTime）的「來源」模型。
 *
 * 為什麼要分來源：估時有三種可能，可信度完全不同，混在一起會出錯。
 *   'platform' 平台實際顯示的時間 —— 最可信
 *   'history'  依歷史報酬資料推算的參考值 —— 只是間接推估
 *   'manual'   使用者自己手動改的 —— 最高優先
 *
 * 核心規則：manual 一旦成立，就不可以被任何自動流程覆蓋。
 * 理由：使用者手動改估時，通常是他已經知道這一單的真實狀況（等餐、爬樓梯、地址難找），
 * 系統的推算再準也只是統計平均；自動覆蓋等於把使用者的判斷抹掉，而且是在他不知情的狀況下。
 * 所以 nextEstimateOnInputChange 對 manual 是「原封不動回傳」，不是「重新算一個看起來一樣的值」。
 *
 * 本模組只做純計算：不碰 localStorage、不 console.log、不 import React、不看時鐘。
 */

export type EstimateSource = 'platform' | 'history' | 'manual';

export interface EstimateState {
  minutes: number;
  source: EstimateSource;
}

/** 估時上限（分鐘）。超過視為異常輸入（例如誤把毫秒、地址欄位丟進來），一律夾住。 */
const MAX_ESTIMATE_MINUTES = 600;

/** 是否為「有值的正數分鐘」—— null / undefined / 0 / 負數 / NaN / Infinity 都不算。 */
const isPositiveMinutes = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

/**
 * 分鐘數正規化：四捨五入到整數、不得小於 0、上限 600。
 * 非法值（NaN / Infinity / 非數字）一律當 0，避免 NaN 汙染整條計算鏈。
 */
const normalizeMinutes = (value: number | null | undefined): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  const rounded = Math.round(value);
  if (rounded < 0) return 0;
  return Math.min(rounded, MAX_ESTIMATE_MINUTES);
};

/**
 * 平台有給就用平台，否則用歷史推估值（歷史值由呼叫端算好傳進來，本模組不自己推算）。
 * 兩者都沒有時回 { minutes: 0, source: 'history' }：代表「還沒有值，但仍是自動模式」，
 * 不是 manual —— 否則之後平台一給時間就再也更新不了。
 */
export function resolveAutoEstimate(input: {
  platformMinutes?: number | null;
  historyMinutes?: number | null;
}): EstimateState {
  const platform = input?.platformMinutes;
  if (isPositiveMinutes(platform)) {
    return { minutes: normalizeMinutes(platform), source: 'platform' };
  }
  const history = input?.historyMinutes;
  if (isPositiveMinutes(history)) {
    return { minutes: normalizeMinutes(history), source: 'history' };
  }
  return { minutes: 0, source: 'history' };
}

/**
 * 使用者手動改估時：一律變 manual。
 * 非法值（負數 / NaN）視為 0，但來源仍是 manual（使用者按過就算他的決定）。
 */
export function applyManualOverride(minutes: number): EstimateState {
  return { minutes: normalizeMinutes(minutes), source: 'manual' };
}

/** 這筆訂單的估時是否該跟著自動更新。manual 就不該（見檔頭說明）。 */
export function shouldAutoUpdate(current: EstimateState | null | undefined): boolean {
  if (!current) return true;
  return current.source !== 'manual';
}

/**
 * 使用者改了金額、或平台時間變了 → 重算估時。
 * manual：原封不動回傳同一個物件（不重新計算、不換新物件），確保人工值不被覆蓋。
 * 其他：等同 resolveAutoEstimate。
 */
export function nextEstimateOnInputChange(
  current: EstimateState | null | undefined,
  input: { platformMinutes?: number | null; historyMinutes?: number | null }
): EstimateState {
  if (current && current.source === 'manual') return current;
  return resolveAutoEstimate(input);
}

/** 新訂單／開始新的一單：恢復自動模式（上一單的手動值不該跟著帶過來）。 */
export function resetEstimateForNewOrder(input: {
  platformMinutes?: number | null;
  historyMinutes?: number | null;
}): EstimateState {
  return resolveAutoEstimate(input);
}

/** 給 UI／HUD 顯示的來源說明（繁體中文短字串）。 */
export function describeEstimateSource(source: EstimateSource): string {
  switch (source) {
    case 'platform':
      return '平台時間';
    case 'manual':
      return '手動設定';
    case 'history':
      return '歷史參考';
    default:
      return '歷史參考';
  }
}

/**
 * 使用者在算單面「直接打字」改估時時，來源該變成什麼。
 *
 * 規則：
 *   清空 → 'history'（交還自動推估，否則之後平台一給時間就再也填不進來）
 *   打的分鐘數剛好等於目前自動推估值 → 'history'（他只是把自動值打回去，不是人工判斷）
 *   其他任何值 → 'manual'（人工判斷，永久優先）
 *
 * 這是「手打」與「自動填入」唯一的分界點；漏掉這一步，手動值會在下次改金額時被吃掉。
 */
export function nextSourceOnTypedInput(typed: string, autoMinutes: string | number | null | undefined): EstimateSource {
  const trimmed = String(typed ?? '').trim();
  if (trimmed === '') return 'history';
  const auto = String(autoMinutes ?? '').trim();
  return auto !== '' && trimmed === auto ? 'history' : 'manual';
}

/**
 * 把「來源不明的輸入」收斂成三種合法值。
 * 用在讀取舊快照／舊訂單：undefined、亂字串一律當自動（'history'），
 * 只有明確寫著 manual 才保留 manual —— 寧可多算一次自動，也不要把手動值弄丟。
 */
export function normalizeEstimateSource(value: unknown): EstimateSource {
  return value === 'manual' || value === 'platform' ? value : 'history';
}

/** 金額變動時，只更新歷史參考模式下的空白或上一次自動推估值。 */
export function shouldRefreshFeeEstimate(
  minutes: string,
  source: EstimateSource,
  lastAutoMinutes: string,
  estimatedMinutes: number
): boolean {
  const wasAuto = minutes.trim() === '' || minutes === lastAutoMinutes;
  return source === 'history' && wasAuto && estimatedMinutes > 0;
}
