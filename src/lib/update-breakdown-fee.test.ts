import assert from 'node:assert/strict';
import { test } from 'node:test';
import { updateBreakdownOrderFee } from '@/features/delivery/main/lib/run-utils';
import type { Run } from '@/features/delivery/main/types';

const buildRun = (overrides: Partial<Run> = {}): Run => ({
  id: 'run-test',
  time: '下午07:59',
  fee: 4608.43,
  duration: 1499,
  estimatedDuration: 1200,
  estKm: 0,
  distanceKm: 0,
  distanceSource: 'unavailable' as any,
  vehicleId: 'vehicle1',
  cpm: 0,
  orderCount: 2,
  variableCostPerKm: 0.6,
  variableCostTotal: 0,
  netProfit: 0,
  breakdown: [
    {
      fee: 65.34,
      duration: 1112,
      cpm: 0,
      serviceMinutes: 19,
      legalMinimum: 77.6,
      payout: 77.6,
      shortfall: 12.26,
    },
    {
      // 模擬 HUD 輸入串接造成的異常值（45 + 53.09）
      fee: 4553.09,
      duration: 899,
      cpm: 0,
      serviceMinutes: 15,
      legalMinimum: 61.3,
      payout: 4553.09,
      shortfall: 0,
    },
  ],
  ...overrides,
});

test('updateBreakdownOrderFee 修單筆後，整趟收入與實拿一起重算', () => {
  const run = buildRun();
  const fixed = updateBreakdownOrderFee(run, 1, 53.09);

  // 該單
  assert.equal(fixed.breakdown?.[1].fee, 53.09);
  // 15 分 → 下限 61.30；53.09 < 61.30 → 實拿 61.30、補足 8.21
  assert.equal(fixed.breakdown?.[1].legalMinimum, 61.3);
  assert.equal(fixed.breakdown?.[1].payout, 61.3);
  assert.equal(fixed.breakdown?.[1].shortfall, 8.21);

  // 整趟：預估 65.34+53.09=118.43；實拿 77.60+61.30=138.90
  assert.equal(fixed.fee, 118.43);
  assert.equal(fixed.estimatedReward, 118.43);
  assert.equal(fixed.actualReward, 138.9);
  assert.equal(fixed.payoutAdjustment, 20.47);
  // 淨利 = 總收入 − 變動成本（此筆成本 0）
  assert.equal(fixed.netProfit, 118.43);
});

test('updateBreakdownOrderFee 不改動其他單', () => {
  const run = buildRun();
  const fixed = updateBreakdownOrderFee(run, 1, 40);
  assert.equal(fixed.breakdown?.[0].fee, 65.34);
  assert.equal(fixed.breakdown?.[0].payout, 77.6);
});

test('updateBreakdownOrderFee 對負值或非數字一律歸零', () => {
  const run = buildRun();
  const fixed = updateBreakdownOrderFee(run, 0, Number.NaN);
  assert.equal(fixed.breakdown?.[0].fee, 0);
  assert.equal(fixed.breakdown?.[0].shortfall, 77.6);
});
