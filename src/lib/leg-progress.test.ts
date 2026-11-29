/**
 * 站點推進的回歸測試。
 *
 * 這些案例全部來自實機回報（2026-11-26）：
 *   1. 夾單時「算單面」看不到第二單，只能跳去佇列頁按已送達。
 *   2. 佇列頁按了已送達，但 HUD／算單面沒同步。
 *   3. 完成最後一單後數字沒有重置、整趟結束不了。
 *
 * 共同根因都是「用陣列索引當站點」，而不是「找出下一個還沒完成的單」。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceLeg,
  buildSyncStatePayload,
  countPendingAfter,
  findUnfinishedLegIndex,
  isLastUnfinishedLeg,
  markOrderCompleted,
  normalizeLegIndex,
  selectOrderLeg,
} from '../features/delivery/main/lib/leg-progress';
import type { Order } from '../features/delivery/main/types';

function order(id: string, status: Order['status'], acceptedAt = 1000, fee = 60): Order {
  return {
    id,
    fee,
    estTime: 20,
    status,
    acceptedAt,
    startTime: acceptedAt,
    actualDuration: 0,
  };
}

test('夾單：先完成後面的第二單，不會被「下一站」復活', () => {
  // 時間戳是毫秒（實際執行時是 Date.now()），落差 600_000ms = 600 秒
  const orders = [order('A', 'active', 1_000_000), order('B', 'completed', 1_600_000)];
  // 第一單完成後，後面沒有未完成的單 → 直接收工
  const result = advanceLeg(orders, 0, 1_600_000, 1_000_000);
  assert.equal(result.nextLeg, -1, '後面那單已送達，應判定為最後一單');
  assert.equal(result.orders[0].status, 'completed');
  assert.equal(result.orders[1].status, 'completed', '已完成的第二單不可以被改回 active');
  assert.equal(result.orders[0].actualDuration, 600);
});

test('三單夾單：完成第 1 單後要跳到「第 3 單」，不是已完成的中間那單', () => {
  const orders = [
    order('A', 'active', 1000),
    order('B', 'completed', 1100),
    order('C', 'pending', 1200),
  ];
  const result = advanceLeg(orders, 0, 2000, 1000);
  assert.equal(result.nextLeg, 2);
  assert.equal(result.orders[1].status, 'completed', '中間那單保持已完成');
  assert.equal(result.orders[2].status, 'active', '下一個未完成的單要升成 active');
});

test('已經是最後一單（後面沒有未完成）→ isLastUnfinishedLeg 為 true', () => {
  assert.equal(isLastUnfinishedLeg([order('A', 'active'), order('B', 'pending')], 0), false);
  assert.equal(isLastUnfinishedLeg([order('A', 'active'), order('B', 'completed')], 0), true);
  assert.equal(isLastUnfinishedLeg([], 0), false, '沒有單就不算最後一單');
});

test('findUnfinishedLegIndex 先往後找、找不到再循環往前找未完成的單', () => {
  const orders = [
    order('A', 'completed'),
    order('B', 'active'),
    order('C', 'pending'),
  ];
  assert.equal(findUnfinishedLegIndex(orders, 1), 2);
  assert.equal(findUnfinishedLegIndex(orders, 2), 1, '第 3 單後面沒單，但第 2 單仍未完成，應循環回到第 2 單');
  // 夾單先切到第 3 單時，第 1 單仍待送 → 不可誤判為最後一單
  const threePending = [order('A', 'pending'), order('B', 'completed'), order('C', 'active')];
  assert.equal(findUnfinishedLegIndex(threePending, 2), 0);
  assert.equal(isLastUnfinishedLeg(threePending, 2), false);
  const adv = advanceLeg(threePending, 2, 5000, 1000);
  assert.equal(adv.nextLeg, 0, '完成第 3 單後應循環回到未完成的第 1 單，不可提早收工');
  assert.equal(adv.orders[0].status, 'active');
  assert.equal(adv.orders[2].status, 'completed');
});

test('selectOrderLeg 可指定切換到第 2 或第 3 單，並維持已完成單不變', () => {
  const orders = [order('A', 'active'), order('B', 'pending'), order('C', 'completed')];
  const sel = selectOrderLeg(orders, 1);
  assert.equal(sel.legIndex, 1);
  assert.equal(sel.orders[0].status, 'pending');
  assert.equal(sel.orders[1].status, 'active');
  assert.equal(sel.orders[2].status, 'completed');
});

test('待送數量用「整趟除目前站點外未完成」計算（含前面未送單）', () => {
  const orders = [
    order('A', 'active'),
    order('B', 'completed'),
    order('C', 'pending'),
  ];
  // 舊公式 orders.length - currentLegIndex - 1 會回 2，實際只剩 1 單要送
  assert.equal(countPendingAfter(orders, 0), 1);
  assert.equal(countPendingAfter(orders, 2), 1, '站在第 3 單時，第 1 單也還沒送完');
});

test('normalizeLegIndex 會跳過已完成的單，並夾在合法範圍', () => {
  const orders = [order('A', 'completed'), order('B', 'pending'), order('C', 'pending')];
  assert.equal(normalizeLegIndex(orders, 0), 1, '指到已完成的單要往後找第一筆未完成');
  assert.equal(normalizeLegIndex(orders, 9), 2, '超出範圍要夾回最後一筆');
  assert.equal(normalizeLegIndex(orders, -3), 1);
  assert.equal(normalizeLegIndex([], 5), 0, '沒有單時回 0');
});

test('markOrderCompleted 用「這一單自己的接單時間」起算（疊單重疊計算）', () => {
  const orders = [order('A', 'active', 1_000_000), order('B', 'pending', 1_600_000)];
  const next = markOrderCompleted(orders, 1, 2_600_000, 1_000_000);
  assert.equal(next[1].actualDuration, 1000, '第二單從 1_600_000 起算，不是從 1_000_000');
  assert.equal(next[0].status, 'active', '沒被指定的單不受影響');
});

test('markOrderCompleted 對已完成的單是幂等的（不會把時間歸零）', () => {
  const done: Order = { ...order('A', 'completed'), actualDuration: 555 };
  const next = markOrderCompleted([done], 0, 99999, 0);
  assert.equal(next[0].actualDuration, 555);
});

test('sync_state payload 保留前端 order id（避免原生另發 UUID 造成重複單）', () => {
  const payload = buildSyncStatePayload(
    [order('ord-a', 'active', 1700, 75), order('ord-b', 'pending', 1800, 60)],
    0,
    'running',
    1234
  );
  assert.equal(payload.appState, 'running');
  assert.equal(payload.currentLeg, 0);
  assert.equal(payload.runStartedAt, 1234);
  assert.deepEqual(
    payload.orders.map((item) => item.id),
    ['ord-a', 'ord-b']
  );
  assert.equal(payload.orders[0].estMinutes, 20);
  assert.equal(payload.orders[0].acceptedAt, 1700);
});

test('sync_state payload：刪光單要送 idle + 空陣列，讓引擎一起歸零', () => {
  const payload = buildSyncStatePayload([], 0, 'idle', 0);
  assert.equal(payload.appState, 'idle');
  assert.deepEqual(payload.orders, []);
  assert.equal(payload.runStartedAt, 0);
});

test('sync_state payload：currentLeg 不會是負數（避免原生陣列越界）', () => {
  const payload = buildSyncStatePayload([order('A', 'active')], -5, 'running', 1);
  assert.equal(payload.currentLeg, 0);
});
