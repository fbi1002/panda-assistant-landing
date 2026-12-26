/**
 * 「復原」的狀態還原計算（純函式）。
 *
 * 背景（實機回報）：跑單中按「取消」後，畫面回到待機，但 8 秒復原列看不到；
 * 而且就算按下復原，工時也被歸零。原因有兩層：
 *   1. 復原列原本渲染在 RunningPanel 內，取消後 appState 變 idle → 元件卸載 → UI 根本不存在。
 *   2. resetRunState() 會把 runStartTime 歸零，但 undo 快照沒記原本的值，復原也救不回來。
 * 這裡把「要還原哪些欄位」集中成純函式，讓 UI 與狀態機共用同一份規則，並可用測試鎖住。
 */
import type { DeliveryAppState, Order, PendingUndoAction } from '@/features/delivery/main/types';

/** 復原時要寫回的狀態；undefined 的欄位代表「不要覆寫目前值」。 */
export interface UndoRestore {
  orders: Order[];
  currentLegIndex: number;
  appState: DeliveryAppState;
  /** 復原前的趟次起算時間（ms）；舊快照沒有此欄位時為 undefined。 */
  runStartTime?: number;
  distanceKm?: number;
  hasGpsFix?: boolean;
  distanceResetUsed?: boolean;
}

const isPositiveNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

/** 把索引夾回快照範圍內，避免快照與目前單數不一致時指向不存在的單。 */
function clampLegIndex(index: unknown, length: number): number {
  const safeLength = Math.max(0, Math.floor(length));
  if (safeLength === 0) return 0;
  const value = typeof index === 'number' && Number.isFinite(index) ? Math.floor(index) : 0;
  return Math.max(0, Math.min(safeLength - 1, value));
}

/**
 * 由 undo 快照算出「復原後」的狀態。
 *
 * - 沒有快照、或快照沒有訂單（資料損壞）→ 回傳 null（呼叫端只清掉復原列）。
 * - `runStartTime` 只在快照有記錄時才回傳：舊快照沒有這個欄位，
 *   若強行回傳 0 反而會把工時歸零，比不還原更糟。
 * - appState 若存到 'summary'（結算已被觸發），復原一律回到跑單中，避免停在空結算頁。
 */
export function buildUndoRestore(undo: PendingUndoAction | null | undefined): UndoRestore | null {
  if (!undo) return null;
  const snapshot = Array.isArray(undo.ordersSnapshot) ? undo.ordersSnapshot : [];
  if (snapshot.length === 0) return null;

  const restore: UndoRestore = {
    orders: snapshot.map((order) => ({ ...order })),
    currentLegIndex: clampLegIndex(undo.currentLegIndexBefore, snapshot.length),
    appState: undo.appStateBefore === 'summary' ? 'running' : undo.appStateBefore,
  };

  if (isPositiveNumber(undo.runStartTimeBefore)) restore.runStartTime = undo.runStartTimeBefore;
  if (typeof undo.distanceKmBefore === 'number' && Number.isFinite(undo.distanceKmBefore)) {
    restore.distanceKm = Math.max(0, undo.distanceKmBefore);
  }
  if (typeof undo.hasGpsFixBefore === 'boolean') restore.hasGpsFix = undo.hasGpsFixBefore;
  if (typeof undo.distanceResetUsedBefore === 'boolean') {
    restore.distanceResetUsed = undo.distanceResetUsedBefore;
  }

  return restore;
}

/** 復原列倒數秒數（無條件進位，最小 0）。 */
export function undoSecondsLeft(undo: PendingUndoAction | null | undefined, now: number): number {
  if (!undo) return 0;
  const expiresAt = Number.isFinite(undo.expiresAt) ? undo.expiresAt : 0;
  const safeNow = Number.isFinite(now) ? now : 0;
  return Math.max(0, Math.ceil((expiresAt - safeNow) / 1000));
}
