import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FALLBACK_FEE_PRESETS,
  computeFeePresets,
  extractOrderFees,
  isPlausibleOrderFee,
} from '../features/delivery/main/lib/fee-presets';
import type { OldRun, Run } from '../features/delivery/main/types';

const NOW = Date.UTC(2026, 11, 15, 4, 0, 0); // 台北 2026-12-15 12:00
const DAY = 86_400_000;

const mkRun = (daysAgo: number, fee: number, extra: Partial<Run> & { orderCount?: number } = {}): Run =>
  ({
    id: `run-${NOW - daysAgo * DAY}`,
    time: '12:00',
    fee,
    duration: 600,
    estimatedDuration: 600,
    estKm: 1,
    distanceKm: 1,
    distanceSource: 'gps',
    vehicleId: 'v',
    variableCostPerKm: 0,
    variableCostTotal: 0,
    netProfit: fee,
    orderCount: 1,
    cpm: 1,
    breakdown: [],
    ...extra,
  }) as Run;

test('完全沒有歷史 → 後備 45/60/80/100，由小到大', () => {
  const r = computeFeePresets([], NOW);
  assert.deepEqual(r.presets, [...FALLBACK_FEE_PRESETS]);
  assert.equal(r.source, 'fallback');
  assert.equal(r.windowDays, 0);
  assert.deepEqual(computeFeePresets(undefined, NOW).presets, [45, 60, 80, 100]);
});

test('少量有效樣本（不滿 15 筆）即刻進榜自學習，不足 4 顆以後備補位', () => {
  const r = computeFeePresets([mkRun(1, 52.99), mkRun(2, 52.99), mkRun(3, 71.5)], NOW);
  assert.equal(r.source, 'history');
  assert.equal(r.sampleCount, 3);
  assert.equal(r.windowDays, 30);
  assert.deepEqual(r.presets, [45, 52.99, 60, 71.5]);
});

test('小數點後兩位精準進榜且不被四捨五入合併（分制防浮點誤差）', () => {
  const runs = [
    mkRun(1, 48.92),
    mkRun(1, 48.92000000000001),
    mkRun(2, 49.01),
    mkRun(2, 49.01),
    mkRun(3, 52.99),
    mkRun(4, 61.13),
    mkRun(5, 88.88),
  ];
  const r = computeFeePresets(runs, NOW);
  assert.equal(r.source, 'history');
  assert.deepEqual(r.presets, [48.92, 49.01, 52.99, 61.13]);
});

test('近期加權：近 7 天新報價（×3）可超越 40 天前舊報價（×1）', () => {
  const runs = [
    // 40 天前出現 4 次（總分 4×1 = 4）
    mkRun(40, 70),
    mkRun(41, 70),
    mkRun(42, 70),
    mkRun(43, 70),
    // 近 7 天各出現 2 次（總分 2×3 = 6）
    mkRun(1, 48.92),
    mkRun(2, 48.92),
    mkRun(1, 52.99),
    mkRun(2, 52.99),
    mkRun(1, 57.06),
    mkRun(2, 57.06),
    mkRun(1, 61.13),
    mkRun(2, 61.13),
  ];
  const r = computeFeePresets(runs, NOW);
  assert.equal(r.source, 'history');
  assert.equal(r.windowDays, 90);
  assert.deepEqual(r.presets, [48.92, 52.99, 57.06, 61.13]);
});

test('15 筆以上取前 4 名、由小到大，60 元最常出現會進榜', () => {
  const runs = [
    ...Array.from({ length: 10 }, (_, i) => mkRun(i, 60)),
    ...Array.from({ length: 3 }, () => mkRun(1, 75)),
    mkRun(2, 95),
    mkRun(2, 95),
    mkRun(3, 120),
    mkRun(3, 150),
  ];
  const r = computeFeePresets(runs, NOW);
  assert.equal(r.source, 'history');
  assert.equal(r.windowDays, 30);
  assert.equal(r.sampleCount, 17);
  assert.deepEqual(r.presets, [60, 75, 95, 120]);
});

test('9999 這種打錯的金額被剔除，不影響結果也不進榜', () => {
  const runs = [
    ...Array.from({ length: 10 }, (_, i) => mkRun(i, 9999)),
    ...Array.from({ length: 15 }, (_, i) => mkRun(i, 80)),
  ];
  const r = computeFeePresets(runs, NOW);
  assert.equal(r.sampleCount, 15);
  assert.deepEqual(r.presets, [45, 60, 80, 100]);
  assert.ok(!r.presets.includes(9999));
});

test('30 天不到 15 筆 → 自動拉長到 90 天再算', () => {
  const runs = [
    ...Array.from({ length: 5 }, (_, i) => mkRun(i, 60)),
    ...Array.from({ length: 12 }, (_, i) => mkRun(40 + i, 70)),
    ...Array.from({ length: 3 }, () => mkRun(80, 110)),
  ];
  const r = computeFeePresets(runs, NOW);
  assert.equal(r.source, 'history');
  assert.equal(r.windowDays, 90);
  assert.deepEqual(r.presets, [45, 60, 70, 110]);
});

test('90 天以前的舊單不計入', () => {
  const runs = [
    ...Array.from({ length: 15 }, (_, i) => mkRun(i, 60)),
    ...Array.from({ length: 40 }, () => mkRun(200, 110)),
  ];
  const r = computeFeePresets(runs, NOW);
  assert.ok(!r.presets.includes(110));
});

test('有 breakdown 的疊單 → 逐單小數金額各自取樣並即時進榜', () => {
  const run = mkRun(1, 122.45, {
    orderCount: 2,
    breakdown: [
      { fee: 60.2, duration: 300, cpm: 12 },
      { fee: 62.25, duration: 300, cpm: 12.45 },
    ] as Run['breakdown'],
  });
  const fees = extractOrderFees(run);
  assert.deepEqual(fees, [60.2, 62.25]);
  const r = computeFeePresets([run], NOW);
  assert.equal(r.source, 'history');
  assert.deepEqual(r.presets, [45, 60, 60.2, 62.25]);
});

test('沒有 breakdown 的舊紀錄 → 整趟金額分給單數', () => {
  const old: OldRun = { id: 'run-1', time: '10:00', fee: 120, duration: 600, orderCount: 2, cpm: 12 };
  assert.deepEqual(extractOrderFees(old), [60]);
  const oldSingle: OldRun = { id: 'run-1', time: '10:00', fee: 120, duration: 600, orderCount: 0, cpm: 12 };
  assert.deepEqual(extractOrderFees(oldSingle), [120]);
});

test('全部都是異常值 → 走後備', () => {
  const runs = Array.from({ length: 20 }, (_, i) => mkRun(i, 20));
  const r = computeFeePresets(runs, NOW);
  assert.equal(r.source, 'fallback');
  assert.deepEqual(r.presets, [45, 60, 80, 100]);
});

test('回傳永遠 4 個、已排序、無重複', () => {
  const runs = Array.from({ length: 15 }, (_, i) => mkRun(i, 60));
  const r = computeFeePresets(runs, NOW);
  assert.equal(r.presets.length, 4);
  assert.deepEqual(r.presets, [...new Set(r.presets)].sort((a, b) => a - b));
});

test('邊界值 45 與 2000 有效，44.9 與 2001 無效', () => {
  assert.equal(isPlausibleOrderFee(45), true);
  assert.equal(isPlausibleOrderFee(2000), true);
  assert.equal(isPlausibleOrderFee(44.9), false);
  assert.equal(isPlausibleOrderFee(2001), false);
  assert.equal(isPlausibleOrderFee(Number.NaN), false);
});
