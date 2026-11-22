import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ACTIVE_RATE_RULES,
  RATE_RULES_ACT_20260721,
  RATE_RULES_LEGACY,
  RATE_RULES_OPTIONS,
  RATE_RULES_STORAGE_KEY,
  resolveRateRules,
  resolveRuleVersionFromStorage,
  roundServiceMinutes,
  roundUpRewardToTenth,
  minimumBasicRewardForOrder,
} from '@/features/delivery/main/lib/rate-rules';
import { evaluateOffer } from '@/features/delivery/main/lib/offer-evaluation';

const close = (actual: number, expected: number, epsilon = 1e-9) =>
  assert.ok(Math.abs(actual - expected) < epsilon, `expected ${expected}, got ${actual}`);

const baseInput = {
  minutes: 10,
  orderCount: 1,
  multiplier: 1,
  variableCostPerKm: 0,
};

test('rate-rules：預設使用專法規則，且兩套規則都可取得', () => {
  assert.equal(ACTIVE_RATE_RULES.version, 'act-20260721');
  assert.equal(ACTIVE_RATE_RULES, RATE_RULES_ACT_20260721);
  assert.equal(RATE_RULES_ACT_20260721.legalMinBasicRewardPerOrder, 45);
  assert.equal(RATE_RULES_ACT_20260721.legalMinRewardAppliesPerOrder, true);
  assert.equal(RATE_RULES_ACT_20260721.rewardRoundUpToTenth, true);
  assert.equal(RATE_RULES_ACT_20260721.excludeTipsFromReward, true);
  assert.equal(RATE_RULES_ACT_20260721.serviceMinuteRoundingSeconds, 30);
  assert.equal(RATE_RULES_ACT_20260721.splitBasicAndBonus, true);
  assert.equal(RATE_RULES_ACT_20260721.accidentInsuranceRefundable, true);

  // legacy：專法欄位全關
  assert.equal(RATE_RULES_LEGACY.legalMinBasicRewardPerOrder, 0);
  assert.equal(RATE_RULES_LEGACY.legalMinRewardAppliesPerOrder, false);
  assert.equal(RATE_RULES_LEGACY.rewardRoundUpToTenth, false);
  assert.equal(RATE_RULES_LEGACY.excludeTipsFromReward, false);
  assert.equal(RATE_RULES_LEGACY.serviceMinuteRoundingSeconds, 0);
  assert.equal(RATE_RULES_LEGACY.splitBasicAndBonus, false);
  assert.equal(RATE_RULES_LEGACY.accidentInsuranceRefundable, false);

  // 費率仍是過渡值（等使用者提供實際費率）
  assert.equal(RATE_RULES_ACT_20260721.placeholder, true);
  assert.equal(RATE_RULES_LEGACY.placeholder, false);

  assert.equal(RATE_RULES_OPTIONS.length, 2);
});

test('rate-rules：版本解析與未知版本退回預設', () => {
  assert.equal(resolveRateRules('legacy').version, 'legacy');
  assert.equal(resolveRateRules('act-20260721').version, 'act-20260721');
  assert.equal(resolveRateRules('unknown-version').version, ACTIVE_RATE_RULES.version);
  assert.equal(resolveRateRules(null).version, ACTIVE_RATE_RULES.version);
  assert.equal(resolveRateRules(undefined).version, ACTIVE_RATE_RULES.version);
});

test('rate-rules：resolveRuleVersionFromStorage 容錯（含 storage 例外）', () => {
  assert.equal(
    resolveRuleVersionFromStorage({ getItem: (key) => (key === RATE_RULES_STORAGE_KEY ? 'legacy' : null) }),
    'legacy'
  );
  assert.equal(
    resolveRuleVersionFromStorage({ getItem: () => 'act-20260721' }),
    'act-20260721'
  );
  // 未知值 → 預設
  assert.equal(resolveRuleVersionFromStorage({ getItem: () => 'zzz' }), ACTIVE_RATE_RULES.version);
  // storage 直接爆掉也不能 throw
  assert.equal(
    resolveRuleVersionFromStorage({
      getItem: () => {
        throw new Error('storage blocked');
      },
    }),
    ACTIVE_RATE_RULES.version
  );
});

test('法定下限與平台報價的差額獨立計算', () => {
  const result = evaluateOffer({ ...baseInput, totalFee: 60, minutes: 30, bonusFee: 0 });
  close(result.legalMinimumReward ?? 0, 122.5);
  close(result.legalShortfall, 62.5);
  close(result.totalReward, 60);
  close(result.netProfit, 60);
  close(result.minuteYield, 2);
  assert.equal(result.level, 'reject');
});

test('疊單缺少逐單時間時，以整趟 ETA 套用到每一單', () => {
  // 疊單的服務期間是重疊的：30 分 / 2 單 → 每單 122.5 → 合計 245。
  // （原本會退化成 45 × 2 = 90，把 155 元的法定下限吃掉，導致「看似達標」。）
  const input = { ...baseInput, totalFee: 150, orderCount: 2, minutes: 30 };
  const incomplete = evaluateOffer(input);
  assert.equal(incomplete.legalCheck, 'estimated');
  assert.equal(incomplete.legalMinimumReward, 245);
  assert.equal(incomplete.legalShortfall, 95);
  const byOrder = evaluateOffer({ ...input, orderServiceSeconds: [600, 1800] });
  assert.equal(byOrder.legalCheck, 'estimated');
  assert.equal(byOrder.legalMinimumReward, 167.5);
  assert.equal(byOrder.legalShortfall, 17.5);
});

