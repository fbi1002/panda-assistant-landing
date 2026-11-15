/**
 * 逐單對帳明細的測試（夾單／疊單每一單分開算）。
 *
 * 需求：平台對疊單可能只給一個總額，但紀錄必須能逐單看到
 *   服務分鐘 / 法定下限 / 平台報價 / 差額，方便日後與平台明細比對。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRunBreakdown } from '../features/delivery/main/lib/run-utils';
import { RATE_RULES_ACT_20260721 as ACT } from '../features/delivery/main/lib/rate-rules';

test('單筆：45 元 / 11 分 → 下限 45、達標', () => {
  const [item] = buildRunBreakdown([{ fee: 45, actualDuration: 11 * 60 }]);
  assert.equal(item.serviceMinutes, 11);
  assert.equal(item.legalMinimum, 45);
  assert.equal(item.payout, 45);
  assert.equal(item.shortfall, 0);
});

test('疊單 2 單各 12.5 分：逐單各自算下限，不共用總額', () => {
  // 110 元 / 2 單、每單 12.5 分 → 每單下限 51.1（4.0833×12.5=51.04 → 進位 51.1）
  const items = buildRunBreakdown([
    { fee: 55, actualDuration: 12.5 * 60 },
    { fee: 55, actualDuration: 12.5 * 60 },
  ]);
  assert.equal(items.length, 2);
  // 750 秒 → 12 分 30 秒 → 依 30 秒規則進位為 13 分
  assert.equal(items[0].serviceMinutes, 13);
  assert.equal(items[0].legalMinimum, 53.1);
  assert.equal(items[0].payout, 55); // max(報價 55, 下限 51.1)
  assert.equal(items[0].shortfall, 0);
  assert.equal(items[1].legalMinimum, 53.1);
});

test('實際比預估久：每單各自補到下限，差額看得出來', () => {
  // 30 分 → 下限 122.5，報價只有 55 → 差 67.5
  const [item] = buildRunBreakdown([{ fee: 55, actualDuration: 30 * 60 }], ACT);
  assert.equal(item.serviceMinutes, 30);
  assert.equal(item.legalMinimum, 122.5);
  assert.equal(item.payout, 122.5);
  assert.equal(item.shortfall, 67.5);
});

test('30 秒規則：29 秒不計、30 秒進 1 分鐘', () => {
  const [a] = buildRunBreakdown([{ fee: 45, actualDuration: 10 * 60 + 29 }]);
  const [b] = buildRunBreakdown([{ fee: 45, actualDuration: 10 * 60 + 30 }]);
  assert.equal(a.serviceMinutes, 10);
  assert.equal(b.serviceMinutes, 11);
});

test('逐單時間不同（夾單情境）會有不同下限', () => {
  // 主單 25 分、夾單 6 分
  const items = buildRunBreakdown([
    { fee: 65, actualDuration: 25 * 60 },
    { fee: 45, actualDuration: 6 * 60 },
  ]);
  assert.equal(items[0].serviceMinutes, 25);
  assert.equal(items[0].legalMinimum, 102.1);
  assert.equal(items[1].serviceMinutes, 6);
  assert.equal(items[1].legalMinimum, 45);
  // 主單少 37.1、夾單達標 → 合計短少 37.1
  const shortfallSum = items.reduce((sum, item) => sum + (item.shortfall ?? 0), 0);
  assert.equal(Number(shortfallSum.toFixed(2)), 37.1);
});

test('保留接單與完成時間，方便對帳', () => {
  const [item] = buildRunBreakdown([{ fee: 45, actualDuration: 600, acceptedAt: 1000, completedAt: 601000 }]);
  assert.equal(item.acceptedAt, 1000);
  assert.equal(item.completedAt, 601000);
});
