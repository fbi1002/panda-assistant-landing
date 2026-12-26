import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeAddOnAdvice } from '@/features/delivery/main/lib/add-on-advice';

const base = {
  baseFee: 110,
  plannedMinutes: 27,
  elapsedMinutes: 6.4,
  addFee: 45,
  addMinutes: 11,
  targetPerMinute: 4.1,
  dilutionTolerance: 0.15,
};

test('順路：時間重疊，不重複計算', () => {
  const advice = computeAddOnAdvice({ ...base, route: 'straight' });
  // 已跑 6.4 + max(剩餘 20.6, 新單 11) = 27 分
  assert.equal(Math.round(advice.newTotalMinutes), 27);
  assert.equal(advice.newTotalFee, 155);
  assert.equal(advice.level, 'good');
  assert.match(advice.verdict, /建議接/);
});

test('繞路：整段加上去，產值被稀釋 → 不建議', () => {
  const advice = computeAddOnAdvice({ ...base, route: 'detour' });
  // 6.4 + 20.6 + 11 = 38 分 → 155/38 = 4.08 < 4.1
  assert.equal(Math.round(advice.newTotalMinutes), 38);
  assert.ok(advice.newPerMinute < 4.1);
  assert.equal(advice.level, 'bad');
  assert.match(advice.verdict, /不建議/);
});

test('稀釋在 15% 內 → 可接（黃）', () => {
  // 讓繞路後的產值仍高於目標，但比原本低（稀釋 < 15%）
  const advice = computeAddOnAdvice({
    baseFee: 300,
    plannedMinutes: 30,
    elapsedMinutes: 10,
    addFee: 80,
    addMinutes: 30,
    route: 'detour',
    targetPerMinute: 4.1,
    dilutionTolerance: 0.15,
  });
  // 原 300/30 = 10 元/分；繞路 10+20+30 = 60 分 → 380/60 = 6.33 → 稀釋 37% → 紅
  assert.equal(advice.level, 'bad');

  // 原 300/30 = 10 元/分；繞路後 360/40 = 9.0 → 稀釋 10%（≤15%）→ 黃
  const softer = computeAddOnAdvice({
    baseFee: 300,
    plannedMinutes: 30,
    elapsedMinutes: 10,
    addFee: 60,
    addMinutes: 10,
    route: 'detour',
    targetPerMinute: 4.1,
    dilutionTolerance: 0.15,
  });
  assert.equal(softer.level, 'warn');
  assert.ok(softer.dilution > 0.05 && softer.dilution <= 0.15);
});

test('低於 45 元地板一律不建議', () => {
  const advice = computeAddOnAdvice({ ...base, addFee: 40, route: 'straight' });
  assert.equal(advice.level, 'bad');
  assert.match(advice.verdict, /地板/);
});

test('金額或時間沒填 → unknown', () => {
  assert.equal(computeAddOnAdvice({ ...base, addFee: 0, route: 'straight' }).level, 'unknown');
  assert.equal(computeAddOnAdvice({ ...base, addMinutes: 0, route: 'straight' }).level, 'unknown');
});


test('computeAddOnAdvice NaN 輸入不產生 NaN 摘要（回歸）', () => {
  const a = computeAddOnAdvice({ baseFee: 100, plannedMinutes: 20, elapsedMinutes: NaN, addFee: 50, addMinutes: 10, route: 'detour', targetPerMinute: 4.1, dilutionTolerance: 0.15 });
  assert.equal(Number.isFinite(a.newTotalMinutes), true);
  assert.equal(Number.isFinite(a.newPerMinute), true);
  assert.equal(a.summary.includes('NaN'), false);
  const b = computeAddOnAdvice({ baseFee: NaN, plannedMinutes: 20, elapsedMinutes: 5, addFee: 50, addMinutes: 10, route: 'detour', targetPerMinute: 4.1, dilutionTolerance: 0.15 });
  assert.equal(Number.isFinite(b.newTotalFee), true);
});
