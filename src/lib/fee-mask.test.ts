import assert from 'node:assert/strict';
import test from 'node:test';
import {
  displayToDigits,
  extractDigits,
  formatCentsDigits,
  maskMoneyInput,
} from '@/features/delivery/main/lib/fee-mask';

test('遮罩：邊打邊顯示，最後兩位是分', () => {
  assert.equal(maskMoneyInput('4'), '0.04');
  assert.equal(maskMoneyInput('45'), '0.45');
  assert.equal(maskMoneyInput('450'), '4.50');
  assert.equal(maskMoneyInput('4500'), '45.00');
  assert.equal(maskMoneyInput('12355'), '123.55');
  assert.equal(maskMoneyInput('10050'), '100.50');
  assert.equal(maskMoneyInput(''), '');
});

test('遮罩：輸入含小數點或符號也能收斂', () => {
  assert.equal(maskMoneyInput('45.00'), '45.00');
  assert.equal(maskMoneyInput('$ 123 , 55'), '123.55');
  assert.equal(extractDigits('0'), '0');
  assert.equal(extractDigits('00450'), '450');
});

test('逐字輸入時保留游標在尾端，末兩位仍固定為分', () => {
  let display = '';
  for (const digit of '12355') {
    display = maskMoneyInput(`${display}${digit}`);
  }
  assert.equal(display, '123.55');
});

test('顯示 ↔ 分：可來回轉換（再次編輯不會跳值）', () => {
  assert.equal(displayToDigits('45.00'), '4500');
  assert.equal(displayToDigits('100.50'), '10050');
  assert.equal(displayToDigits('0.04'), '4');
  assert.equal(formatCentsDigits(displayToDigits('100.50')), '100.50');
  assert.equal(formatCentsDigits(displayToDigits('0.04')), '0.04');
});
