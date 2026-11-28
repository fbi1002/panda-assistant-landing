import test from 'node:test';
import assert from 'node:assert/strict';

import type { Run } from '../features/delivery/main/types';
import {
  TAIPEI_TIME_ZONE,
  toTaipeiDateKey,
  runArchiveDateKey,
  groupRunsByDateKey,
  summarizeDay,
  listArchiveDateKeys,
  pickInitialDateKey,
  isSameTaipeiDay,
} from '../features/delivery/main/lib/archive-date';

/*
 * 這些測試刻意全部使用固定 epoch 常數（Date.UTC），不使用 Date.now()。
 * 理由：歸日邏輯最容易「在台北機器上綠、在 UTC 的 CI 上紅」，只有把時間釘死才驗得出來。
 */

const MS_MIN = 60 * 1000;

/** 台北 2026-11-27 23:55（UTC 15:55） */
const D1127_2355 = Date.UTC(2026, 10, 27, 15, 55, 0);
/** 台北 2026-11-28 00:10（UTC 16:10） */
const D1128_0010 = Date.UTC(2026, 10, 27, 16, 10, 0);
/** 台北 2026-11-28 00:00 整（UTC 16:00）→ 跨日分界點 */
const D1128_0000 = Date.UTC(2026, 10, 27, 16, 0, 0);
/** 台北 2026-11-27 23:59:59.999 */
const D1127_END = Date.UTC(2026, 10, 27, 15, 59, 59, 999);
/** 台北 2026-11-28 01:00 */
const D1128_0100 = Date.UTC(2026, 10, 27, 17, 0, 0);

function mkRun(overrides: Partial<Run> = {}): Run {
  return {
    id: 'run-1',
    time: '12:00',
    fee: 100,
    duration: 600,
    estimatedDuration: 600,
    estKm: 2,
    distanceKm: 2,
    distanceSource: 'gps',
    vehicleId: 'default',
    variableCostPerKm: 0,
    variableCostTotal: 0,
    netProfit: 90,
    orderCount: 1,
    cpm: 5,
    breakdown: [],
    ...overrides,
  };
}

test('時區常數固定為 Asia/Taipei', () => {
  assert.equal(TAIPEI_TIME_ZONE, 'Asia/Taipei');
});

test('toTaipeiDateKey：UTC 16:10 屬於台北的隔天', () => {
  assert.equal(toTaipeiDateKey(D1128_0010), '2026-11-28');
});

test('toTaipeiDateKey：UTC 15:55 仍屬於台北的前一天', () => {
  assert.equal(toTaipeiDateKey(D1127_2355), '2026-11-27');
});

test('toTaipeiDateKey：23:59:59.999 與 00:00:00.000 分屬不同天', () => {
  assert.equal(toTaipeiDateKey(D1127_END), '2026-11-27');
  assert.equal(toTaipeiDateKey(D1128_0000), '2026-11-28');
});

