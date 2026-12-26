/**
 * 估時來源的回歸測試。
 *
 * 最核心的一條：使用者手動改過估時之後，任何自動流程（改金額、平台時間更新）都不能覆蓋它。
 * 這裡刻意用 deepEqual + 同參考（assert.equal 對物件是嚴格比較參考）把語義鎖死，
 * 避免有人「重算一個值一樣的新物件」就算通過。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyManualOverride,
  describeEstimateSource,
  nextEstimateOnInputChange,
  nextSourceOnTypedInput,
  resetEstimateForNewOrder,
  resolveAutoEstimate,
  shouldAutoUpdate,
  shouldRefreshFeeEstimate,
} from '../features/delivery/main/lib/estimate-source';
import type { EstimateSource } from '../features/delivery/main/lib/estimate-source';

test('resolveAutoEstimate：平台有給正數就用平台，來源是 platform', () => {
  assert.deepEqual(resolveAutoEstimate({ platformMinutes: 23, historyMinutes: 40 }), {
    minutes: 23,
    source: 'platform',
  });
});

test('resolveAutoEstimate：平台沒給（null / undefined）就用歷史推估值，來源是 history', () => {
  assert.deepEqual(resolveAutoEstimate({ platformMinutes: null, historyMinutes: 35 }), {
    minutes: 35,
    source: 'history',
  });
  assert.deepEqual(resolveAutoEstimate({ historyMinutes: 35 }), { minutes: 35, source: 'history' });
});

test('resolveAutoEstimate：平台的 0 / 負數 / NaN 都算「沒有」，退回歷史值', () => {
  for (const platform of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.deepEqual(
      resolveAutoEstimate({ platformMinutes: platform, historyMinutes: 18 }),
      { minutes: 18, source: 'history' },
      `平台值 ${String(platform)} 不該被採用`
    );
  }
});

test('resolveAutoEstimate：兩邊都沒有 → 0 分鐘，但來源仍是自動的 history（不是 manual）', () => {
  const empty = resolveAutoEstimate({});
  assert.deepEqual(empty, { minutes: 0, source: 'history' });
  assert.equal(empty.source, 'history', '尚未有值時必須維持自動模式，否則平台一給時間就更新不了');
  assert.deepEqual(resolveAutoEstimate({ platformMinutes: null, historyMinutes: null }), {
    minutes: 0,
    source: 'history',
  });
  assert.deepEqual(resolveAutoEstimate({ historyMinutes: 0 }), { minutes: 0, source: 'history' });
});

test('resolveAutoEstimate：分鐘數四捨五入到整數', () => {
  assert.equal(resolveAutoEstimate({ platformMinutes: 20.4 }).minutes, 20);
  assert.equal(resolveAutoEstimate({ platformMinutes: 20.6 }).minutes, 21);
  assert.equal(resolveAutoEstimate({ platformMinutes: 0.6 }).minutes, 1, '0.6 是正數 → 採平台值並進位成 1');
  assert.equal(resolveAutoEstimate({ historyMinutes: 12.5 }).minutes, 13);
});

test('resolveAutoEstimate：超過 600 分鐘夾在 600（視為異常輸入）', () => {
  assert.equal(resolveAutoEstimate({ platformMinutes: 9999 }).minutes, 600);
  assert.equal(resolveAutoEstimate({ historyMinutes: 601 }).minutes, 600);
  assert.equal(resolveAutoEstimate({ platformMinutes: 600 }).minutes, 600, '剛好 600 不變');
});

test('applyManualOverride：一律變成 manual，且四捨五入', () => {
  assert.deepEqual(applyManualOverride(22.6), { minutes: 23, source: 'manual' });
  assert.deepEqual(applyManualOverride(0), { minutes: 0, source: 'manual' });
});

test('applyManualOverride：非法值（負數 / NaN）視為 0，但來源仍是 manual', () => {
  assert.deepEqual(applyManualOverride(-30), { minutes: 0, source: 'manual' });
  assert.deepEqual(applyManualOverride(Number.NaN), { minutes: 0, source: 'manual' });
  // 使用者「按過」就是他的決定，不能因為值不合法就悄悄退回自動模式
  assert.equal(applyManualOverride(-1).source, 'manual');
});

test('applyManualOverride：上限同樣夾在 600', () => {
  assert.deepEqual(applyManualOverride(5000), { minutes: 600, source: 'manual' });
});

test('shouldAutoUpdate：還沒有狀態（null / undefined）→ 可以自動更新', () => {
  assert.equal(shouldAutoUpdate(null), true);
  assert.equal(shouldAutoUpdate(undefined), true);
});

test('shouldAutoUpdate：manual 不該被自動更新，platform / history 可以', () => {
  assert.equal(shouldAutoUpdate({ minutes: 20, source: 'manual' }), false);
  assert.equal(shouldAutoUpdate({ minutes: 20, source: 'platform' }), true);
  assert.equal(shouldAutoUpdate({ minutes: 20, source: 'history' }), true);
  assert.equal(shouldAutoUpdate({ minutes: 0, source: 'manual' }), false, '手動設成 0 也一樣是手動');
});

test('nextEstimateOnInputChange：manual 原封不動（連物件參考都不換），平台時間變了也不動', () => {
  const manual = applyManualOverride(25);
  const result = nextEstimateOnInputChange(manual, { platformMinutes: 12, historyMinutes: 30 });
  assert.deepEqual(result, { minutes: 25, source: 'manual' });
  assert.equal(result, manual, '必須回傳同一個物件；重算成值相同的新物件也算錯（代表真的重算過）');
});

test('nextEstimateOnInputChange：current 為 null / undefined → 等同 resolveAutoEstimate', () => {
  const input = { platformMinutes: 17, historyMinutes: 44 };
  assert.deepEqual(nextEstimateOnInputChange(null, input), resolveAutoEstimate(input));
  assert.deepEqual(nextEstimateOnInputChange(undefined, input), { minutes: 17, source: 'platform' });
});

test('nextEstimateOnInputChange：非 manual 會跟著平台時間更新（history 升級成 platform）', () => {
  const before = resolveAutoEstimate({ historyMinutes: 40 });
  assert.deepEqual(before, { minutes: 40, source: 'history' });
  const after = nextEstimateOnInputChange(before, { platformMinutes: 15, historyMinutes: 40 });
  assert.deepEqual(after, { minutes: 15, source: 'platform' });
});

test('resetEstimateForNewOrder：任何情況都回到自動模式，不會殘留上一單的手動值', () => {
  assert.deepEqual(resetEstimateForNewOrder({ platformMinutes: 21 }), {
    minutes: 21,
    source: 'platform',
  });
  assert.deepEqual(resetEstimateForNewOrder({}), { minutes: 0, source: 'history' });
  // 上一單是手動 → 新的一單必須恢復自動（否則整趟都停在舊的手動值）
  const fresh = resetEstimateForNewOrder({ platformMinutes: 30 });
  assert.deepEqual(fresh, { minutes: 30, source: 'platform' });
  assert.equal(shouldAutoUpdate(fresh), true, 'reset 之後要能再被自動更新');
});

test('describeEstimateSource：三種來源都有繁體中文說明', () => {
  assert.equal(describeEstimateSource('platform'), '平台時間');
  assert.equal(describeEstimateSource('history'), '歷史參考');
  assert.equal(describeEstimateSource('manual'), '手動設定');
  const all: EstimateSource[] = ['platform', 'history', 'manual'];
  for (const source of all) {
    assert.ok(describeEstimateSource(source).length > 0, `${source} 不可以是空字串`);
  }
});

test('純函式：呼叫過程不 console.log，且同樣輸入永遠得到同樣結果（不依賴時鐘）', () => {
  const originalLog = console.log;
  let logCount = 0;
  console.log = (...args: unknown[]) => {
    logCount += 1;
    originalLog(...args);
  };
  try {
    const input = { platformMinutes: 19, historyMinutes: 33 };
    const first = resolveAutoEstimate(input);
    const second = resolveAutoEstimate(input);
    assert.deepEqual(first, second);
    applyManualOverride(10);
    shouldAutoUpdate(first);
    nextEstimateOnInputChange(first, input);
    resetEstimateForNewOrder(input);
    describeEstimateSource('manual');
    assert.equal(logCount, 0, '這個模組不該有任何 log 輸出');
  } finally {
    console.log = originalLog;
  }
});

/*
 * 手打 vs 自動填入的分界。
 * 這條線以前漏掉了：算單面手打分鐘數沒把來源改成 manual，
 * 導致下一次改金額時歷史推估把手動值蓋回去，使用者完全不會收到通知。
 */
