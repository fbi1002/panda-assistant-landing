/**
 * 跑單 / 匯出 / HUD 內容相關的輸入正規化與字串組裝工具。
 * 規則來源：
 * - `normalizeDigitChars` / `normalizeMoneyInputDisplay` / `toCsvCell` / 金額拆分
 *   ＝V1.2.1.11 打包檔 `page-*.js` 內實際落地實作（逐字對齊行為，含「輸入視為分」的兩位小數規則）。
 * - HUD 夾單 payload 格式（`fee|count`）與 `resolveAddOnModalDefaults` 的行為
 *   ＝`src/lib/hud-add-on-prefill.test.ts` 既有測試與交接檔 §2.4 的夾單流程。
 * - 戰績 CSV 16 欄與檔名規則＝原始 `handleExportCSV` 的實際輸出，
 *   每日快照 CSV 欄名則依已還原的 `HistoryView.tsx`（新版文案為「距離(km)」）。
 * 全部純函式、無 React；除了讀 Date.now() 產生 id 之外沒有副作用。
 */
import type {
  DailySnapshot,
  OldRun,
  Order,
  OrderType,
  Run,
  RunBreakdownItem,
} from '@/features/delivery/main/types';
import { formatWesternDateTimeForFile } from '@/features/delivery/main/lib/telemetry';
import { normalizeVehicleId } from '@/features/delivery/main/lib/settings-utils';
import {
  ACTIVE_RATE_RULES,
  calcOrderPayout,
  minimumBasicRewardForOrder,
  roundServiceMinutes,
  type RateRules,
} from '@/features/delivery/main/lib/rate-rules';

/** 夾單數量上限（原始 UI 只允許 1～3 單）。 */
export const ADD_ON_COUNT_MIN = 1;
export const ADD_ON_COUNT_MAX = 3;

/** CSV 欄位一律加引號並轉義內部引號（與原始 `toCsvCell` 相同）。 */
// 防 CSV 公式注入：以 = + @ 或 Tab/CR 開頭，或以 '-' 開頭但非單純數字者（如 -2+3），
// 前置單引號讓 Excel/Sheets 當成純文字。數值與負數（-12.5）不受影響。
const CSV_PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;
const isCsvFormulaLike = (text: string): boolean =>
  /^[=+@\t\x0d]/.test(text) || (text.startsWith('-') && !CSV_PLAIN_NUMBER.test(text));
export const toCsvCell = (value: unknown): string => {
  const raw = value === null || value === undefined ? '' : String(value);
  const text = isCsvFormulaLike(raw) ? `'${raw}` : raw;
  return `"${text.replace(/"/g, '""')}"`;
};

/** 把全形數字（０-９）轉成半形，其他字元原樣保留。 */
export const normalizeDigitChars = (text: string): string =>
  String(text ?? '').replace(/[０-９]/g, (char) =>
    String.fromCharCode(char.charCodeAt(0) - 0xfee0)
  );

/**
 * 金額輸入的顯示正規化：以「元」為單位，只留數字與一個小數點、小數最多 2 位。
 * 例：'45' → '45'、'45.5' → '45.5'、'45.50' → '45.50'、'.5' → '0.5'、'10500' → '10500'。
 * （2026-11-16 使用者決定：直接輸入元，不再把整串當「分」移位；與 HUD 編輯器一致。）
 */
export const normalizeMoneyInputDisplay = (text: string): string => {
  const cleaned = normalizeDigitChars(String(text ?? '')).replace(/[^\d.]/g, '');
  if (!cleaned) return '';
  const firstDot = cleaned.indexOf('.');
  let integerPart = firstDot === -1 ? cleaned : cleaned.slice(0, firstDot);
  const decimalPart = firstDot === -1 ? '' : cleaned.slice(firstDot + 1).replace(/\./g, '').slice(0, 2);
  integerPart = integerPart.slice(0, 6).replace(/^0+(?=\d)/, '');
  if (firstDot === -1) return integerPart;
  return `${integerPart === '' ? '0' : integerPart}.${decimalPart}`;
};

/** 把輸入限制在單數合法範圍（1～3）。 */
export const clampBatchCount = (value: number): number => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return ADD_ON_COUNT_MIN;
  return Math.min(ADD_ON_COUNT_MAX, Math.max(ADD_ON_COUNT_MIN, Math.floor(numeric)));
};