test('toTaipeiDateKey：格式永遠是 YYYY-MM-DD（補零）', () => {
  const key = toTaipeiDateKey(Date.UTC(2026, 0, 5, 3, 0));
  assert.match(key, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(key, '2026-01-05');
});

test('toTaipeiDateKey：沒有時間的值一律回空字串', () => {
  assert.equal(toTaipeiDateKey(0), '');
  assert.equal(toTaipeiDateKey(-1), '');
  assert.equal(toTaipeiDateKey(Number.NaN), '');
  assert.equal(toTaipeiDateKey(Number.POSITIVE_INFINITY), '');
});

test('runArchiveDateKey：跨午夜那趟歸到「完成日」（不是接單日）', () => {
  const run = mkRun({ startedAt: D1127_2355, endedAt: D1128_0010 });
  assert.equal(runArchiveDateKey(run), '2026-11-28');
});

test('runArchiveDateKey：沒有 endedAt 時退回 breakdown 的最大 completedAt', () => {
  const run = mkRun({
    startedAt: D1127_2355,
    breakdown: [
      { fee: 50, duration: 300, cpm: 5, completedAt: D1127_2355 + 5 * MS_MIN },
      { fee: 50, duration: 300, cpm: 5, completedAt: D1128_0010 },
    ],
  });
  assert.equal(runArchiveDateKey(run), '2026-11-28');
});

test('runArchiveDateKey：連 completedAt 都沒有才退回 startedAt', () => {
  const run = mkRun({ startedAt: D1128_0010 });
  assert.equal(runArchiveDateKey(run), '2026-11-28');
});

test('runArchiveDateKey：完全沒有時間資訊時回空字串', () => {
  assert.equal(runArchiveDateKey(mkRun()), '');
});

test('runArchiveDateKey：endedAt 為 0 不算有值，會往下退回', () => {
  const run = mkRun({ endedAt: 0, startedAt: D1127_2355 });
  assert.equal(runArchiveDateKey(run), '2026-11-27');
});

test('groupRunsByDateKey：跨午夜的兩趟分屬兩天，不會重複計入', () => {
  const runs = [
    mkRun({ id: '1', endedAt: D1127_2355 }),
    mkRun({ id: '2', startedAt: D1127_2355, endedAt: D1128_0010 }),
    mkRun({ id: '3', endedAt: D1128_0100 }),
  ];
  const grouped = groupRunsByDateKey(runs);
  assert.deepEqual(
    [...grouped.keys()].sort(),
    ['2026-11-27', '2026-11-28']
  );
  assert.equal(grouped.get('2026-11-27')?.length, 1);
  assert.equal(grouped.get('2026-11-28')?.length, 2);
  // 每一筆 run 只能出現在一個桶子裡
  const total = [...grouped.values()].reduce((sum, list) => sum + list.length, 0);
  assert.equal(total, runs.length);
});

test('groupRunsByDateKey：不修改輸入陣列與物件', () => {
  const runs = [mkRun({ id: '7', endedAt: D1128_0010 })];
  const snapshot = JSON.stringify(runs);
  const grouped = groupRunsByDateKey(runs);
  assert.equal(JSON.stringify(runs), snapshot);
  // 回傳的是原本的 run 參考（不是複製品），這樣上層才能改狀態
  assert.equal(grouped.get('2026-11-28')?.[0], runs[0]);
});

test('groupRunsByDateKey：沒有時間資訊的 run 收在空字串 key，不會默默消失', () => {
  const runs = [mkRun({ id: '1', endedAt: D1128_0010 }), mkRun({ id: '2' })];
  const grouped = groupRunsByDateKey(runs);
  assert.equal(grouped.get('')?.length, 1);
  assert.equal(grouped.size, 2);
});

test('summarizeDay：單數、實收、服務時間、平均單價、平均時薪', () => {
  const runs = [
    mkRun({ fee: 100, duration: 900, netProfit: 90, orderCount: 1, endedAt: D1128_0010 }),
    mkRun({ fee: 200, duration: 900, netProfit: 180, orderCount: 2, endedAt: D1128_0100 }),
  ];
  const s = summarizeDay(runs, '2026-11-28');
  assert.equal(s.runCount, 2);
  assert.equal(s.orderCount, 3);
  assert.equal(s.grossIncome, 300);
  assert.equal(s.serviceSeconds, 1800);
  assert.equal(s.serviceMinutes, 30);
  assert.equal(s.avgPerOrder, 100);
  assert.equal(s.avgHourly, 600); // 300 元 / 0.5 小時
  assert.equal(s.distanceKm, 4);
  assert.equal(s.netProfit, 270);
});

test('summarizeDay：只統計指定日期，別日不算進去', () => {
  const runs = [
    mkRun({ fee: 100, endedAt: D1127_2355 }),
    mkRun({ fee: 999, endedAt: D1128_0010 }),
  ];
  const s = summarizeDay(runs, '2026-11-27');
  assert.equal(s.runCount, 1);
  assert.equal(s.grossIncome, 100);
});

test('summarizeDay：分母為 0 時回 0（不是 NaN 或 Infinity）', () => {
  const runs = [mkRun({ fee: 80, duration: 0, orderCount: 0, endedAt: D1128_0010 })];
  const s = summarizeDay(runs, '2026-11-28');
  assert.equal(s.orderCount, 0);
  assert.equal(s.avgPerOrder, 0);
  assert.equal(s.serviceSeconds, 0);
  assert.equal(s.avgHourly, 0);
});

test('summarizeDay：該日沒有任何資料時全部歸零', () => {
  const empty = summarizeDay([], '2026-11-28');
  assert.deepEqual(empty, {
    orderCount: 0,
    grossIncome: 0,
    serviceSeconds: 0,
    serviceMinutes: 0,
    avgPerOrder: 0,
    avgHourly: 0,
    distanceKm: 0,
    netProfit: 0,
    runCount: 0,
  });
  // 空字串日期（未歸日）不該被當成一個可統計的日期
  assert.equal(summarizeDay([mkRun({ fee: 50 })], '').grossIncome, 0);
});

test('summarizeDay：金額四捨五入到小數 2 位，浮點誤差不外露', () => {
  const runs = [
    mkRun({ fee: 0.1, endedAt: D1128_0010 }),
    mkRun({ fee: 0.2, endedAt: D1128_0100 }),
  ];
  assert.equal(summarizeDay(runs, '2026-11-28').grossIncome, 0.3);
});

test('listArchiveDateKeys：新到舊、去重、忽略空字串', () => {
  const runs = [
    mkRun({ id: '1', endedAt: D1127_2355 }),
    mkRun({ id: '2', endedAt: D1128_0010 }),
    mkRun({ id: '3', endedAt: D1128_0100 }),
    mkRun({ id: '4' }), // 無時間
  ];
  assert.deepEqual(listArchiveDateKeys(runs), ['2026-11-28', '2026-11-27']);
});

test('listArchiveDateKeys：空資料回空陣列', () => {
  assert.deepEqual(listArchiveDateKeys([]), []);
});

test('pickInitialDateKey：今天沒資料也要回今天（不自動跳去有資料的日子）', () => {
  const today = D1128_0100;
  assert.equal(pickInitialDateKey(['2026-11-20', '2026-11-21'], today), '2026-11-28');
});

test('pickInitialDateKey：完全沒有歷史資料時仍回今天', () => {
  assert.equal(pickInitialDateKey([], D1128_0010), '2026-11-28');
});

test('isSameTaipeiDay：23:55 與 00:10 不是同一天', () => {
  assert.equal(isSameTaipeiDay(D1127_2355, D1128_0010), false);
});

test('isSameTaipeiDay：同一天內為 true，無效值為 false', () => {
  assert.equal(isSameTaipeiDay(D1128_0000, D1128_0100), true);
  assert.equal(isSameTaipeiDay(0, D1128_0100), false);
});