test('nextSourceOnTypedInput：打的值等於自動值 → 仍算歷史參考', () => {
  assert.equal(nextSourceOnTypedInput('20', '20'), 'history');
  assert.equal(nextSourceOnTypedInput('20', 20), 'history');
});

test('nextSourceOnTypedInput：打的值不同於自動值 → 手動設定', () => {
  assert.equal(nextSourceOnTypedInput('35', '20'), 'manual');
  assert.equal(nextSourceOnTypedInput('20', '35'), 'manual');
});

test('nextSourceOnTypedInput：清空 → 交還自動推估（history）', () => {
  assert.equal(nextSourceOnTypedInput('', '20'), 'history');
  assert.equal(nextSourceOnTypedInput('   ', '20'), 'history');
});

test('nextSourceOnTypedInput：沒有自動值時，任何非空輸入都算手動', () => {
  assert.equal(nextSourceOnTypedInput('12', ''), 'manual');
  assert.equal(nextSourceOnTypedInput('12', null), 'manual');
  assert.equal(nextSourceOnTypedInput('12', undefined), 'manual');
});

test('nextSourceOnTypedInput：前後空白不影響判斷', () => {
  assert.equal(nextSourceOnTypedInput(' 20 ', '20'), 'history');
  assert.equal(nextSourceOnTypedInput(' 21 ', '20'), 'manual');
});

