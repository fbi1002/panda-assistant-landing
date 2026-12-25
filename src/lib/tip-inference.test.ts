import test from 'node:test';
import assert from 'node:assert/strict';
import {
  inferTip,
  platformQuoteForMinutes,
  TIP_TIERS,
} from '../features/delivery/main/lib/tip-inference';

test('platformQuoteForMinutes：平台兩位小數階梯（990 筆薪資單公式）', () => {
  assert.equal(platformQuoteForMinutes(5), 45);
  assert.equal(platformQuoteForMinutes(12), 49.01);
  assert.equal(platformQuoteForMinutes(13), 53.09);
  assert.equal(platformQuoteForMinutes(15), 61.26);
  assert.equal(platformQuoteForMinutes(20), 81.67);
});

test('有小費：輸入金額 = 階梯 + 15（有預估分鐘）', () => {
  const r = inferTip(96.67, { minutes: 20 });
  assert.equal(r.status, 'tip');
  if (r.status === 'tip') {
    assert.equal(r.option.base, 81.67);
    assert.equal(r.option.tip, 15);
    assert.equal(r.option.minutes, 20);
  }
});

test('無小費：輸入金額 = 階梯值', () => {
  const r = inferTip(73.51, { minutes: 18 });
  assert.equal(r.status, 'no-tip');
});

test('沒有分鐘也能反推：96.67 → 81.67 + 15（唯一）', () => {
  const r = inferTip(96.67);
  assert.equal(r.status, 'tip');
  if (r.status === 'tip') assert.equal(r.option.tip, 15);
});

test('實測案例：100.76 = 85.76+15、92.59 = 77.59+15', () => {
  const a = inferTip(100.76);
  assert.equal(a.status, 'tip');
  if (a.status === 'tip') { assert.equal(a.option.tip, 15); assert.equal(a.option.base, 85.76); }
  const b = inferTip(92.59);
  assert.equal(b.status, 'tip');
  if (b.status === 'tip') { assert.equal(b.option.tip, 15); assert.equal(b.option.base, 77.59); }
});

test('打錯不算小費：61.62 / 102.95 → none', () => {
  assert.equal(inferTip(61.62).status, 'none');
  assert.equal(inferTip(61.62, { minutes: 15 }).status, 'none');
  assert.equal(inferTip(102.95).status, 'none');
});

test('撞號：75/95/110/130 給選項（含後備常數 presets）', () => {
  const presets = [45, 60, 80, 100];
  const expect: Record<number, string[]> = {
    75: ['45+30', '60+15'],
    95: ['45+50', '80+15'],
    110: ['60+50', '80+30'],
    130: ['80+50', '100+30'],
  };
  for (const key of Object.keys(expect)) {
    const amt = Number(key);
    const r = inferTip(amt, { presets });
    assert.equal(r.status, 'ambiguous', `${amt} 應撞號`);
    if (r.status === 'ambiguous') {
      const got = r.options.map((o) => `${o.base}+${o.tip}`);
      for (const e of expect[amt]) assert.ok(got.includes(e), `${amt} 缺 ${e}，實得 ${got.join(',')}`);
    }
  }
});

test('小費只有 4 檔：TIP_TIERS = 15/30/50/100', () => {
  assert.deepEqual([...TIP_TIERS], [15, 30, 50, 100]);
});
