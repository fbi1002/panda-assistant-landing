import test from 'node:test';
import assert from 'node:assert/strict';

import {
  filterNonOverlappingSnapshots,
  resolveHistoryRunDateKey,
  syncDailySnapshotsFromRuns,
} from '@/features/delivery/main/lib/archive-date';
import {
  buildBackupFileName,
  buildBackupJson,
  mergeDailySnapshots,
  mergeHistoryRuns,
  parseBackupJson,
} from '@/features/delivery/main/lib/backup-utils';
import { buildSyncStatePayload } from '@/features/delivery/main/lib/leg-progress';
import { ACTIVE_RATE_RULES, minimumBasicRewardForOrder } from '@/features/delivery/main/lib/rate-rules';
import { buildHistoryCsv, formatReconTimestamp, HISTORY_CSV_HEADER } from '@/features/delivery/main/lib/run-utils';
import type { DailySnapshot, OldRun, Order, Run } from '@/features/delivery/main/types';

test('syncDailySnapshotsFromRuns：只歸檔早於今日的日期，且保留已截斷的舊快照', () => {
  const day1End = Date.UTC(2026, 10, 26, 10, 0, 0); // Taipei 2026-11-26 18:00
  const todayEnd = Date.UTC(2026, 10, 29, 2, 0, 0); // Taipei 2026-11-29 10:00
  const runs: Run[] = [
    {
      id: 'run-day1',
      time: '17:40',
      fee: 110,
      duration: 1200,
      estimatedDuration: 1200,
      estKm: 0,
      distanceKm: 2,
      distanceSource: 'gps',
      vehicleId: 'ionex-mig9',
      variableCostPerKm: 0.6,
      variableCostTotal: 1.2,
      netProfit: 108.8,
      orderCount: 2,
      cpm: 5.5,
      breakdown: [],
      startedAt: day1End - 1200_000,
      endedAt: day1End,
    },
    {
      id: 'run-today',
      time: '09:45',
      fee: 65,
      duration: 900,
      estimatedDuration: 900,
      estKm: 0,
      distanceKm: 0,
      distanceSource: 'unavailable',
      vehicleId: 'ionex-mig9',
      variableCostPerKm: 0.6,
      variableCostTotal: 0,
      netProfit: 65,
      orderCount: 1,
      cpm: 4.33,
      breakdown: [],
      startedAt: todayEnd - 900_000,
      endedAt: todayEnd,
    },
  ];
  const oldSnapshot: DailySnapshot = {
    id: 'snap-2026-10-01',
    date: '2026-10-01',
    orderCount: 15,
    grossIncome: 950,
    variableCost: 10,
    netProfit: 940,
    distanceKm: 16,
    source: 'daily_auto_archive',
    createdAt: 1000,
    updatedAt: 1000,
  };

  const result = syncDailySnapshotsFromRuns(runs, [oldSnapshot], '2026-11-29', todayEnd);
  assert.equal(result.length, 2);
  assert.equal(result[0].date, '2026-11-26');
  assert.equal(result[0].orderCount, 2);
  assert.equal(result[0].grossIncome, 110);
  assert.equal(result[1].date, '2026-10-01');
  assert.equal(result[1].grossIncome, 950);
});

test('filterNonOverlappingSnapshots：月統計不會對 live history 與 dailySnapshots 同日雙重計算', () => {
  const day1End = Date.UTC(2026, 10, 26, 10, 0, 0); // Taipei 2026-11-26
  const liveRuns: Run[] = [
    {
      id: 'run-day1',
      time: '17:40',
      fee: 110,
      duration: 1200,
      estimatedDuration: 1200,
      estKm: 0,
      distanceKm: 0,
      distanceSource: 'unavailable',
      vehicleId: 'ionex-mig9',
      variableCostPerKm: 0.6,
      variableCostTotal: 0,
      netProfit: 110,
      orderCount: 2,
      cpm: 5.5,
      breakdown: [],
      endedAt: day1End,
    },
  ];
  const snapshots: DailySnapshot[] = [
    {
      id: 'snap-2026-11-26',
      date: '2026-11-26',
      orderCount: 2,
      grossIncome: 110,
      variableCost: 0,
      netProfit: 110,
      distanceKm: 0,
      source: 'daily_auto_archive',
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'snap-2026-11-01',
      date: '2026-11-01',
      orderCount: 10,
      grossIncome: 600,
      variableCost: 0,
      netProfit: 600,
      distanceKm: 0,
      source: 'daily_auto_archive',
      createdAt: 1,
      updatedAt: 1,
    },
  ];

  const nonOverlapping = filterNonOverlappingSnapshots(liveRuns, snapshots);
  assert.equal(nonOverlapping.length, 1);
  assert.equal(nonOverlapping[0].date, '2026-11-01');
  assert.equal(resolveHistoryRunDateKey(liveRuns[0]), '2026-11-26');
});

