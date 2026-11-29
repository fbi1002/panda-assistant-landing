import type { Order } from '../types';
import { normalizeEstimateSource } from './estimate-source';

/**
 * 站點（leg）推進的純邏輯。
 *
 * 為什麼要抽出來：這些規則原本散在 page.tsx 的 useCallback 裡，node:test 碰不到，
 * 所以「夾單時先在佇列把第二單標成已送達」這條路徑壞了很久沒人發現
 * （第二單會被復活、整趟結束不了、HUD 結算到錯的單）。
 * 抽成純函式後就能用測試把行為釘住。
 */

/**
 * 找「目前站點以外，還沒完成」的下一單：先往後找，找不到再循環從頭找（支援先送第 2、3 單）。
 * 全部都已完成時回 -1（代表這一趟可以收工）。
 */
export function findUnfinishedLegIndex(orders: Order[], currentIndex: number): number {
  const after = orders.findIndex(
    (order, index) => index > currentIndex && order.status !== 'completed'
  );
  if (after !== -1) return after;
  return orders.findIndex(
    (order, index) => index < currentIndex && order.status !== 'completed'
  );
}

/**
 * 是不是「最後一單」（整趟只剩 1 筆未完成，無論它在第幾個位置）。
 *
 * 注意：不能只檢查後面有沒有未完成單，否則切到第 2 單時會誤以為第 1 單已送完而提早收工。
 */
export function isLastUnfinishedLeg(orders: Order[], currentIndex: number): boolean {
  if (orders.length === 0) return false;
  const unfinished = orders.filter((order) => order.status !== 'completed').length;
  if (unfinished === 0) return true;
  if (unfinished > 1) return false;
  return findUnfinishedLegIndex(orders, currentIndex) === -1;
}

/** 除了目前站點以外，整趟還有幾單「尚未完成」（含排在前面尚未送的單）。 */
export function countPendingAfter(orders: Order[], currentIndex: number): number {
  return orders.filter(
    (order, index) => index !== currentIndex && order.status !== 'completed'
  ).length;
}

/** 把焦點切換到指定的未完成單：僅目標單為 active，其餘未完成為 pending，已完成不動。 */
export function selectOrderLeg(orders: Order[], targetIndex: number): { orders: Order[]; legIndex: number } {
  if (orders.length === 0) return { orders, legIndex: 0 };
  const clamped = Math.min(Math.max(0, targetIndex), orders.length - 1);
  if (orders[clamped].status === 'completed') {
    return { orders, legIndex: normalizeLegIndex(orders, clamped) };
  }
  const nextOrders = orders.map((order, index) => {
    if (order.status === 'completed') return order;
    return { ...order, status: index === clamped ? ('active' as const) : ('pending' as const) };
  });
  return { orders: nextOrders, legIndex: clamped };
}

/** 把站點索引夾進範圍，並跳過已完成的單（引擎的 currentLeg 可能指到已完成的位置）。 */
export function normalizeLegIndex(orders: Order[], index: number): number {
  if (orders.length === 0) return 0;
  const clamped = Math.min(Math.max(0, index), orders.length - 1);
  if (orders[clamped].status !== 'completed') return clamped;
  const next = orders.findIndex((order) => order.status !== 'completed');
  return next >= 0 ? next : clamped;
}

/** 把某一單標成已完成（時間是「這一單自己的接單時間」起算，疊單才會重疊計算）。 */
export function markOrderCompleted(
  orders: Order[],
  index: number,
  completedAt: number,
  runStartTime = 0
): Order[] {
  return orders.map((order, i) => {
    if (i !== index) return order;
    if (order.status === 'completed') return order;
    const startedAt = order.acceptedAt || order.startTime || runStartTime;
    return {
      ...order,
      status: 'completed' as const,
      actualDuration: Math.max(0, (completedAt - startedAt) / 1000),
    };
  });
}

export interface LegAdvance {
  orders: Order[];
  /** 下一個站點；-1 代表後面沒有未完成的單（這一趟可以收工了）。 */
  nextLeg: number;
}

/**
 * 完成目前站點並推進到「下一個未完成」的單。
 *
 * 兩個關鍵不變量（都是舊版的 bug）：
 * 1. 不可以把後面已完成的單改回 active（那會讓使用者的「已送達」消失）。
 * 2. 後面若沒有未完成的單，就要回報 nextLeg = -1，讓呼叫端去收工，而不是硬推一格。
 */
export function advanceLeg(
  orders: Order[],
  currentIndex: number,
  completedAt: number,
  runStartTime = 0
): LegAdvance {
  const stamped = markOrderCompleted(orders, currentIndex, completedAt, runStartTime);
  const nextLeg = findUnfinishedLegIndex(stamped, currentIndex);
  if (nextLeg === -1) return { orders: stamped, nextLeg: -1 };
  const nextOrders = stamped.map((order, index) =>
    index === nextLeg ? { ...order, status: 'active' as const } : order
  );
  return { orders: nextOrders, nextLeg };
}

export interface EngineOrderPayload {
  id: string;
  fee: number;
  estMinutes: number;
  acceptedAt: number;
  status: Order['status'];
  actualSeconds: number;
  estTimeSource: 'platform' | 'history' | 'manual';
}

export interface EngineSyncPayload {
  // 原生橋接吃的是 Record<string, unknown>，這裡保留索引簽章才不用在呼叫端轉型。
  [key: string]: unknown;
  appState: 'running' | 'idle';
  currentLeg: number;
  runStartedAt: number;
  orders: EngineOrderPayload[];
}

/**
 * 組出 sync_state 的 payload（整份狀態覆蓋引擎）。
 * 用整份覆蓋而不是一條一條送命令，是因為前端有多種操作沒有對應的原生 action
 * （先標已送達、復原、刪單、重排、改金額），少送一個就會造成 HUD 與主頁不同步。
 */
export function buildSyncStatePayload(
  orders: Order[],
  currentLeg: number,
  appState: 'running' | 'idle',
  runStartedAt: number
): EngineSyncPayload {
  return {
    appState,
    currentLeg: Math.max(0, currentLeg),
    runStartedAt: runStartedAt > 0 ? runStartedAt : 0,
    orders: orders.map((order) => ({
      id: order.id,
      fee: order.fee,
      estMinutes: Math.max(0, order.estTime),
      acceptedAt: order.acceptedAt || order.startTime || 0,
      status: order.status,
      actualSeconds: Math.max(0, Math.round(order.actualDuration || 0)),
      estTimeSource: normalizeEstimateSource(order.estTimeSource),
    })),
  };
}
