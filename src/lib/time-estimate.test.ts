import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeTimeEstimateBasis, estimateMinutesFromFee, storeTimeRatio } from '@/features/delivery/main/lib/time-estimate';
import { STORE_TIME_RATIO } from '@/features/delivery/main/lib/estimate-model';
import { ACTIVE_RATE_RULES } from '@/features/delivery/main/lib/rate-rules';

test('estimateMinutesFromFee 以 45 元＝11 分為基準回推', () => {
  // 地板：45 元（含）以下都是 11 分
  assert.equal(estimateMinutesFromFee(45), 11);
  assert.equal(estimateMinutesFromFee(30), 11);
  // 超過地板：金額 ÷ 4.0833 向上取整
  assert.equal(estimateMinutesFromFee(60), 15); // 明細：61.26 → 15 分
  assert.equal(estimateMinutesFromFee(110), 27); // 明細：110.26 → 27 分
  assert.equal(estimateMinutesFromFee(205), 50); // 50.2 → 50（四捨五入）
  // 邊界：非法值回 0（呼叫端沿用原值）
  assert.equal(estimateMinutesFromFee(0), 0);
  assert.equal(estimateMinutesFromFee(Number.NaN), 0);
});

test('estimateMinutesFromFee 與實際法定下限互相一致', () => {
  for (const fee of [45, 60, 110, 163.4, 205]) {
    const minutes = estimateMinutesFromFee(fee);
    const cents = Math.floor(ACTIVE_RATE_RULES.legalPerMinuteRate * 100 * minutes);
    const legal = Math.max(
      ACTIVE_RATE_RULES.legalMinBasicRewardPerOrder,
      Math.ceil(cents / 10) / 10,
    );
    /*
     * 用估出來的時間回頭算，法定下限要和金額「對得上」。
     * 平台是用四捨五入後的整數分鐘算錢（明細裡 205 元等級就是 50 分），
     * 回推時最多差半分鐘（≈2.04 元），所以容許 rate/2 + 0.1 的誤差。
     */
    const tolerance = ACTIVE_RATE_RULES.legalPerMinuteRate / 2 + 0.1;
    assert.ok(
      Math.abs(legal - fee) <= tolerance,
      `${fee} 元 → ${minutes} 分 → 下限 ${legal}（差 ${(legal - fee).toFixed(2)}）`,
    );
  }
});

test('describeTimeEstimateBasis 會說出基準', () => {
  const text = describeTimeEstimateBasis();
  assert.match(text, /45 元＝11 分起/);
  assert.match(text, /4\.0833/);
});

test('店家係數：指定慢店時估時會變長、快店會變短', () => {
  // 係數已貝氏收縮（K=5）並限制在 0.6–2.0，取資料中確定存在的店。
  const slow = Object.entries(STORE_TIME_RATIO).find(([, v]) => v.ratio >= 1.2);
  const fast = Object.entries(STORE_TIME_RATIO).find(([, v]) => v.ratio <= 0.85);
  assert.ok(slow, '應該要有慢店係數');
  assert.ok(fast, '應該要有快店係數');
  const base110 = estimateMinutesFromFee(110);
  const slow110 = estimateMinutesFromFee(110, undefined, slow![0]);
  const fast110 = estimateMinutesFromFee(110, undefined, fast![0]);
  assert.ok(slow110 > base110, '慢店的估時應該大於基準');
  assert.ok(fast110 < base110, '快店的估時應該小於基準');
  assert.equal(storeTimeRatio('不存在的店'), 1);
  assert.equal(storeTimeRatio(''), 1);
  assert.equal(storeTimeRatio(null), 1);
});

test('店家係數：地板金額也會被係數修正，但不會低於 1 分', () => {
  const low = estimateMinutesFromFee(45, undefined, 'h3w6');
  assert.ok(low >= 1);
  assert.ok(low >= estimateMinutesFromFee(45));
});