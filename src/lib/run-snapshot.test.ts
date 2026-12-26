/**
 * 快照時間還原的迴歸測試。
 * 案例取自實機觀察：隔約 3 小時再開 App，工時被算成 191 分。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveRestoredRunTiming,
  resolveSavedElapsedSeconds,
  shiftStartTimeForResume,
} from '../features/delivery/main/lib/run-snapshot';

const HOUR = 3600 * 1000;

test('關閉期間不計入工時：隔 3 小時再開，仍只有原本的 300 秒', () => {
  const startTime = 1000 * 1000; // 任意基準
  const savedAt = startTime + 300 * 1000; // 跑了 300 秒存檔
  const now = savedAt + 3 * HOUR; // 三小時後才開 App

  const timing = resolveRestoredRunTiming({ startTime, savedAt }, now, 36 * HOUR);
  assert.equal(timing.elapsedSeconds, 300);
  assert.equal(timing.ageMs, 3 * HOUR);
  assert.equal(timing.expired, false);
  // 恢復後「現在 − startTime」必須剛好等於 300 秒，而不是 3 小時 300 秒
  assert.equal((now - timing.startTime) / 1000, 300);
});

test('新式快照直接採用 elapsedSeconds', () => {
  const now = 5_000_000;
  const timing = resolveRestoredRunTiming({ startTime: 0, savedAt: now, elapsedSeconds: 42 }, now, HOUR);
  assert.equal(timing.elapsedSeconds, 42);
  assert.equal((now - timing.startTime) / 1000, 42);
});

test('超過最大停放時間視為過期', () => {
  const startTime = 0;
  const savedAt = 1_000_000;
  const now = savedAt + 40 * HOUR;
  const timing = resolveRestoredRunTiming({ startTime, savedAt }, now, 36 * HOUR);
  assert.equal(timing.expired, true);
});

test('舊資料缺欄位時安全退化為 0 秒', () => {
  assert.equal(resolveSavedElapsedSeconds({ startTime: 0, savedAt: 0 }), 0);
  assert.equal(resolveSavedElapsedSeconds({ startTime: 500, savedAt: 100 }), 0);
  const timing = resolveRestoredRunTiming({ startTime: 0, savedAt: 0 }, 777_000, 1000);
  assert.equal(timing.elapsedSeconds, 0);
  assert.equal(timing.startTime, 777_000);
  assert.equal(timing.expired, false);
});

test('shiftStartTimeForResume 與 resolveRestoredRunTiming 一致', () => {
  const now = 9_000_000;
  const snapshot = { startTime: 8_000_000, savedAt: 8_000_000 + 120_000 };
  assert.equal(shiftStartTimeForResume(snapshot, now), resolveRestoredRunTiming(snapshot, now, 0).startTime);
  assert.equal((now - shiftStartTimeForResume(snapshot, now)) / 1000, 120);
});


test('now=NaN 時還原不傳染 NaN（回歸：Math.max(0, NaN) 會傳染）', () => {
  const r = resolveRestoredRunTiming({ startTime: 1000, savedAt: 2000, elapsedSeconds: 60 }, NaN, 1000);
  assert.equal(Number.isFinite(r.startTime), true);
  assert.equal(Number.isFinite(r.ageMs), true);
  assert.equal(r.elapsedSeconds, 60);
});
