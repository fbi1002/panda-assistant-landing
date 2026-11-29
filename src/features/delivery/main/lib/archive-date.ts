import type { DailySnapshot, OldRun, Run } from '../types';

/**
 * 戰績「歸日」與單日統計的純函式。
 *
 * 為什麼要抽出來：
 * - 戰績頁原本是「把全部 run 攤平後用時間字串（HH:mm）排序」，一旦跨過午夜
 *   （23:5x 接單、00:1x 完成）那筆就會被算到前一天，日結金額、單數、服務時間全部錯。
 * - 時區若交給執行環境（new Date(ms).getDate()），同一份資料在 UTC 的 CI 與台北的手機上
 *   會得到不同日期，測試也無法重現。因此一律用 Intl.DateTimeFormat 明確指定 Asia/Taipei。
 *
 * 全部是純函式：不讀寫 localStorage／IndexedDB、不 console.log、不碰 React、不改輸入。
 */

/** 戰績歸日使用的時區（固定，不吃執行環境的本地時區）。 */
export const TAIPEI_TIME_ZONE = 'Asia/Taipei';

/**
 * 只用來把 epoch ms 轉成台北的「年/月/日」三個數字。
 * calendar / numberingSystem 明確指定，避免某些環境回傳民國年或非拉丁數字。
 */
const taipeiDateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: TAIPEI_TIME_ZONE,
  calendar: 'gregory',
  numberingSystem: 'latn',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * epoch ms → 台北時區的 'YYYY-MM-DD'。
 * 傳入非有限值或 <= 0 這種「沒有時間」的值時回 ''（呼叫端可用空字串代表未歸日）。
 */
export function toTaipeiDateKey(epochMs: number): string {
  if (!Number.isFinite(epochMs) || epochMs <= 0) return '';
  const parts = taipeiDateFormatter.formatToParts(new Date(epochMs));
  let year = '';
  let month = '';
  let day = '';
  for (const part of parts) {
    if (part.type === 'year') year = part.value;
    else if (part.type === 'month') month = part.value;
    else if (part.type === 'day') day = part.value;
  }
  if (!year || !month || !day) return '';
  return `${year}-${month}-${day}`;
}

/**
 * 這筆戰績該歸到哪一天。
 *
 * 以「完成時間」為準的理由：外送員看的是「我今天賺了多少、送了幾單」，
 * 判斷依據是收入實際入袋／服務實際結束的那一刻。跨午夜的那趟（23:55 接、00:10 完）
 * 收入是在 00:10 之後才拿到的，歸到隔天，日結數字才會跟平台報表與實際入帳對得上；
 * 若用 startedAt，跨午夜的那趟會被算進前一天，造成「昨天多一單、今天少一單」。
 *
 * 退回順序不可顛倒：endedAt → breakdown 裡最大的 completedAt → startedAt → ''。
 * （breakdown 的最大 completedAt 才是這趟真正的收尾時間；startedAt 只是最後保險。）
 */
export function runArchiveDateKey(run: Run): string {
  const endedAt = Number(run?.endedAt ?? 0);
  if (Number.isFinite(endedAt) && endedAt > 0) return toTaipeiDateKey(endedAt);

  const breakdown = Array.isArray(run?.breakdown) ? run.breakdown : [];
  let latestCompletedAt = 0;
  for (const item of breakdown) {
    const completedAt = Number(item?.completedAt ?? 0);
    if (Number.isFinite(completedAt) && completedAt > latestCompletedAt) {
      latestCompletedAt = completedAt;
    }
  }
  if (latestCompletedAt > 0) return toTaipeiDateKey(latestCompletedAt);

  const startedAt = Number(run?.startedAt ?? 0);
  if (Number.isFinite(startedAt) && startedAt > 0) return toTaipeiDateKey(startedAt);

  return '';
}

/**
 * 依歸日分組。只做分組，不修改輸入陣列或物件（回傳的 Map 內是原本的 run 參考）。
 * 沒有時間資訊的 run 會落在 '' 這個 key 底下——寧可留著讓呼叫端自己決定怎麼顯示，
 * 也不要讓它在分組時默默消失（戰績頁的金額合計會對不上）。
 */
export function groupRunsByDateKey(runs: Run[]): Map<string, Run[]> {
  const grouped = new Map<string, Run[]>();
  if (!Array.isArray(runs)) return grouped;
  for (const run of runs) {
    const key = runArchiveDateKey(run);
    const bucket = grouped.get(key);
    if (bucket) bucket.push(run);
    else grouped.set(key, [run]);
  }
  return grouped;
}

