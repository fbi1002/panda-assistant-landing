import assert from 'node:assert/strict';
import test from 'node:test';
import {
  displayToDigits,
  extractDigits,
  formatCentsDigits,
  maskMoneyInput,
} from '@/features/delivery/main/lib/fee-mask';

test('遮罩：邊打邊顯示，最後兩位是分', () => {
  assert.equal(maskMoneyInput('4', true), '4');
  assert.equal(maskMoneyInput('45', true), '45');
  assert.equal(maskMoneyInput('450', true), '4.50');
  assert.equal(maskMoneyInput('4500', true), '45.00');
  assert.equal(maskMoneyInput('10050', true), '100.50');
  assert.equal(maskMoneyInput('', true), '');
});

test('遮罩：輸入含小數點或符號也能收斂', () => {
  assert.equal(maskMoneyInput('45.00', true), '45.00');
  // 符號會被移除，剩下的數字照「末兩位為分」呈現（450 → 4.50）。
  assert.equal(maskMoneyInput('$ 45 , 0', true), '4.50');
  assert.equal(extractDigits('0'), '0');
  assert.equal(extractDigits('00450'), '450');
});

test('顯示 ↔ 分：可來回轉換（再次編輯不會跳值）', () => {
  assert.equal(displayToDigits('45.00'), '4500');
  assert.equal(displayToDigits('100.50'), '10050');
  assert.equal(displayToDigits('0.04'), '4');
  assert.equal(formatCentsDigits(displayToDigits('100.50')), '100.50');
  assert.equal(formatCentsDigits(displayToDigits('0.04')), '0.04');
});

test('關閉遮罩時維持舊的一般小數輸入', () => {
  // 關閉遮罩：數字原樣（小數點由 React 端 normalizeMoneyInputDisplay 處理）
  assert.equal(maskMoneyInput('45', false), '45');
  assert.equal(maskMoneyInput('455', false), '455');
  assert.equal(maskMoneyInput('45.5', false), '455');
});
