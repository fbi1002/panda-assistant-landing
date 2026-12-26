/**
 * 逐單顯示／計算（佇列、主畫面、HUB 共用）。
 * 使用者要求：預估金額與實際算式要分開，而且每一筆各自套完整算法。
 * 數字皆可對照 foodpanda 報酬明細（A 53.09／18 分、B 61.26／24 分、C 78／2 分）。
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

test('配送中：預估（報價）與實際算式分開算，結算取大者', () => {
  const view = describeOrderCard({
    order: { fee: 53.09, estTime: 13, status: 'active', startTime: T0, acceptedAt: T0, actualDuration: 0 },
    now: T0 + minutes(18),
    isActive: true,
    rules: ACT,
  });
  assert.equal(view.status, '配送中');
  assert.equal(view.timeLabel, '已服務 18:00');
  assert.equal(view.estimatedSource, 'quote');
  assert.equal(view.estimatedAmount, 53.09);
  assert.equal(view.estimatedLabel, '$53.09（報價）');
  assert.equal(view.actualMinutes, 18);
  assert.equal(view.actualAmount, 73.5);
  assert.equal(view.actualFormula, '4.0833 × 18 分 = 73.50 → $73.50');
  assert.equal(view.payoutAmount, 73.5);
  assert.equal(view.payoutLabel, '$73.50');
});

test('已完成且跑得比預估短：實際算式較低，結算仍是預估金額（不扣）', () => {
  const view = describeOrderCard({
    order: { fee: 61.26, estTime: 15, status: 'completed', startTime: T0, acceptedAt: T0, actualDuration: 14 * 60 },
    now: T0 + minutes(40),
    isActive: false,
    rules: ACT,
  });
  assert.equal(view.timeLabel, '實際 14:00');
  assert.equal(view.actualMinutes, 14);
  assert.equal(view.actualAmount, 57.2);
  assert.equal(view.payoutAmount, 61.26);
  assert.equal(view.payoutLabel, '$61.26');
});

test('服務時間不到地板：算式要寫出「45 元地板」', () => {
  const view = describeOrderCard({
    order: { fee: 78, estTime: 20, status: 'completed', startTime: T0, acceptedAt: T0, actualDuration: 2 * 60 },
    now: T0 + minutes(40),
    isActive: false,
    rules: ACT,
  });
  assert.equal(view.actualMinutes, 2);
  assert.equal(view.actualAmount, 45);
  assert.equal(view.actualFormula, '45 元地板（2 分 × 4.0833 = 8.17）');
  assert.equal(view.payoutAmount, 78);
});

test('只有預估時間、沒有報價：預估金額用公式回推，已接單即依專法起算實際金額', () => {
  const view = describeOrderCard({
    order: { fee: 0, estTime: 20, status: 'pending', startTime: 0, acceptedAt: T0, actualDuration: 0 },
    now: T0 + minutes(5),
    isActive: false,
    rules: ACT,
  });
  assert.equal(view.estimatedSource, 'estimate');
  assert.equal(view.estimatedAmount, 81.7);
  assert.equal(view.estimatedLabel, '$81.70（依預估 20 分回推）');
  assert.equal(view.actualMinutes, 5);
  assert.equal(view.actualAmount, 45);
  assert.equal(view.actualLabel, '$45.00');
  assert.equal(view.payoutLabel, '$81.70');
});

test('待送、還沒有任何金額與接單時間：兩邊都待補', () => {
  const view = describeOrderCard({
    order: { fee: 0, estTime: 0, status: 'pending', startTime: 0, acceptedAt: 0, actualDuration: 0 },
    now: T0 + minutes(3),
    isActive: false,
    rules: ACT,
  });
  assert.equal(view.status, '待送');
  assert.equal(view.timeLabel, '待補');
  assert.equal(view.estimateLabel, '未提供');
  assert.equal(view.estimatedLabel, '待補');
  assert.equal(view.actualLabel, '待補');
  assert.equal(view.payoutLabel, '待補');
});

test('只輸入整批總額：預估金額標「分攤估計」，結算照樣比大小', () => {
  const view = describeOrderCard({
    order: { fee: 52.5, estTime: 10, status: 'active', startTime: T0, acceptedAt: T0, actualDuration: 0 },
    now: T0 + minutes(18),
    isActive: true,
    rules: ACT,
    feeIsSplit: true,
  });
  assert.equal(view.estimatedLabel, '$52.50（分攤估計）');
  assert.equal(view.feeIsSplit, true);
  assert.equal(view.actualAmount, 73.5);
  assert.equal(view.payoutAmount, 73.5);
});

test('切站後時間延續：同一筆 startTime 不變，累計不中斷', () => {
  const order = { fee: 61.26, estTime: 14, status: 'active' as const, startTime: T0, acceptedAt: T0, actualDuration: 0 };
  const at18 = describeOrderCard({ order, now: T0 + minutes(18), isActive: true, rules: ACT });
  const at22 = describeOrderCard({ order, now: T0 + minutes(22), isActive: true, rules: ACT });
  assert.equal(at18.timeLabel, '已服務 18:00');
  assert.equal(at22.timeLabel, '已服務 22:00');
  assert.equal(at18.actualMinutes, 18);
  assert.equal(at22.actualMinutes, 22);
});

test('30 秒規則：29 秒不計、30 秒進 1 分', () => {
  const base = { fee: 45, estTime: 10, status: 'active' as const, startTime: T0, acceptedAt: T0, actualDuration: 0 };
  const at29 = describeOrderCard({ order: base, now: T0 + 29_000, isActive: true, rules: ACT });
  const at30 = describeOrderCard({ order: base, now: T0 + 30_000, isActive: true, rules: ACT });
  assert.equal(at29.actualMinutes, 0);
  assert.equal(at30.actualMinutes, 1);
});

test('實際金額：從 45 元起算、隨服務時間往上加（不是取 max）', () => {
  const order = { fee: 200, estTime: 10, status: 'active' as const, startTime: T0, acceptedAt: T0, actualDuration: 0 };
  const at5 = describeOrderCard({ order, now: T0 + minutes(5), isActive: true, rules: ACT });
  const at12 = describeOrderCard({ order, now: T0 + minutes(12), isActive: true, rules: ACT });
  const at20 = describeOrderCard({ order, now: T0 + minutes(20), isActive: true, rules: ACT });
  assert.equal(at5.actualLabel, '$45.00');
  assert.equal(at5.actualCaption, '45 元地板（11 分內都是 45）');
  assert.equal(at12.actualLabel, '$49.00');
  assert.equal(at20.actualLabel, '$81.70');
  assert.equal(at20.actualCaption, '45 元起、每分 4.0833 元累計');
  // 預估 200 元遠高於實際，不會出現「超過預估」提示
  assert.equal(at20.bonusNote, null);
});

test('實際金額超過預估時，提示實領取實際與差額', () => {
  const view = describeOrderCard({
    order: { fee: 53.09, estTime: 13, status: 'active', startTime: T0, acceptedAt: T0, actualDuration: 0 },
    now: T0 + minutes(18),
    isActive: true,
    rules: ACT,
  });
  assert.equal(view.actualLabel, '$73.50');
  assert.equal(view.bonusNote, '已超過預估 $53.09，實領取實際（+$20.41）');
});

test('完全還沒接單（無 startTime / acceptedAt）時，實際金額才顯示待補', () => {
  const view = describeOrderCard({
    order: { fee: 55, estTime: 20, status: 'pending', startTime: 0, acceptedAt: 0, actualDuration: 0 },
    now: T0 + minutes(4),
    isActive: false,
    rules: ACT,
  });
  assert.equal(view.actualLabel, '待補');
  assert.equal(view.actualCaption, '開始配送後從 45 元起算');
});

test('專法：佇單頁第 2、3 單只要已接單開始計時，實際金額立即從 45 元起算並隨時間累進（非待補）', () => {
  const leg2 = describeOrderCard({
    order: { fee: 55, estTime: 20, status: 'pending', startTime: 0, acceptedAt: T0, actualDuration: 0 },
    now: T0 + minutes(4),
    isActive: false,
    rules: ACT,
  });
  assert.equal(leg2.status, '待送');
  assert.equal(leg2.timeLabel, '已接單 04:00');
  assert.equal(leg2.actualMinutes, 4);
  assert.equal(leg2.actualLabel, '$45.00');

  const leg3 = describeOrderCard({
    order: { fee: 50, estTime: 18, status: 'pending', startTime: 0, acceptedAt: T0, actualDuration: 0 },
    now: T0 + minutes(18),
    isActive: false,
    rules: ACT,
  });
  assert.equal(leg3.actualMinutes, 18);
  assert.equal(leg3.actualLabel, '$73.50');
  assert.equal(leg3.payoutAmount, 73.5);
  assert.equal(leg3.bonusNote, '已超過預估 $50.00，實領取實際（+$23.50）');
});


test('describeOrderCard now=NaN 時 elapsed 視為 0（回歸）', () => {
  const card = describeOrderCard({ order: { fee: 0, estTime: 0, status: 'pending', startTime: 1000, acceptedAt: 1000, actualDuration: 0 }, now: NaN, isActive: true, rules: ACT });
  assert.equal(Number.isFinite(card.elapsedSeconds), true);
  assert.equal(card.elapsedSeconds, 0);
});
