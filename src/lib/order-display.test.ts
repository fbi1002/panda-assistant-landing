/**
 * 逐單顯示邏輯（佇列／主畫面／HUB 共用）。
 * 驗收資料照使用者給的場景：A 53.09（18 分完成）、B 61.26（24 分完成）、C 78（夾單）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { describeOrderCard, formatDuration } from '../features/delivery/main/lib/order-display';
import { RATE_RULES_ACT_20260721 as ACT } from '../features/delivery/main/lib/rate-rules';

const T0 = 1_700_000_000_000;
const minutes = (value: number) => value * 60_000;

test('formatDuration 補零，超過一小時顯示 h:mm:ss', () => {
  assert.equal(formatDuration(0), '00:00');
  assert.equal(formatDuration(65), '01:05');
  assert.equal(formatDuration(18 * 60), '18:00');
  assert.equal(formatDuration(3700), '1:01:40');
});

test('配送中：已服務時間從這一筆自己的開始時間算，並給本單試算', () => {
  const view = describeOrderCard({
    order: { fee: 53.09, estTime: 13, status: 'active', startTime: T0, acceptedAt: T0, actualDuration: 0 },
    now: T0 + minutes(18),
    isActive: true,
    rules: ACT,
  });
  assert.equal(view.status, '配送中');
  assert.equal(view.timeLabel, '已服務 18:00');
  assert.equal(view.estimateLabel, '預估 13 分');
  assert.equal(view.feeLabel, '$53.09');
  assert.equal(view.trialLabel, '本單試算 $73.50');
});

test('待送：顯示已接單多久，沒有預估就標未提供', () => {
  const view = describeOrderCard({
    order: { fee: 61.26, estTime: 0, status: 'pending', startTime: 0, acceptedAt: T0, actualDuration: 0 },
    now: T0 + minutes(18),
    isActive: false,
    rules: ACT,
  });
  assert.equal(view.status, '待送');
  assert.equal(view.timeLabel, '已接單 18:00');
  assert.equal(view.estimateLabel, '未提供');
  assert.equal(view.trialLabel, null);
});

test('已完成：時間固定在實際用時，金額保留到分', () => {
  const view = describeOrderCard({
    order: { fee: 78, estTime: 20, status: 'completed', startTime: T0, acceptedAt: T0, actualDuration: 2 * 60 },
    now: T0 + minutes(40),
    isActive: false,
    rules: ACT,
  });
  assert.equal(view.status, '已完成');
  assert.equal(view.timeLabel, '實際 02:00');
  assert.equal(view.feeLabel, '$78.00');
  assert.equal(view.trialLabel, '本單試算 $45.00');
});

test('只輸入整批總額：逐單金額待補，或標記為分攤估計', () => {
  const missing = describeOrderCard({
    order: { fee: 0, estTime: 0, status: 'pending', startTime: 0, acceptedAt: T0, actualDuration: 0 },
    now: T0,
    isActive: false,
    rules: ACT,
  });
  assert.equal(missing.feeLabel, '待補');
  assert.equal(missing.feeIsSplit, false);

  const split = describeOrderCard({
    order: { fee: 52.5, estTime: 10, status: 'pending', startTime: 0, acceptedAt: T0, actualDuration: 0 },
    now: T0,
    isActive: false,
    rules: ACT,
    feeIsSplit: true,
  });
  assert.equal(split.feeLabel, '$52.50');
  assert.equal(split.feeIsSplit, true);
});

test('沒有 acceptedAt 的待送單：時間標待補，不會亂算出負數', () => {
  const view = describeOrderCard({
    order: { fee: 45, estTime: 11, status: 'pending', startTime: 0, acceptedAt: undefined, actualDuration: 0 },
    now: T0,
    isActive: false,
    rules: ACT,
  });
  assert.equal(view.timeLabel, '待補');
  assert.equal(view.elapsedSeconds, 0);
});

test('切站後時間延續：同一筆的 startTime 不變，累計不中斷', () => {
  const order = { fee: 61.26, estTime: 14, status: 'active' as const, startTime: T0, acceptedAt: T0, actualDuration: 0 };
  const at18 = describeOrderCard({ order, now: T0 + minutes(18), isActive: true, rules: ACT });
  const at22 = describeOrderCard({ order, now: T0 + minutes(22), isActive: true, rules: ACT });
  assert.equal(at18.timeLabel, '已服務 18:00');
  assert.equal(at22.timeLabel, '已服務 22:00');
});
