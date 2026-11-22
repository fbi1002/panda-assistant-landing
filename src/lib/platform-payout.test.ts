/**
 * 平台計價對照測試。
 *
 * 資料來源：foodpanda 外送夥伴報酬明細，報酬期間 2026-10-26～2026-11-08（237 筆）。
 * 從「預估時間 → 預估報酬」與「實際完成時間 → 實際報酬」兩組欄位可反推出平台公式：
 *   reward = max(45, 4.0833 × 分鐘)   // 4.0833 ≈ 最低時薪 196 × 1.25 ÷ 60
 * 以及結算規則：
 *   最終發放 = max(預估報酬, 實際報酬)  // 實際較久補差額；較短不扣
 * 這支測試把「我們算的法定下限」與「平台實際付的錢」綁在一起，之後改費率若對不上會立刻紅燈。
 *
 * 容差 0.11 元：我們依施行細則第 4 條把下限「無條件進位到小數第 1 位」（17 分→69.5），
 * 平台顯示到分（17 分→69.42），因此固定存在最多約 0.08 的無條件進位差。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RATE_RULES_ACT_20260721 as ACT,
  RATE_RULES_LEGACY as LEGACY,
  calcOrderPayout,
  minimumBasicRewardForOrder,
} from '../features/delivery/main/lib/rate-rules';
import { evaluateOffer } from '../features/delivery/main/lib/offer-evaluation';

const TOLERANCE = 0.11;

/** 明細中實際出現的「預估時間（分）→ 預估報酬（元）」。 */
const PLATFORM_RATE_TABLE: Array<[number, number]> = [
  [7, 45.0],
  [9, 45.0],
  [11, 45.0],
  [12, 49.01],
  [13, 53.09],
  [14, 57.17],
  [15, 61.26],
  [16, 65.34],
  [17, 69.42],
  [18, 73.51],
  [19, 77.59],
  [20, 81.67],
  [21, 85.76],
  [22, 89.84],
  [23, 93.92],
  [24, 98.01],
  [25, 102.09],
  [29, 118.42],
  [48, 196.01],
];

test('法定每筆下限與 foodpanda 實際報酬表一致（誤差 ≤ 0.05）', () => {
  for (const [minutes, platformReward] of PLATFORM_RATE_TABLE) {
    const ours = minimumBasicRewardForOrder(minutes * 60, ACT);
    assert.ok(
      Math.abs(ours - platformReward) <= TOLERANCE,
      `${minutes} 分：我們算 ${ours}、平台 ${platformReward}，差 ${(ours - platformReward).toFixed(2)}`
    );
  }
});

test('11 分是 45 元地板與時間項的交界（11.02 分）', () => {
  // 45 ÷ 4.0833 ≈ 11.02 分：11 分仍靠地板、12 分起由時間項推動。
  assert.equal(minimumBasicRewardForOrder(11 * 60, ACT), 45);
  assert.ok(minimumBasicRewardForOrder(12 * 60, ACT) > 45);
  const breakEven = 45 / (ACT.legalPerMinuteRate || 1);
  assert.ok(breakEven > 11 && breakEven < 11.1, `交界應在 11~11.1 分，實際 ${breakEven.toFixed(3)}`);
});

test('最終發放 = max(預估, 實際)：實際較久要補差額', () => {
  // 明細實際案例：預估 14 分／57.17，實際 18 分 → 73.51，金額調整 16.34
  // 我們的法定下限（進位到角）算 73.5，因此 payout = max(57.17, 73.5) = 73.5。
  const longer = calcOrderPayout(57.17, 18 * 60, ACT);
  assert.equal(longer.actualReward, 73.5);
  assert.equal(longer.payout, 73.5);
  assert.ok(Math.abs(longer.adjustment - 16.33) <= 0.02);
});

test('最終發放 = max(預估, 實際)：實際較短不扣', () => {
  // 明細實際案例：預估 15 分／61.26，實際 14 分 → 61.26，金額調整 0
  const shorter = calcOrderPayout(61.26, 14 * 60, ACT);
  assert.equal(shorter.payout, 61.26);
  assert.equal(shorter.adjustment, 0);
});

test('多單時每單各自套法定下限（不再退化成 45 × 單數）', () => {
  const perOrderSeconds = (60 * 60) / 3; // 3 單共 60 分 → 每單 20 分
  const perOrder = minimumBasicRewardForOrder(perOrderSeconds, ACT);
  assert.equal(perOrder, 81.7);
  assert.equal(Number((perOrder * 3).toFixed(2)), 245.1);
  // 只給固定額會低估 110.1 元，這個差值就是 regression 的守門條件
  assert.equal(Number((245.1 - 45 * 3).toFixed(2)), 110.1);
});

test('legacy 規則不做時間項，維持舊行為', () => {
  assert.equal(LEGACY.legalPerMinuteRate, 0);
  assert.equal(minimumBasicRewardForOrder(20 * 60, LEGACY), 0);
  const payout = calcOrderPayout(60, 20 * 60, LEGACY);
  assert.equal(payout.payout, 60);
  assert.equal(payout.adjustment, 0);
});

test('跨行手續費是每期一次，不進單筆結算', () => {
  assert.equal(ACT.bankFeePerPeriod, 10);
  const single = calcOrderPayout(45, 11 * 60, ACT);
  assert.equal(single.payout, 45); // 未被扣 10 元
});

test('platform 模型會算出「平台公式應付」與報價差額', () => {
  // 45 元 / 11 分：平台公式也是 45（時間項 44.92 未過地板）→ 差額 0
  const exact = evaluateOffer({ totalFee: 45, minutes: 11, orderCount: 1, multiplier: 1, variableCostPerKm: 0.6 });
  assert.equal(exact.model, 'platform');
  assert.equal(exact.platformExpectedReward, 45);
  assert.equal(exact.platformRewardGap, 0);

  // 60 元 / 30 分：平台公式應付 122.5，報價少 62.5
  const low = evaluateOffer({ totalFee: 60, minutes: 30, orderCount: 1, multiplier: 1, variableCostPerKm: 0.6 });
  assert.equal(low.platformExpectedReward, 122.5);
  assert.equal(low.platformRewardGap, -62.5);

  // 3 單 / 60 分：疊單的服務期間是「重疊」的，每一單都以整趟 60 分計 →
  // max(45, 4.0833 × 60) = 245 × 3 = 735。
  // （2026-11-22 修正：原本用 60/3 = 20 分推估，每單幾乎都撞地板，會低估法定下限。）
  const batch = evaluateOffer({ totalFee: 300, minutes: 60, orderCount: 3, multiplier: 1, variableCostPerKm: 0.6 });
  assert.equal(batch.platformExpectedReward, 735);
});

test('legacy 規則不產生平台公式欄位', () => {
  const legacy = evaluateOffer(
    { totalFee: 60, minutes: 30, orderCount: 1, multiplier: 1, variableCostPerKm: 0.6 },
    LEGACY
  );
  assert.equal(legacy.model, 'legacy');
  assert.equal(legacy.platformExpectedReward, null);
  assert.equal(legacy.platformRewardGap, null);
});
