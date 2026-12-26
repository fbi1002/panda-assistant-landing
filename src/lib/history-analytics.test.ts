/** history-analytics 單元測試：安全零值、餐期淨時薪、疊單率、補差額與低效趟統計。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Run } from '../features/delivery/main/types';
import { computeHistoryAnalytics } from '../features/delivery/main/lib/history-analytics';

function mkRun(overrides: Partial<Run> = {}): Run {
  return {
    id: 'run-1', time: '12:00', fee: 100, duration: 600, estimatedDuration: 600, estKm: 2, distanceKm: 2,
    distanceSource: 'gps', vehicleId: 'default', variableCostPerKm: 0, variableCostTotal: 0,
    netProfit: 0, orderCount: 1, cpm: 5, breakdown: [], ...overrides,
  };
}
test('空陣列回傳安全零值', () => {
  const r = computeHistoryAnalytics([]);
  assert.equal(r.slots.length, 6);
  assert.equal(r.bestSlotKey, null);
  assert.equal(r.adjustmentStats.totalRuns, 0);
  assert.equal(r.adjustmentStats.adjustedRatioPercent, 0);
  assert.ok(r.slots.every((s) => s.runCount === 0 && s.netHourlyRate === 0 && s.multiOrderRate === 0));
});
test('午餐與晚餐淨時薪與最佳時段（startedAt 優先於 time 字串）', () => {
  const runs = [
    mkRun({ id: 'a', time: '12:00', netProfit: 100, duration: 3600 }), // 午餐 1h/100 元 → 100/hr
    mkRun({ id: 'b', time: '18:30', netProfit: 90, duration: 1800 }), // 晚餐 0.5h/90 元 → 180/hr
    mkRun({ id: 'c', time: '18:00', duration: 0, startedAt: Date.UTC(2026, 11, 17, 4, 30) }), // UTC 04:30＝台北 12:30 → 歸午餐
  ];
  const r = computeHistoryAnalytics(runs);
  const lunch = r.slots.find((s) => s.key === 'lunch')!;
  const dinner = r.slots.find((s) => s.key === 'dinner')!;
  assert.equal(lunch.runCount, 2); assert.equal(lunch.netHourlyRate, 100);
  assert.equal(dinner.runCount, 1); assert.equal(dinner.netHourlyRate, 180);
  assert.equal(r.bestSlotKey, 'dinner');
});
test('疊單率以時段趟次百分比計算', () => {
  const runs = [
    mkRun({ id: 'a', time: '12:00', orderCount: 2 }), mkRun({ id: 'b', time: '12:10', orderCount: 1 }),
    mkRun({ id: 'c', time: '12:20', orderCount: 3 }), mkRun({ id: 'd', time: '12:30', orderCount: 1 }),
  ];
  const lunch = computeHistoryAnalytics(runs).slots.find((s) => s.key === 'lunch')!;
  assert.equal(lunch.runCount, 4); assert.equal(lunch.orderCount, 7);
  assert.equal(lunch.multiOrderRate, 50);
});
test('payoutAdjustment>0 與 cpm<4.5 的補差額與低效趟統計', () => {
  const runs = [
    mkRun({ id: 'a', payoutAdjustment: 20 }),
    mkRun({ id: 'b', breakdown: [{ fee: 50, duration: 600, cpm: 3, shortfall: 5 }] }),
    mkRun({ id: 'c', cpm: 3.2 }),
    mkRun({ id: 'd', cpm: 0 }),
  ];
  const s = computeHistoryAnalytics(runs).adjustmentStats;
  assert.equal(s.totalRuns, 4); assert.equal(s.adjustedRuns, 2);
  assert.equal(s.adjustedRatioPercent, 50); assert.equal(s.totalAdjustmentAmount, 20);
  assert.equal(s.lowEfficiencyRuns, 1);
});


test('startedAt=0 不歸入時段；NaN 欄位視為 0（回歸）', () => {
  const a = computeHistoryAnalytics([{ startedAt: 0, time: '', orderCount: 1, netProfit: 10, duration: 3600, cpm: 5 } as any]);
  assert.equal(a.slots.every((s) => s.runCount === 0), true);
  const b = computeHistoryAnalytics([{ startedAt: Date.UTC(2026, 0, 1, 0, 0, 0), time: '', orderCount: NaN, netProfit: NaN, duration: NaN, cpm: NaN } as any]);
  assert.equal(b.slots.every((s) => Number.isFinite(s.orderCount) && Number.isFinite(s.netProfit) && Number.isFinite(s.serviceSeconds)), true);
});
