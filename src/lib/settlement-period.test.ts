import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getSettlementDateRange,
  shiftSettlementAnchorDate,
} from '../features/delivery/main/lib/settlement-period';

test('週結算以週一為起始，並涵蓋週日', () => {
  assert.deepEqual(getSettlementDateRange('week', '2026-12-09'), {
    startDate: '2026-12-07',
    endDate: '2026-12-13',
  });
  assert.deepEqual(getSettlementDateRange('week', '2026-12-13'), {
    startDate: '2026-12-07',
    endDate: '2026-12-13',
  });
});

test('季度與年度範圍使用日曆邊界，並正確處理閏年', () => {
  assert.deepEqual(getSettlementDateRange('quarter', '2024-02-29'), {
    startDate: '2024-01-01',
    endDate: '2024-03-31',
  });
  assert.deepEqual(getSettlementDateRange('year', '2024-02-29'), {
    startDate: '2024-01-01',
    endDate: '2024-12-31',
  });
});

test('按期切換日期時會處理月底天數', () => {
  assert.equal(shiftSettlementAnchorDate('2026-03-31', 'month', -1), '2026-02-28');
  assert.equal(shiftSettlementAnchorDate('2024-03-31', 'month', -1), '2024-02-29');
  assert.equal(shiftSettlementAnchorDate('2026-01-01', 'quarter', -1), '2025-10-01');
});

test('無效日期不會產生統計區間', () => {
  assert.equal(getSettlementDateRange('day', '2026-02-30'), null);
});