/**
 * 把總金額平均拆成 count 筆（以「分」為單位分配，前 remainder 筆多 1 分），
 * 確保各筆加總等於原金額。用於疊單／夾單後把總額分回各單。
 */
export const splitFeeAcrossOrders = (totalFee: number, count: number): number[] => {
  const slots = Math.max(1, Math.floor(Number(count) || 1));
  const totalCents = Math.max(0, Math.round(100 * (Number(totalFee) || 0)));
  const base = Math.floor(totalCents / slots);
  const remainder = totalCents % slots;
  return Array.from({ length: slots }, (_, index) => (base + (index < remainder ? 1 : 0)) / 100);
};

/** HUD 夾單草稿（payload 解析結果）。 */
export interface HudAddOnPayload {
  /** 原樣保留的金額字串（例如 '105.00'），由呼叫端決定是否再正規化。 */
  fee: string;
  count: number;
}

/**
 * 解析 HUD 傳來的夾單草稿 payload，格式為 `${fee}|${count}`。
 * 金額必須是 > 0 的有限數，否則回 null（HUD 上的空白輸入不應建立草稿）。
 */
export const parseHudAddOnPayload = (payload?: string | null): HudAddOnPayload | null => {
  if (typeof payload !== 'string') return null;
  const trimmed = payload.trim();
  if (!trimmed) return null;
  const parts = trimmed.split('|');
  if (parts.length < 2) return null;
  const feeText = parts[0].trim();
  if (!feeText) return null;
  const feeValue = Number(feeText);
  if (!Number.isFinite(feeValue) || feeValue <= 0) return null;
  const countValue = Number(parts[1]);
  if (!Number.isFinite(countValue)) return null;
  return { fee: feeText, count: clampBatchCount(countValue) };
};

/** 反向組出 HUD 夾單 payload。 */
export const buildHudAddOnPayload = (fee: string | number, count: number): string => {
  const feeText = typeof fee === 'number' ? (Number.isFinite(fee) ? fee.toFixed(2) : '0.00') : fee.trim();
  return `${feeText}|${clampBatchCount(count)}`;
};

/** 夾單 modal 的預設值。 */
export interface AddOnModalDefaults {
  feeInput: string;
  count: number;
  /** 'hud' = 來自 HUD payload；'fallback' = 用呼叫端提供的預設值。 */
  source: 'hud' | 'fallback';
}

/**
 * 決定夾單 modal 開啟時要帶入什麼。
 * 優先序：HUD payload → 呼叫端 fallback → 空白/1 單。
 */
export const resolveAddOnModalDefaults = (input?: {
  payload?: string | null;
  fallbackFeeInput?: string;
  fallbackCount?: number;
}): AddOnModalDefaults => {
  const parsed = parseHudAddOnPayload(input?.payload);
  if (parsed) {
    return { feeInput: parsed.fee, count: parsed.count, source: 'hud' };
  }
  const fallbackFee = typeof input?.fallbackFeeInput === 'string' ? input.fallbackFeeInput.trim() : '';
  const fallbackCount = clampBatchCount(input?.fallbackCount ?? ADD_ON_COUNT_MIN);
  return { feeInput: fallbackFee, count: fallbackCount, source: 'fallback' };
};

