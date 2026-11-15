/**
 * 戰績紀錄編輯的迴歸測試。
 *
 * 背景 bug（P0 資料遺失）：舊版「編輯紀錄」按鈕的實作是
 *   history.filter(run => run.id !== runId)
 * 也就是按「編輯」會把該筆紀錄直接刪掉、且沒有確認。
 * 現在改成純函式 applyRunEdit()，這裡鎖住「編輯不得改變筆數、只改指定欄位」。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyRunEdit } from '../features/delivery/main/lib/run-utils';
import type { Run } from '../features/delivery/main/types';

const baseRun = (): Run => ({
  id: 'run-1763000000000',
  time: '20:13',
  fee: 105,
  duration: 360,
  estimatedDuration: 1200,
  estKm: 0,
  distanceKm: 0,
  distanceSource: 'unavailable',
  vehicleId: 'ioneX-mig9',
  variableCostPerKm: 0.6,
  variableCostTotal: 1.62,
  netProfit: 103.38,
  orderCount: 1,
  cpm: 17.5,
  breakdown: [{ fee: 105, duration: 360, cpm: 17.5 }],
  estimatedReward: 105,
  actualReward: 45,
  payoutAdjustment: 0,
});

test('編輯不會刪掉紀錄，只改指定欄位', () => {
  const before = baseRun();
  const after = applyRunEdit(before, { fee: 150 });
  assert.equal(after.id, before.id);
  assert.equal(after.fee, 150);
  assert.equal(after.duration, before.duration);
  assert.equal(after.orderCount, before.orderCount);
  assert.equal(after.breakdown.length, 1);
});

test('改收入與工時會重算 cpm 與淨利', () => {
  const after = applyRunEdit(baseRun(), { fee: 120, durationSeconds: 600 });
  assert.equal(after.fee, 120);
  assert.equal(after.duration, 600);
  assert.equal(after.cpm, 12); // 120 / (600/60)
  assert.equal(after.netProfit, 118.38); // 120 - 1.62
});

test('登錄平台實付時補差 = max(0, 實付 − 預估)', () => {
  const withPaid = applyRunEdit(baseRun(), { platformPaid: 135 });
  assert.equal(withPaid.platformPaid, 135);
  assert.equal(withPaid.payoutAdjustment, 30); // 135 - 105

  const lessPaid = applyRunEdit(baseRun(), { platformPaid: 90 });
  assert.equal(lessPaid.payoutAdjustment, 0); // 少給不記負補差（由 legalShortfall 呈現）
});

test('無效輸入不會把數字弄壞', () => {
  const after = applyRunEdit(baseRun(), { fee: Number.NaN, durationSeconds: -5, platformPaid: Number.NaN });
  assert.equal(after.fee, 105); // NaN → 保留原值
  assert.equal(after.duration, 0); // 負數夾到 0
  assert.equal(after.cpm, 0);
});

test('未提供的欄位保持原樣（含 payoutAdjustment）', () => {
  const after = applyRunEdit(baseRun(), {});
  assert.equal(after.fee, 105);
  assert.equal(after.duration, 360);
  assert.equal(after.payoutAdjustment, 0);
  assert.equal(after.platformPaid, undefined);
});