/** 單日統計。 */
export interface DaySummary {
  orderCount: number;
  grossIncome: number;
  serviceSeconds: number;
  serviceMinutes: number;
  avgPerOrder: number;
  avgHourly: number;
  distanceKm: number;
  netProfit: number;
  runCount: number;
}

/** 四捨五入到小數 2 位，順便收掉浮點誤差（0.1 + 0.2 這種）。 */
const round2 = (value: number): number => {
  if (!Number.isFinite(value)) return 0;
  // `+ 0` 把 -0 收成 0，避免上層用 Object.is 比較時出現 -0 這種怪值。
  return Number(value.toFixed(2)) + 0;
};

/**
 * 單日統計：只統計「歸日等於 dateKey」的 run。
 * - duration 單位是秒，所以 serviceSeconds 直接加總、serviceMinutes 進位到整數分鐘。
 * - 平均單價／時薪的分母是 0 時回 0（不是 Infinity 或 NaN），讓畫面可以安全顯示。
 * 回傳全新物件，不改任何 run。
 */
export function summarizeDay(runs: Run[], dateKey: string): DaySummary {
  const empty: DaySummary = {
    orderCount: 0,
    grossIncome: 0,
    serviceSeconds: 0,
    serviceMinutes: 0,
    avgPerOrder: 0,
    avgHourly: 0,
    distanceKm: 0,
    netProfit: 0,
    runCount: 0,
  };
  if (!Array.isArray(runs) || dateKey === '') return empty;

  let orderCount = 0;
  let grossIncome = 0;
  let serviceSeconds = 0;
  let distanceKm = 0;
  let netProfit = 0;
  let runCount = 0;

  for (const run of runs) {
    if (runArchiveDateKey(run) !== dateKey) continue;
    runCount += 1;
    orderCount += Number.isFinite(Number(run.orderCount)) ? Number(run.orderCount) : 0;
    grossIncome += Number.isFinite(Number(run.fee)) ? Number(run.fee) : 0;
    serviceSeconds += Number.isFinite(Number(run.duration)) ? Math.max(0, Number(run.duration)) : 0;
    distanceKm += Number.isFinite(Number(run.distanceKm)) ? Number(run.distanceKm) : 0;
    netProfit += Number.isFinite(Number(run.netProfit)) ? Number(run.netProfit) : 0;
  }

  if (runCount === 0) return empty;

  return {
    orderCount: round2(orderCount),
    grossIncome: round2(grossIncome),
    serviceSeconds: round2(serviceSeconds),
    serviceMinutes: Math.round(serviceSeconds / 60),
    avgPerOrder: orderCount > 0 ? round2(grossIncome / orderCount) : 0,
    avgHourly: serviceSeconds > 0 ? round2(grossIncome / (serviceSeconds / 3600)) : 0,
    distanceKm: round2(distanceKm),
    netProfit: round2(netProfit),
    runCount,
  };
}

/**
 * 戰績頁的可用日期清單：新到舊、去重、忽略 ''（沒有時間資訊的 run）。
 * 因為 key 是 'YYYY-MM-DD'，字串排序就等於時間排序（字典序 fallback 也穩定）。
 */
export function listArchiveDateKeys(runs: Run[]): string[] {
  if (!Array.isArray(runs)) return [];
  const keys = new Set<string>();
  for (const run of runs) {
    const key = runArchiveDateKey(run);
    if (key !== '') keys.add(key);
  }
  return [...keys].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
}

/**
 * 進戰績頁時預設顯示哪一天：永遠回「今天」（台北時間）。
 *
 * 為什麼今天沒資料也不自動跳去最近有資料的日子：
 * 1. 進了戰績頁卻看到別的日期，使用者會以為那是今天的數字（月結、日結最容易看錯）。
 * 2. 資料可能只是還沒寫入（非同步同步中）或今天剛開工，自動跳會被誤讀成「今天沒跑」。
 * 3. 「最近有資料的一天」在空資料時無從決定，需要額外規則，反而讓行為不可預期。
 * 想回顧過去就讓使用者自己選日期；預設一律今天，行為最好預測。
 *
 * availableKeys 刻意不參與計算（保留參數是為了讓呼叫端不必判斷今天有沒有資料）。
 */
export function pickInitialDateKey(availableKeys: string[], nowMs: number): string {
  void availableKeys;
  return toTaipeiDateKey(nowMs);
}

/** 兩個 epoch ms 是否為台北的同一天（例如 23:55 與 00:10 是不同天）。 */
export function isSameTaipeiDay(aMs: number, bMs: number): boolean {
  const aKey = toTaipeiDateKey(aMs);
  if (aKey === '') return false;
  return aKey === toTaipeiDateKey(bMs);
}

