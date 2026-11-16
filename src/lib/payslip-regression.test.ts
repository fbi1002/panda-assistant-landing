/**
 * 報酬明細回歸測試（真實資料）。
 *
 * 資料來源：foodpanda 外送夥伴報酬明細三個期間，共 666 筆訂單
 *   - 2026-08-31～09-13
 *   - 2026-10-12～10-25
 *   - 2026-10-26～11-08
 * 解析後「實際完成時間（分）→ 實際報酬（元）」只有 36 種組合，
 * 且同一分鐘在 666 筆中金額完全一致 → 平台是純時間函數，與里程、店家、距離無關。
 *
 * 兩個結論（本檔把它們鎖住）：
 *   1. 最終發放 = max(預估報酬, 實際報酬)；金額調整 = max(0, 實際 − 預估)。666 筆全中。
 *   2. 平台金額 = ceil(4.0834 × 分鐘, 2)。用 4.0834 取到分可 666/666 完全吻合；
 *      本程式依施行細則用 4.0833 進位到 0.1，與平台最多差 0.11 元（不是算錯，是進位精度）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RATE_RULES_ACT_20260721 as ACT,
  calcOrderPayout,
  minimumBasicRewardForOrder,
} from '../features/delivery/main/lib/rate-rules';

/** 實際完成時間（分）→ 平台實際報酬（元）；由 666 筆明細彙整，每分鐘只有一個值。 */
const PLATFORM_MINUTE_TABLE: Array<[number, number]> = [
  [3, 45.0], [4, 45.0], [5, 45.0], [6, 45.0], [7, 45.0], [8, 45.0], [9, 45.0], [10, 45.0], [11, 45.0],
  [12, 49.01], [13, 53.09], [14, 57.17], [15, 61.26], [16, 65.34], [17, 69.42], [18, 73.51],
  [19, 77.59], [20, 81.67], [21, 85.76], [22, 89.84], [23, 93.92], [24, 98.01], [25, 102.09],
  [26, 106.17], [27, 110.26], [28, 114.34], [29, 118.42], [30, 122.51], [31, 126.59],
  [32, 130.67], [33, 134.76], [34, 138.84], [36, 147.01], [41, 167.42], [44, 179.67], [48, 196.01],
];

/** 平台等效模型：費率 4.0834 元／分，無條件進位到「分」。 */
const platformAmount = (minutes: number) => {
  const raw = 4.0834 * minutes;
  return raw <= 45 ? 45 : Math.ceil(raw * 100) / 100;
};

test('36 種分／金額組合與平台等效模型完全相同（誤差 0）', () => {
  for (const [minutes, amount] of PLATFORM_MINUTE_TABLE) {
    assert.equal(platformAmount(minutes), amount, `${minutes} 分應為 ${amount}`);
  }
});

test('本程式的法定下限與平台實際發放差 ≤ 0.11 元（0.1 進位差）', () => {
  for (const [minutes, amount] of PLATFORM_MINUTE_TABLE) {
    const ours = minimumBasicRewardForOrder(minutes * 60, ACT);
    assert.ok(
      Math.abs(ours - amount) <= 0.11,
      `${minutes} 分：我們 ${ours}、平台 ${amount}，差 ${(ours - amount).toFixed(2)}`
    );
  }
});

test('11 分（含）以下一律 45 元地板，12 分起才由時間項推動', () => {
  for (const [minutes, amount] of PLATFORM_MINUTE_TABLE) {
    if (minutes <= 11) assert.equal(amount, 45, `${minutes} 分應為地板價`);
  }
  assert.equal(minimumBasicRewardForOrder(11 * 60, ACT), 45);
  assert.ok(minimumBasicRewardForOrder(12 * 60, ACT) > 45);
  // 45 ÷ 4.0834 ≈ 11.02 分
  assert.ok(minimumBasicRewardForOrder(11 * 60 + 1, ACT) === 45);
});

test('輸入的是預估報酬：跑得比預估久才補差，跑得短不扣', () => {
  // 明細實例：預估 57.17（14 分）→ 實際 18 分 73.51，平台調整 +16.34
  const longer = calcOrderPayout(57.17, 18 * 60, ACT);
  assert.equal(longer.estimatedReward, 57.17);
  assert.ok(Math.abs(longer.actualReward - 73.51) <= 0.11);
  assert.ok(longer.payout >= 57.17);
  assert.ok(longer.adjustment > 0);

  // 明細實例：預估 61.26（15 分）→ 實際 14 分，平台仍付 61.26
  const shorter = calcOrderPayout(61.26, 14 * 60, ACT);
  assert.equal(shorter.payout, 61.26);
  assert.equal(shorter.adjustment, 0);
});

test('實際分鐘換算成金額後不會低於輸入的預估報酬', () => {
  const cases: Array<[number, number]> = [
    [45, 5],
    [105, 20],
    [57.17, 9],
    [196.01, 20],
  ];
  for (const [fee, minutes] of cases) {
    const { payout } = calcOrderPayout(fee, minutes * 60, ACT);
    assert.ok(payout >= fee - 0.005, `預估 ${fee} 跑 ${minutes} 分：實拿 ${payout} 不應低於預估`);
  }
});
