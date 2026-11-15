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
  type RateRules,
} from '@/features/delivery/main/lib/rate-rules';
import { evaluateOffer, describeOfferLevelFromEvaluation } from '@/features/delivery/main/lib/offer-evaluation';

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

test('第4條：每單 45 元下限生效（單筆）', () => {
  const result = evaluateOffer({ ...baseInput, totalFee: 30 }, RATE_RULES_ACT_20260721);
  assert.equal(result.legalMinApplied, true);
  close(result.basicReward, 45);
  close(result.totalReward, 45);
  assert.equal(result.rulesVersion, 'act-20260721');
  // 評級與分鐘收益一律用「保底後」金額：45 / 10 分 = 4.5
  close(result.minuteYield, 4.5);
  close(result.rawMinuteYield, 3); // 未保底僅供診斷
  assert.equal(result.rawLevel, 'consider');
  assert.equal(result.level, 'consider');
});

test('第4條：整批下限 = 每單下限 × 單數', () => {
  const result = evaluateOffer(
    { ...baseInput, totalFee: 100, orderCount: 3, minutes: 30 },
    RATE_RULES_ACT_20260721
  );
  assert.equal(result.legalMinApplied, true);
  close(result.basicReward, 45);
  close(result.totalReward, 135);
  close(result.minuteYield, 4.5); // 135 / 30
  close(result.rawMinuteYield, 100 / 30);
});

test('#5 定案：法定保底要反映在評級上（原本 reject → 保底後可接受）', () => {
  // 30 元 / 12 分 / 2 單：未保底 2.5 元/分（reject），保底後 45×2=90 → 7.5 元/分（good）
  const result = evaluateOffer(
    { ...baseInput, totalFee: 30, minutes: 12, orderCount: 2 },
    RATE_RULES_ACT_20260721
  );
  assert.equal(result.legalMinApplied, true);
  close(result.totalReward, 90);
  close(result.rawMinuteYield, 2.5);
  assert.equal(result.rawLevel, 'reject');
  close(result.minuteYield, 7.5);
  assert.equal(result.level, 'good');

  // 同一筆單在 legacy 規則下仍是 reject（沒有保底）
  const legacy = evaluateOffer(
    { ...baseInput, totalFee: 30, minutes: 12, orderCount: 2 },
    RATE_RULES_LEGACY
  );
  assert.equal(legacy.legalMinApplied, false);
  assert.equal(legacy.level, 'reject');
  assert.equal(legacy.rawLevel, 'reject');
  close(legacy.totalReward, 30);

  // netProfit 也走保底後報酬（與 level 一致）：legacy（未保底）的淨利必須更低
  assert.ok(
    result.netProfit > legacy.netProfit,
    `act 淨利 ${result.netProfit} 應大於未保底的 ${legacy.netProfit}`
  );
  close(result.netProfit, Math.round((result.totalReward - result.tripCost) * 100) / 100, 1e-9);
  close(legacy.netProfit, Math.round((legacy.totalReward - legacy.tripCost) * 100) / 100, 1e-9);
});

test('describeOfferLevel 在套用保底時要說明法定下限', () => {
  const cheap = evaluateOffer(
    { ...baseInput, totalFee: 30, minutes: 12, orderCount: 2 },
    RATE_RULES_ACT_20260721
  );
  const described = describeOfferLevelFromEvaluation(cheap);
  assert.ok(
    described.hint.includes('已套用法定下限 45 元/單'),
    `hint 應標示法定下限，實際：${described.hint}`
  );

  // 未觸發保底時不應出現該字樣
  const rich = evaluateOffer({ ...baseInput, totalFee: 300, minutes: 20 }, RATE_RULES_ACT_20260721);
  assert.equal(describeOfferLevelFromEvaluation(rich).hint.includes('法定下限'), false);
});

test('第4條：無條件進位至小數第 1 位（含浮點誤差保護）', () => {
  close(roundUpRewardToTenth(33.333333), 33.4);
  close(roundUpRewardToTenth(33.1), 33.1);
  close(roundUpRewardToTenth(45), 45);
  close(roundUpRewardToTenth(0.01), 0.1);

  // 關掉法定下限、只留進位規則，驗證進位確實套在每單基本報酬上
  const roundOnlyRules: RateRules = { ...RATE_RULES_ACT_20260721, legalMinBasicRewardPerOrder: 0 };
  const result = evaluateOffer(
    { ...baseInput, totalFee: 100, orderCount: 3, minutes: 30 },
    roundOnlyRules
  );
  assert.equal(result.legalMinApplied, false);
  close(result.basicReward, 33.4);
  close(result.totalReward, 100.2);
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
  assert.equal(result.legalMinApplied, false);
  close(result.bonusAmount, 30);
  close(result.basicReward, 170); // (200-30)/1，ceil 至 0.1 後仍為 170
  close(result.totalReward, 200);

  // 舊版不拆獎金：bonus 併入基本報酬
  const legacy = evaluateOffer(
    { ...baseInput, totalFee: 200, bonusFee: 30, minutes: 20 },
    RATE_RULES_LEGACY
  );
  close(legacy.bonusAmount, 0);
  close(legacy.totalReward, 200);
});

test('legacy 與 act 的結果差異（同一輸入）', () => {
  const input = { ...baseInput, totalFee: 120, minutes: 30, orderCount: 2 };
  const legacy = evaluateOffer(input, RATE_RULES_LEGACY);
  const act = evaluateOffer(input, RATE_RULES_ACT_20260721);

  close(legacy.totalReward, 120);
  close(act.totalReward, 120); // 每單 60 已高於 45，下限不觸發
  assert.equal(legacy.legalMinApplied, false);
  assert.equal(act.legalMinApplied, false);
  assert.equal(legacy.rulesVersion, 'legacy');
  assert.equal(act.rulesVersion, 'act-20260721');

  // 低價單才看得出差異
  const cheap = { ...baseInput, totalFee: 60, minutes: 20, orderCount: 2 };
  const cheapLegacy = evaluateOffer(cheap, RATE_RULES_LEGACY);
  const cheapAct = evaluateOffer(cheap, RATE_RULES_ACT_20260721);
  close(cheapLegacy.totalReward, 60);
  close(cheapAct.totalReward, 90); // 45 × 2
  assert.ok(cheapAct.totalReward > cheapLegacy.totalReward);
});

test('舊欄位全部保留（元件相容性）', () => {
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
    'legalMinApplied',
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