/**
 * 統一解析 Run 或 OldRun 的歸日 key（補上 run-<epoch> id 退路）。
 * HistoryView 與歸檔邏輯共用此規則，確保統計、列表與快照完全同源。
 */
export function resolveHistoryRunDateKey(run: Run | OldRun): string {
  const fromRun = runArchiveDateKey(run as Run);
  if (fromRun) return fromRun;
  const rawId = String(run?.id ?? '');
  if (rawId.startsWith('run-')) {
    const epoch = Number(rawId.slice(4));
    if (Number.isFinite(epoch) && epoch > 0) return toTaipeiDateKey(epoch);
  }
  return '';
}

/**
 * 自動將「過去已完成日期（< todayDateKey）」從 history 歸檔為 DailySnapshot。
 *
 * - 只歸檔嚴格早於 todayDateKey 的日期（今日仍在進行中，維持由 live history 即時計算）。
 * - 若 existingSnapshots 已有更早期（已被 500 筆截斷的）快照，原樣保留不覆蓋。
 * - 若某個過去日期仍在 history 中，重新聚合 upsert（編輯／修正金額後快照也會同步正確）。
 */
export function syncDailySnapshotsFromRuns(
  runs: readonly (Run | OldRun)[],
  existingSnapshots: readonly DailySnapshot[],
  todayDateKey: string,
  nowMs: number = Date.now(),
  source: string = 'daily_auto_archive'
): DailySnapshot[] {
  const byDate = new Map<string, DailySnapshot>();
  if (Array.isArray(existingSnapshots)) {
    for (const snap of existingSnapshots) {
      if (snap && typeof snap.date === 'string' && snap.date.length >= 10) {
        byDate.set(snap.date, snap);
      }
    }
  }
  const grouped = new Map<string, Array<Run | OldRun>>();
  if (Array.isArray(runs)) {
    for (const run of runs) {
      const key = resolveHistoryRunDateKey(run);
      if (!key || (todayDateKey && key >= todayDateKey)) continue;
      const bucket = grouped.get(key);
      if (bucket) bucket.push(run);
      else grouped.set(key, [run]);
    }
  }
  for (const [dateKey, dayRuns] of grouped.entries()) {
    let orderCount = 0;
    let grossIncome = 0;
    let variableCost = 0;
    let netProfit = 0;
    let distanceKm = 0;
    for (const run of dayRuns) {
      orderCount += Number.isFinite(Number(run.orderCount)) ? Number(run.orderCount) : 0;
      grossIncome += Number.isFinite(Number(run.fee)) ? Number(run.fee) : 0;
      const dist = Number.isFinite(Number(run.distanceKm)) ? Number(run.distanceKm) : 0;
      const cost = Number.isFinite(Number(run.variableCostTotal)) ? Number(run.variableCostTotal) : 0;
      distanceKm += dist;
      variableCost += cost;
      netProfit += Number.isFinite(Number(run.netProfit)) ? Number(run.netProfit) : (Number(run.fee || 0) - cost);
    }
    const prev = byDate.get(dateKey);
    const roundedOrders = round2(orderCount);
    const roundedGross = round2(grossIncome);
    const roundedCost = round2(variableCost);
    const roundedNet = round2(netProfit);
    const roundedDist = round2(distanceKm);
    if (
      prev &&
      prev.orderCount === roundedOrders &&
      prev.grossIncome === roundedGross &&
      prev.variableCost === roundedCost &&
      prev.netProfit === roundedNet &&
      prev.distanceKm === roundedDist
    ) {
      continue;
    }
    byDate.set(dateKey, {
      id: prev?.id || `snap-${dateKey}`,
      date: dateKey,
      orderCount: roundedOrders,
      grossIncome: roundedGross,
      variableCost: roundedCost,
      netProfit: roundedNet,
      distanceKm: roundedDist,
      source: prev?.source || source,
      createdAt: prev?.createdAt || nowMs,
      updatedAt: nowMs,
    });
  }
  return Array.from(byDate.values()).sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * 過濾出「尚未被當月 live runs 覆蓋到的」每日快照，避免月統計對同一天重複加總。
 */
export function filterNonOverlappingSnapshots(
  liveRuns: readonly (Run | OldRun)[],
  snapshots: readonly DailySnapshot[]
): DailySnapshot[] {
  const liveDates = new Set<string>();
  if (Array.isArray(liveRuns)) {
    for (const run of liveRuns) {
      const key = resolveHistoryRunDateKey(run);
      if (key) liveDates.add(key);
    }
  }
  if (!Array.isArray(snapshots)) return [];
  return snapshots.filter((snap) => snap && snap.date && !liveDates.has(snap.date));
}