test('四捨五入服務分鐘後，法定金額進位，報價保留分位', () => {
  const act = RATE_RULES_ACT_20260721;
  close(minimumBasicRewardForOrder(689, act), 45);
  close(minimumBasicRewardForOrder(690, act), 49);
  close(minimumBasicRewardForOrder(13 * 60, act), 53.1);
  close(roundUpRewardToTenth(45.10000000000001), 45.1);
  const result = evaluateOffer({ ...baseInput, totalFee: 45.11, minutes: 20 });
  close(result.totalReward, 45.11);
  close(result.legalMinimumReward ?? 0, 81.7);
});

test('空白算單沒有虛構報酬，費率過期及舊制有可辨識狀態', () => {
  const empty = evaluateOffer({ ...baseInput, totalFee: 0, minutes: 0 });
  assert.equal(empty.totalReward, 0);
  assert.equal(empty.netProfit, 0);
  assert.equal(empty.legalShortfall, 0);
  const unsupported = evaluateOffer({ ...baseInput, totalFee: 60, serviceDate: '2027-01-01' });
  assert.equal(unsupported.legalCheck, 'out-of-range');
  assert.equal(unsupported.legalMinimumReward, null);
  assert.equal(evaluateOffer({ ...baseInput, totalFee: 60 }, RATE_RULES_LEGACY).legalCheck, 'disabled');
});

test('第2條：小費從報酬中排除，但原樣透傳（僅供實拿顯示）', () => {
  const act = evaluateOffer(
    { ...baseInput, totalFee: 100, tipAmount: 20 },
    RATE_RULES_ACT_20260721
  );
  close(act.minuteYield, 8); // (100-20)/10
  close(act.variableFee, 70); // 80 - 固定費 10
  close(act.netProfit, 80); // 成本 0
  close(act.tipAmount, 20); // 透傳
  close(act.rewardExcludingTip, 80); // 報酬基礎
  // 小費不影響評級：80/10 = 8 元/分 → good
  assert.equal(act.level, 'good');

  // 舊別名 tips 仍可用（相容）
  const viaLegacyField = evaluateOffer(
    { ...baseInput, totalFee: 100, tips: 20 },
    RATE_RULES_ACT_20260721
  );
  close(viaLegacyField.tipAmount, 20);
  close(viaLegacyField.rewardExcludingTip, 80);

  const legacy = evaluateOffer({ ...baseInput, totalFee: 100, tipAmount: 20 }, RATE_RULES_LEGACY);
  close(legacy.minuteYield, 10); // 舊版不排除小費
  close(legacy.variableFee, 90);
  close(legacy.tipAmount, 20); // 一律透傳
});

test('第3條：服務期間分鐘換算（未滿 30 秒不計、滿 30 秒進 1 分鐘）', () => {
  assert.equal(roundServiceMinutes(125, RATE_RULES_ACT_20260721), 2); // 2 分 5 秒
  assert.equal(roundServiceMinutes(150, RATE_RULES_ACT_20260721), 3); // 2 分 30 秒 → 3
  assert.equal(roundServiceMinutes(89, RATE_RULES_ACT_20260721), 1); // 1 分 29 秒 → 1
  assert.equal(roundServiceMinutes(90, RATE_RULES_ACT_20260721), 2); // 1 分 30 秒 → 2
  assert.equal(roundServiceMinutes(0, RATE_RULES_ACT_20260721), 0);
  assert.equal(roundServiceMinutes(-5, RATE_RULES_ACT_20260721), 0);
  // 舊版不做此法規換算，保留小數
  close(roundServiceMinutes(150, RATE_RULES_LEGACY), 2.5);

  // 評估時若提供 serviceSeconds，改用第3條的換算結果
  const result = evaluateOffer(
    { ...baseInput, totalFee: 100, minutes: 999, serviceSeconds: 150 },
    RATE_RULES_ACT_20260721
  );
  close(result.minuteYield, 100 / 3);
});

test('第7條：基本報酬與獎金分開揭示', () => {
  const result = evaluateOffer(
    { ...baseInput, totalFee: 200, bonusFee: 30, minutes: 20 },
    RATE_RULES_ACT_20260721
  );
  assert.equal(result.legalShortfall, 0);
  close(result.bonusAmount, 30);
  close(result.basicReward, 170);
  assert.equal(result.bonusKnown, true);
  close(result.totalReward, 200);

  // 舊版不拆獎金：bonus 併入基本報酬
  const legacy = evaluateOffer(
    { ...baseInput, totalFee: 200, bonusFee: 30, minutes: 20 },
    RATE_RULES_LEGACY
  );
  close(legacy.bonusAmount, 0);
  close(legacy.totalReward, 200);
});

test('保留使用中的評估欄位', () => {
  const result = evaluateOffer({ ...baseInput, totalFee: 105, minutes: 20 }, RATE_RULES_ACT_20260721);
  for (const key of [
    'orderType',
    'variableFee',
    'unscaledFee',
    'hiddenDistanceFee',
    'estimatedKm',
    'tripCost',
    'netProfit',
    'minuteYield',
    'netCpm',
    'minCpm',
    'netHourly',
    'netHourlyRounded',
    'minExpectedFee',
    'highRiskAddon',
    'lowFeeWarning',
    'level',
    'basicReward',
    'bonusAmount',
    'totalReward',
    'legalMinimumReward',
    'legalShortfall',
    'basicRewardTotal',
    'rulesVersion',
    'tipAmount',
    'rewardExcludingTip',
    'rawMinuteYield',
    'rawLevel',
  ]) {
    assert.ok(key in result, `missing field ${key}`);
  }
  close(result.minCpm, result.minuteYield);
  close(result.netCpm, result.minuteYield);
});