/** 建立訂單 id（優先用 crypto.randomUUID，非安全環境才退回時間戳）。 */
export const createOrderId = (): string => {
  const globalCrypto = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (globalCrypto && typeof globalCrypto.randomUUID === 'function') {
    return globalCrypto.randomUUID();
  }
  return `ord-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
};

/** 建立一筆新訂單（第一站預設為 'active'）。 */
export const createOrder = (input: {
  fee: number;
  estTime: number;
  status?: Order['status'];
  startTime?: number;
  acceptedAt?: number;
  feeSplit?: boolean;
  /** 預估時間的來源；沒給就當自動（歷史參考）。 */
  estTimeSource?: Order['estTimeSource'];
}): Order => ({
  id: createOrderId(),
  fee: Number.isFinite(input.fee) ? Math.max(0, input.fee) : 0,
  estTime: Number.isFinite(input.estTime) ? Math.max(0, input.estTime) : 0,
  estTimeSource: input.estTimeSource,
  status: input.status ?? 'pending',
  startTime: input.startTime ?? 0,
  acceptedAt: input.acceptedAt,
  actualDuration: 0,
  feeSplit: input.feeSplit === true,
});

/** 歷史紀錄的顯示時間（HH:mm）。 */
export const formatRunTimeLabel = (date: Date = new Date()): string =>
  date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** 戰績 CSV 的欄位順序（16 欄，與原始匯出相同）。 */
const taipeiReconFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Taipei',
  calendar: 'gregory',
  numberingSystem: 'latn',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/**
 * 對帳用的時間戳：`YYYY-MM-DD HH:mm:ss`（固定台北時區 Asia/Taipei）。
 * 逐單的接單 / 完成時間都用這個格式輸出，方便直接跟平台明細比對。
 */
export const formatReconTimestamp = (epochMs: number | undefined): string => {
  const ms = Number(epochMs);
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const parts = taipeiReconFormatter.formatToParts(new Date(ms));
  const map: Record<string, string> = {};
  for (const part of parts) map[part.type] = part.value;
  if (!map.year || !map.month || !map.day) return '';
  return `${map.year}-${map.month}-${map.day} ${map.hour ?? '00'}:${map.minute ?? '00'}:${map.second ?? '00'}`;
};

export const HISTORY_CSV_HEADER = [
  '趟次ID',
  '趟次時間',
  '趟次內的第幾單',
  '預估報酬',
  '花費時間(秒)',
  '單筆效益(元/分)',
  '服務分鐘',
  '法定下限',
  '實拿報酬',
  '平台補足金額',
  '接單時間',
  '完成時間',
  '趟次總單數',
  '趟次實拿合計',
  '趟次總時間(秒)',
  '趟次總效益(元/分)',
  '里程(km)',
  '距離來源',
  '出勤車輛ID',
  '變動成本(元/km)',
  '變動成本總額',
  '淨利',
].join(',');

/** 每日快照 CSV 的欄位順序（與已還原 HistoryView 的匯出一致）。 */
export const DAILY_SNAPSHOT_CSV_HEADER = [
  '日期',
  '單數',
  '收入',
  '變動成本',
  '淨利',
  '距離(km)',
  '來源',
  '建立時間',
  '更新時間',
].join(',');

export type HistoryRecord = Run | OldRun;

const toSafeNumber = (value: unknown): number => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
};
const fixed1 = (value: unknown): string => toSafeNumber(value).toFixed(1);
const fixed2 = (value: unknown): string => toSafeNumber(value).toFixed(2);
const optionalFixed2 = (value: unknown): string =>
  typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2) : '';
const optionalFixed4 = (value: unknown): string =>
  typeof value === 'number' && Number.isFinite(value) ? value.toFixed(4) : '';

/**
 * 戰績 CSV 內容：有 breakdown 的趟次展開成多列（每單一列），否則單列。
 * 回傳預期列數與實際列數，供呼叫端做「筆數校驗」（原始程式碼匯出前會比對，不符就中止）。
 */
export const buildHistoryCsv = (
  history: readonly HistoryRecord[]
): { content: string; rowCount: number; expectedRowCount: number; fileName: string } => {
  const records = Array.isArray(history) ? history : [];
  const expectedRowCount = records.reduce(
    (sum, run) => sum + (Array.isArray(run.breakdown) && run.breakdown.length > 0 ? run.breakdown.length : 1),
    0
  );

  const rows: string[] = [];
  records.forEach((run) => {
    const breakdown: RunBreakdownItem[] = Array.isArray(run.breakdown) ? run.breakdown : [];
    const tail = [
      optionalFixed2(run.distanceKm),
      String(run.distanceSource ?? ''),
      String(run.vehicleId ?? ''),
      optionalFixed4(run.variableCostPerKm),
      optionalFixed2(run.variableCostTotal),
      optionalFixed2(run.netProfit),
    ];
    if (breakdown.length > 0) {
      breakdown.forEach((item, index) => {
        rows.push(
          [
            toCsvCell(run.id),
            toCsvCell(run.time),
            index + 1,
            fixed2(item.fee),
            fixed2(item.duration),
            fixed1(item.cpm),
            fixed2(item.serviceMinutes ?? item.duration / 60),
            fixed2(item.legalMinimum ?? 0),
            fixed2(item.payout ?? item.fee),
            fixed2(item.shortfall ?? 0),
            toCsvCell(formatReconTimestamp(item.acceptedAt)),
            toCsvCell(formatReconTimestamp(item.completedAt)),
            Number(run.orderCount || 0),
            fixed2(run.fee),
            fixed2(run.duration),
            fixed1(run.cpm),
            ...tail,
          ].join(',')
        );
      });
      return;
    }
    rows.push(
      [
        toCsvCell(run.id),
        toCsvCell(run.time),
        1,
        fixed2(run.fee),
        fixed2(run.duration),
        fixed1(run.cpm),
        fixed2(Number(run.duration || 0) / 60),
        '',
        fixed2(run.fee),
        '0.00',
        toCsvCell(formatReconTimestamp((run as Run).startedAt)),
        toCsvCell(formatReconTimestamp((run as Run).endedAt)),
        Number(run.orderCount || 0),
        fixed2(run.fee),
        fixed2(run.duration),
        fixed1(run.cpm),
        ...tail,
      ].join(',')
    );
  });

  return {
    content: `\uFEFF${HISTORY_CSV_HEADER}\n${rows.join('\n')}`,
    rowCount: rows.length,
    expectedRowCount,
    fileName: buildHistoryCsvFileName(new Date()),
  };
};

/** 戰績 CSV 檔名：接單輔助程式_西元YYYY-MM-DD_HH-mm-ss_戰績匯出.csv */
export const buildHistoryCsvFileName = (date: Date): string =>
  `接單輔助程式_西元${formatWesternDateTimeForFile(date)}_戰績匯出.csv`;

/** 每日快照 CSV 內容（含 BOM）。 */
export const buildDailySnapshotCsv = (records: readonly DailySnapshot[]): string => {
  const snapshots = Array.isArray(records) ? records : [];
  const rows = snapshots.map((snapshot) =>
    [
      toCsvCell(snapshot.date),
      Number(snapshot.orderCount || 0),
      fixed2(snapshot.grossIncome),
      fixed2(snapshot.variableCost),
      fixed2(snapshot.netProfit),
      fixed2(snapshot.distanceKm),
      toCsvCell(snapshot.source || 'shift_reset_auto'),
      toCsvCell(new Date(snapshot.createdAt || Date.now()).toISOString()),
      toCsvCell(new Date(snapshot.updatedAt || Date.now()).toISOString()),
    ].join(',')
  );
  return `\uFEFF${DAILY_SNAPSHOT_CSV_HEADER}\n${rows.join('\n')}`;
};

/** 每日快照檔名：daily-snapshots-YYYYMMDD-YYYYMMDD.csv */
export const buildDailySnapshotFileName = (
  startDate: string,
  endDate: string,
  format: 'csv' | 'json'
): string => {
  const compact = (dateKey: string) => (dateKey || '').replace(/-/g, '');
  return `daily-snapshots-${compact(startDate)}-${compact(endDate)}.${format}`;
};

/** 依日期區間（含頭尾）過濾每日快照；起訖顛倒時自動交換。 */
export const filterSnapshotsByDateRange = (
  records: readonly DailySnapshot[],
  startDate: string,
  endDate: string
): DailySnapshot[] => {
  const snapshots = Array.isArray(records) ? records : [];
  if (!startDate || !endDate) return [];
  const start = startDate <= endDate ? startDate : endDate;
  const end = startDate <= endDate ? endDate : startDate;
  return snapshots.filter((snapshot) => snapshot.date >= start && snapshot.date <= end);
};

/** 每日快照區間彙總。 */
export interface DailySnapshotSummary {
  days: number;
  orderCount: number;
  grossIncome: number;
  variableCost: number;
  netProfit: number;
  distanceKm: number;
}

/** 彙總每日快照（無資料時全部為 0）。 */
export const summarizeDailySnapshots = (
  records: readonly DailySnapshot[]
): DailySnapshotSummary =>
  (Array.isArray(records) ? records : []).reduce<DailySnapshotSummary>(
    (acc, item) => ({
      days: acc.days + 1,
      orderCount: acc.orderCount + Number(item.orderCount || 0),
      grossIncome: acc.grossIncome + Number(item.grossIncome || 0),
      variableCost: acc.variableCost + Number(item.variableCost || 0),
      netProfit: acc.netProfit + Number(item.netProfit || 0),
      distanceKm: acc.distanceKm + Number(item.distanceKm || 0),
    }),
    { days: 0, orderCount: 0, grossIncome: 0, variableCost: 0, netProfit: 0, distanceKm: 0 }
  );

/** 由原始紀錄推導訂單型態（保留給匯入 / 舊資料修復使用）。 */
export const resolveHistoryOrderType = (orderCount: number): OrderType =>
  Math.max(1, Math.floor(Number(orderCount) || 1)) <= 1 ? 'single' : 'stack';

/** 正規化舊資料的車輛欄位，避免歷史列表顯示 undefined。 */
export const resolveHistoryVehicleId = (run: OldRun | Run): string => {
  const raw = typeof run.vehicleId === 'string' ? run.vehicleId : '';
  return raw || normalizeVehicleId(null);
};

/**
 * 編輯單筆戰績的三個使用者可控欄位：收入、實際工時、平台實付。
 *
 * 背景 bug：舊版「編輯紀錄」按鈕的實作是 `filter(run.id !== runId)`，
 * 按下去會直接把該筆紀錄刪掉（資料遺失，且無確認）。
 * 這裡把「編輯」寫成純函式，讓 UI 與測試共用同一套重算規則。
 *
 * 重算規則：
 * - cpm = 收入 ÷ 工時(分)
 * - netProfit = 收入 − 該筆變動成本
 * - 有填平台實付時，補差 = max(0, 平台實付 − 預估報酬)
 */
export interface RunEditPatch {
  fee?: number;
  durationSeconds?: number;
  platformPaid?: number;
}

export const applyRunEdit = (run: Run, patch: RunEditPatch): Run => {
  const toMoney = (value: unknown, fallback: number): number => {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return fallback;
    return Math.max(0, Math.round(numeric * 100) / 100);
  };
  const fee = patch.fee === undefined ? Number(run.fee || 0) : toMoney(patch.fee, Number(run.fee || 0));
  const duration = patch.durationSeconds === undefined
    ? Number(run.duration || 0)
    : Math.max(0, Math.round(Number(patch.durationSeconds) || 0));
  const estimated = Number(run.estimatedReward ?? fee);
  const platformPaid = patch.platformPaid === undefined
    ? run.platformPaid
    : toMoney(patch.platformPaid, Number(run.platformPaid ?? 0));
  const payoutAdjustment = platformPaid === undefined
    ? run.payoutAdjustment
    : Math.max(0, Math.round((Number(platformPaid) - estimated) * 100) / 100);
  const cpm = duration > 0 ? fee / (duration / 60) : 0;
  return {
    ...run,
    fee,
    duration,
    cpm,
    netProfit: Math.round((fee - Number(run.variableCostTotal || 0)) * 100) / 100,
    platformPaid,
    payoutAdjustment,
  };
};
/**
 * 建立逐單明細：夾單／疊單的**每一單各自**依公式計算服務分鐘與法定下限。
 *
 * 對帳需求：平台可能給一個總額（疊單），但紀錄裡要能逐單看到
 *   平台報價 / 服務分鐘 / 法定下限 / 差額 / 接單時間 / 完成時間。
 * 這樣日後跟平台明細比對時，可以直接指出「第幾單少了多少」。
 */
export interface BreakdownOrderInput {
  fee: number;
  /** 該單實際秒數（接單 → 完成）。 */
  actualDuration: number;
  acceptedAt?: number;
  completedAt?: number;
  /** 預估時間來源（platform / history / manual），寫進明細供日後對帳。 */
  estTimeSource?: Order['estTimeSource'];
}

export const buildRunBreakdown = (
  orders: readonly BreakdownOrderInput[],
  rules: RateRules = ACTIVE_RATE_RULES
): RunBreakdownItem[] =>
  orders.map((order) => {
    const duration = Math.max(0, Math.round(Number(order.actualDuration) || 0));
    const fee = Math.max(0, Math.round((Number(order.fee) || 0) * 100) / 100);
    const serviceMinutes = roundServiceMinutes(duration, rules);
    const legalMinimum = minimumBasicRewardForOrder(duration, rules);
    const payout = calcOrderPayout(fee, duration, rules).payout;
    return {
      fee,
      duration,
      cpm: duration > 0 ? payout / (duration / 60) : 0,
      serviceMinutes,
      legalMinimum,
      payout,
      shortfall: Math.max(0, Math.round((legalMinimum - fee) * 100) / 100),
      acceptedAt: order.acceptedAt,
      completedAt: order.completedAt,
      estimateSource: order.estTimeSource,
    };
  });
/**
 * 修正「單筆」金額並重算整趟（戰績頁的「修正金額」用）。
 *
 * 為什麼需要：實機曾因 HUD 輸入串接把 45 + 53.09 記成 4553.09，
 * 使用者只能改「整趟收入」，訂單拆分與匯出仍是錯的。這裡以單筆為單位修正，
 * 並把整趟的 estimatedReward／actualReward／payoutAdjustment／cpm／netProfit 一起重算。
 */
export const updateBreakdownOrderFee = (
  run: Run,
  orderIndex: number,
  nextFee: number,
  rules: RateRules = ACTIVE_RATE_RULES
): Run => {
  const breakdown = (run.breakdown ?? []).map((item, index) => {
    if (index !== orderIndex) return item;
    const fee = Math.max(0, Math.round((Number(nextFee) || 0) * 100) / 100);
    const duration = Math.max(0, Math.round(Number(item.duration) || 0));
    const legalMinimum = minimumBasicRewardForOrder(duration, rules);
    const payout = calcOrderPayout(fee, duration, rules).payout;
    return {
      ...item,
      fee,
      cpm: duration > 0 ? payout / (duration / 60) : 0,
      legalMinimum,
      payout,
      shortfall: Math.max(0, Math.round((legalMinimum - fee) * 100) / 100),
    };
  });
  const round2 = (value: number) => Math.round(value * 100) / 100;
  const totalFee = round2(breakdown.reduce((sum, item) => sum + (Number(item.fee) || 0), 0));
  const actualReward = round2(
    breakdown.reduce((sum, item) => sum + (Number(item.payout ?? item.fee) || 0), 0)
  );
  const duration = Math.max(0, Math.round(Number(run.duration) || 0));
  return {
    ...run,
    breakdown,
    fee: totalFee,
    cpm: duration > 0 ? totalFee / (duration / 60) : 0,
    estimatedReward: totalFee,
    actualReward,
    payoutAdjustment: Math.max(0, round2(actualReward - totalFee)),
    netProfit: round2(totalFee - (Number(run.variableCostTotal) || 0)),
  };
};
/**
 * 一次修正多筆單的金額（戰績 →「修正各單金額」面板）。
 * 回寫後會重算每單的法定下限／實拿／短少，以及整趟的合計。
 */
export const updateBreakdownOrderFees = (
  run: Run,
  feesByIndex: Record<number, number>,
  rules: RateRules = ACTIVE_RATE_RULES
): Run => {
  const breakdown = (run.breakdown ?? []).map((item, index) => {
    if (!(index in feesByIndex)) return item;
    const fee = Math.max(0, Math.round((Number(feesByIndex[index]) || 0) * 100) / 100);
    const duration = Math.max(0, Math.round(Number(item.duration) || 0));
    const legalMinimum = minimumBasicRewardForOrder(duration, rules);
    const payout = calcOrderPayout(fee, duration, rules).payout;
    return {
      ...item,
      fee,
      cpm: duration > 0 ? payout / (duration / 60) : 0,
      legalMinimum,
      payout,
      shortfall: Math.max(0, Math.round((legalMinimum - fee) * 100) / 100),
    };
  });
  const round2 = (value: number) => Math.round(value * 100) / 100;
  const totalFee = round2(breakdown.reduce((sum, item) => sum + (Number(item.fee) || 0), 0));
  const actualReward = round2(
    breakdown.reduce((sum, item) => sum + (Number(item.payout ?? item.fee) || 0), 0)
  );
  const duration = Math.max(0, Math.round(Number(run.duration) || 0));
  return {
    ...run,
    breakdown,
    fee: totalFee,
    cpm: duration > 0 ? totalFee / (duration / 60) : 0,
    estimatedReward: totalFee,
    actualReward,
    payoutAdjustment: Math.max(0, round2(actualReward - totalFee)),
    netProfit: round2(totalFee - (Number(run.variableCostTotal) || 0)),
  };
};