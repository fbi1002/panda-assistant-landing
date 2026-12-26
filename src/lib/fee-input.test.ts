import assert from 'node:assert/strict';
import test from 'node:test';
import {
  feeToCentsInput,
  formatFeeInputHint,
  parseFeeInput,
} from '@/features/delivery/main/lib/fee-input';

test('報酬輸入無論位數都將末兩位視為分', () => {
  assert.equal(parseFeeInput('4'), 0.04);
  assert.equal(parseFeeInput('45'), 0.45);
  assert.equal(parseFeeInput('450'), 4.5);
  assert.equal(parseFeeInput('4500'), 45);
  assert.equal(parseFeeInput('12355'), 123.55);
  assert.equal(parseFeeInput('123456'), 1234.56);
});

test('輸入含小數點或符號時仍固定將最後兩個數字視為分', () => {
  assert.equal(parseFeeInput('45.5'), 4.55);
  assert.equal(parseFeeInput('45.50'), 45.5);
  assert.equal(parseFeeInput('53.09'), 53.09);
  assert.equal(parseFeeInput('12.355'), 123.55);
});

test('清掉非數字字元（空白、逗號、貨幣符號）', () => {
  assert.equal(parseFeeInput(' $1,234 '), 12.34);
  assert.equal(parseFeeInput('1 2 3'), 1.23);
  assert.equal(parseFeeInput(''), 0);
  assert.equal(parseFeeInput('abc'), 0);
});

test('提示文字：有金額才有內容', () => {
  assert.equal(formatFeeInputHint(45), '= $45.00');
  assert.equal(formatFeeInputHint(100.5), '= $100.50');
  assert.equal(formatFeeInputHint(0), '');
});

test('預填：開啟分為單位時換成以分表示', () => {
  assert.equal(feeToCentsInput(45), '4500');
  assert.equal(feeToCentsInput(100.5), '10050');
  assert.equal(feeToCentsInput(0), '');
});


test('feeToCentsInput 十進位半入：1.005 → 101（回歸：二進位 100.4999 誤判）', () => {
  assert.equal(feeToCentsInput(1.005), '101');
  assert.equal(feeToCentsInput(0.005), '1');
});