test('buildHistoryCsv：無 breakdown 的舊版 OldRun 仍對齊 22 欄標頭，不左移錯位', () => {
  const oldRun: OldRun = {
    id: 'run-legacy-1',
    time: '12:30',
    fee: 88,
    duration: 900,
    orderCount: 1,
    cpm: 5.87,
    distanceKm: 3.2,
    distanceSource: 'gps',
    vehicleId: 'vehicle1',
    variableCostPerKm: 2.35,
    variableCostTotal: 7.52,
    netProfit: 80.48,
  };
  const csv = buildHistoryCsv([oldRun]);
  const lines = csv.content.replace(/^\uFEFF/, '').split('\n');
  assert.equal(lines.length, 2);
  const headerCols = HISTORY_CSV_HEADER.split(',').length;
  const rowCols = lines[1].split(',').length;
  assert.equal(headerCols, 22);
  assert.equal(rowCols, 22);
});

test('formatReconTimestamp：固定以 Asia/Taipei 輸出 YYYY-MM-DD HH:mm:ss', () => {
  // 2026-11-28T16:05:09Z = 2026-11-29 00:05:09 Asia/Taipei
  const epoch = Date.UTC(2026, 10, 28, 16, 5, 9);
  assert.equal(formatReconTimestamp(epoch), '2026-11-29 00:05:09');
  assert.equal(formatReconTimestamp(0), '');
  assert.equal(formatReconTimestamp(undefined), '');
});

test('buildSyncStatePayload：保留每單 estTimeSource 並將非法值收斂為 history', () => {
  const orders: Order[] = [
    { id: 'o1', fee: 60, estTime: 18, estTimeSource: 'manual', status: 'active', startTime: 1000, acceptedAt: 1000, actualDuration: 0 },
    { id: 'o2', fee: 45, estTime: 11, status: 'pending', startTime: 1000, acceptedAt: 1000, actualDuration: 0 },
  ];
  const payload = buildSyncStatePayload(orders, 0, 'running', 1000);
  assert.equal(payload.orders[0].estTimeSource, 'manual');
  assert.equal(payload.orders[1].estTimeSource, 'history');
});

test('backup-utils：JSON 備份匯出、解析驗證與去重合併', () => {
  const json = buildBackupJson('V1.2.1.15', {
    history: [
      { id: 'run-1', time: '10:00', fee: 55, duration: 600, orderCount: 1, cpm: 5.5 },
    ],
    dailySnapshots: [
      { id: 'snap-2026-11-28', date: '2026-11-28', orderCount: 5, grossIncome: 300, variableCost: 0, netProfit: 300, distanceKm: 0, source: 'daily_auto_archive', createdAt: 10, updatedAt: 20 },
    ],
    monthlyMaintenanceCosts: { '2026-11': 500 },
  });
  const parsed = parseBackupJson(json);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.history.length, 1);
    assert.equal(parsed.dailySnapshots.length, 1);
    assert.equal(parsed.monthlyMaintenanceCosts['2026-11'], 500);
  }
  assert.equal(parseBackupJson('').ok, false);
  assert.equal(parseBackupJson('{bad').ok, false);
  assert.equal(parseBackupJson('{}').ok, false);
  assert.equal(buildBackupFileName('2026-11-29'), '接單輔助程式_完整備份_2026-11-29.json');

  const merged = mergeHistoryRuns(
    [{ id: 'run-1', time: '10:00', fee: 55, duration: 600, orderCount: 1, cpm: 5.5 }],
    [
      { id: 'run-1', time: '10:00', fee: 99, duration: 600, orderCount: 1, cpm: 9.9 },
      { id: 'run-2', time: '11:00', fee: 70, duration: 900, orderCount: 1, cpm: 4.67 },
    ]
  );
  assert.equal(merged.length, 2);
  assert.equal(merged.find((r) => r.id === 'run-1')?.fee, 55);

  const mergedSnaps = mergeDailySnapshots(
    [{ id: 's1', date: '2026-11-28', orderCount: 5, grossIncome: 300, variableCost: 0, netProfit: 300, distanceKm: 0, source: 'a', createdAt: 1, updatedAt: 10 }],
    [{ id: 's1', date: '2026-11-28', orderCount: 6, grossIncome: 360, variableCost: 0, netProfit: 360, distanceKm: 0, source: 'a', createdAt: 1, updatedAt: 20 }]
  );
  assert.equal(mergedSnaps.length, 1);
  assert.equal(mergedSnaps[0].grossIncome, 360);
});

test('專法計價公式跨語言一致性：1～180 分鐘與 Java DeliveryEngine.legalMinimum 完全一致', () => {
  for (let m = 1; m <= 180; m++) {
    const jsVal = minimumBasicRewardForOrder(m * 60, ACTIVE_RATE_RULES);
    const javaCents = Math.floor(4.0833 * 100 * m);
    const javaVal = Math.max(45, Math.ceil(javaCents / 10) / 10);
    assert.equal(jsVal, javaVal, `minute=${m} js=${jsVal} java=${javaVal}`);
  }
});
