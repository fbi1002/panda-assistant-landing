/**
 * 「復原」狀態還原的迴歸測試。
 * 對應實機回報：跑單中按「取消」沒反應 → 修好長按後又發現「復原列不出現 / 工時被歸零」。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildUndoRestore, undoSecondsLeft } from '../features/delivery/main/lib/undo-restore';
import type { Order, PendingUndoAction } from '../features/delivery/main/types';

const makeOrder = (id: string, fee: number, status: Order['status'] = 'active'): Order => ({
  id,
  fee,
  estTime: 20,
  status,
  startTime: 1_000,
  actualDuration: 0,
});

const makeSnapshot = (over: Partial<PendingUndoAction> = {}): PendingUndoAction => ({
  type: 'cancel',
  expiresAt: 108_000,
  createdAt: 100_000,
  order: null,
  orderIndex: null,
  ordersSnapshot: [makeOrder('a', 60), makeOrder('b', 45, 'pending')],
  currentLegIndexBefore: 1,
  appStateBefore: 'running',
  distanceKmBefore: 1.25,
  runStartTimeBefore: 99_000,
  hasGpsFixBefore: true,
  distanceResetUsedBefore: true,
  ...over,
});

test('取消後復原：訂單、站點、appState 都回到取消前', () => {
  const restore = buildUndoRestore(makeSnapshot());
  assert.ok(restore);
  assert.equal(restore.orders.length, 2);
  assert.deepEqual(restore.orders.map((order) => order.id), ['a', 'b']);
  assert.equal(restore.currentLegIndex, 1);
  assert.equal(restore.appState, 'running');
});

test('取消後復原：工時基準（runStartTime）一併還原，不會歸零', () => {
  const restore = buildUndoRestore(makeSnapshot());
  assert.equal(restore?.runStartTime, 99_000);
});

test('舊快照沒有 runStartTime：不回傳，避免把工時覆寫成 0', () => {
  const restore = buildUndoRestore(makeSnapshot({ runStartTimeBefore: undefined }));
  assert.ok(restore);
  assert.equal('runStartTime' in restore, false);
});

test('GPS 里程與「重設距離」額度一起還原', () => {
  const restore = buildUndoRestore(makeSnapshot());
  assert.equal(restore?.distanceKm, 1.25);
  assert.equal(restore?.hasGpsFix, true);
  assert.equal(restore?.distanceResetUsed, true);
});

test('快照是深拷貝：復原後改動訂單不會污染快照（可重複復原）', () => {
  const snapshot = makeSnapshot();
  const restore = buildUndoRestore(snapshot);
  restore!.orders[0].fee = 999;
  assert.equal(snapshot.ordersSnapshot[0].fee, 60);
});

test('空快照或 null：回傳 null，呼叫端只清掉復原列', () => {
  assert.equal(buildUndoRestore(null), null);
  assert.equal(buildUndoRestore(undefined), null);
  assert.equal(buildUndoRestore(makeSnapshot({ ordersSnapshot: [] })), null);
});

test('currentLegIndex 超出訂單數時夾回範圍', () => {
  assert.equal(buildUndoRestore(makeSnapshot({ currentLegIndexBefore: 9 }))?.currentLegIndex, 1);
  assert.equal(buildUndoRestore(makeSnapshot({ currentLegIndexBefore: -3 }))?.currentLegIndex, 0);
});

test('復原列倒數：8 秒顯示 8，到期顯示 0', () => {
  const snapshot = makeSnapshot();
  assert.equal(undoSecondsLeft(snapshot, 100_000), 8);
  assert.equal(undoSecondsLeft(snapshot, 107_500), 1);
  assert.equal(undoSecondsLeft(snapshot, 200_000), 0);
  assert.equal(undoSecondsLeft(null, 100_000), 0);
});


test('undoSecondsLeft NaN expiresAt/now 視為 0（回歸）', () => {
  assert.equal(undoSecondsLeft({ expiresAt: NaN } as any, 1000), 0);
  assert.equal(Number.isFinite(undoSecondsLeft({ expiresAt: 2000 } as any, NaN)), true);
});