test('nextSourceOnTypedInput 與 nextEstimateOnInputChange 合起來：手動值永不被自動覆蓋', () => {
  // 使用者手打 35（自動值是 20）→ manual
  const source = nextSourceOnTypedInput('35', '20');
  assert.equal(source, 'manual');
  const manual = { minutes: 35, source } as const;
  // 之後平台/歷史給任何值，都不能蓋掉
  const after = nextEstimateOnInputChange(manual, { platformMinutes: 18, historyMinutes: 42 });
  assert.equal(after, manual, 'manual 必須原物件回傳，連新物件都不該產生');
  assert.deepEqual(after, { minutes: 35, source: 'manual' });
});

const feeRefreshCases = [
  ['平台 23 分與上次參考值相同；金額變動仍保留平台值', '23', 'platform', '23', 27, false],
  ['平台來源即使分鐘為空也不改標歷史', '', 'platform', '', 27, false],
  ['手動 23 分恰好等於上次參考值；仍保留人工值', '23', 'manual', '23', 27, false],
  ['手動 23 分與參考值不同；保留人工值', '23', 'manual', '18', 27, false],
  ['空白分鐘依新金額帶入參考值', '', 'history', '', 11, true],
  ['空白含空格依新金額帶入參考值', '  ', 'history', '', 11, true],
  ['逐字輸入金額時，上一個參考值繼續更新', '11', 'history', '11', 27, true],
  ['舊資料沒有上次自動值；保留既有分鐘', '23', 'history', '', 27, false],
  ['清掉金額時不套用零分鐘', '11', 'history', '11', 0, false],
  ['無效推估不覆蓋既有參考值', '11', 'history', '11', NaN, false],
] as const;

for (const [name, minutes, source, lastAuto, estimated, expected] of feeRefreshCases) {
  test(`金額連動：${name}`, () => {
    assert.equal(shouldRefreshFeeEstimate(minutes, source, lastAuto, estimated), expected);
  });
}
