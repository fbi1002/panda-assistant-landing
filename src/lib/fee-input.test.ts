import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CENTS_INPUT_MIN_DIGITS,
  feeToCentsInput,
  formatFeeInputHint,
  parseFeeInput,
} from '@/features/delivery/main/lib/fee-input';

test('分為單位：3 位以上末兩位視為分', () => {
  assert.equal(parseFeeInput('4500', true), 45);
  assert.equal(parseFeeInput('10050', true), 100.5);
  assert.equal(parseFeeInput('450', true), 4.5);
  assert.equal(parseFeeInput('123456', true), 1234.56);
  assert.equal(CENTS_INPUT_MIN_DIGITS, 3);
});

test('分為單位：1–2 位數視為元，避免打 45 變成 0.45 元', () => {
  assert.equal(parseFeeInput('45', true), 45);
  assert.equal(parseFeeInput('9', true), 9);
  assert.equal(parseFeeInput('0', true), 0);
});

test('含小數點時照一般小數解讀', () => {
  assert.equal(parseFeeInput('45.5', true), 45.5);
  assert.equal(parseFeeInput('45.50', true), 45.5);
  assert.equal(parseFeeInput('53.09', true), 53.09);
});

test('關閉分為單位時，數字就是元', () => {
  assert.equal(parseFeeInput('4500', false), 4500);
  assert.equal(parseFeeInput('45', false), 45);
});

test('清掉非數字字元（空白、逗號、貨幣符號）', () => {
  assert.equal(parseFeeInput(' $1,234 ', false), 1234);
  assert.equal(parseFeeInput('1 2 3', false), 123);
  assert.equal(parseFeeInput('', false), 0);
  assert.equal(parseFeeInput('abc', false), 0);
});

test('提示文字：有金額才有內容', () => {
  assert.equal(formatFeeInputHint(45), '= $45.00');
  assert.equal(formatFeeInputHint(100.5), '= $100.50');
  assert.equal(formatFeeInputHint(0), '');
});

test('預填：開啟分為單位時換成以分表示', () => {
  assert.equal(feeToCentsInput(45, true), '4500');
  assert.equal(feeToCentsInput(100.5, true), '10050');
  assert.equal(feeToCentsInput(45, false), '45');
  assert.equal(feeToCentsInput(0, true), '');
});
