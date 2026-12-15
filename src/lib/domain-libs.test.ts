import test from 'node:test';
import assert from 'node:assert/strict';

import {
  HUALIEN_ADDON_RISK_FEE,
  HUALIEN_FIXED_FEE,
  calcBaseCost,
  calcMinExpectedFee,
  evaluateOffer,
  resolveOrderType,
  splitMinutesAcrossOrders,
} from '@/features/delivery/main/lib/offer-evaluation';
import {
  calcVehicleVariableCostPerKm,
  createDefaultVehicle,
  formatDurationText,
  getVehicleDisplayName,
  resolveVehicleSelection,
  toMonthKeyFromDateKey,
} from '@/features/delivery/main/lib/settings-utils';
import {
  buildHistoryCsv,
  normalizeDigitChars,
  normalizeMoneyInputDisplay,
  parseHudAddOnPayload,
  resolveAddOnModalDefaults,
  splitFeeAcrossOrders,
  toCsvCell,
} from '@/features/delivery/main/lib/run-utils';
import {
  NET_PER_KM_MIN_DISTANCE_KM,
  NET_PER_KM_MIN_ELAPSED_SECONDS,
  calcNetPerKm,
  calcTakeRatePercent,
  calcDynamicHourlyRate,
} from '@/features/delivery/main/lib/metrics';
import {
  HUD_SIMPLE_DIAMETER_DP,
  calcHudLayout,
  clampHudSizePercent,
  hudSizePercentToSliderValue,
  normalizeHudAutoSimpleSeconds,
  sliderValueToHudSizePercent,
} from '@/features/delivery/main/lib/hud-layout';
import type { Run } from '@/features/delivery/main/types';
import { RATE_RULES_LEGACY } from '@/features/delivery/main/lib/rate-rules';

const close = (actual: number, expected: number, epsilon = 1e-6) =>
  assert.ok(Math.abs(actual - expected) < epsilon, `expected ${expected}, got ${actual}`);

test('offer-evaluation：固定費與基本成本對齊說明書 §6.2', () => {
  assert.equal(HUALIEN_FIXED_FEE, 10);
  assert.equal(HUALIEN_ADDON_RISK_FEE, 33);
  assert.equal(calcBaseCost('single', 1), 23.03);
  assert.equal(calcBaseCost('addon', 2), 14.81 * 2);
  close(calcBaseCost('stack', 3), 23.03 + 14.81 * 2);
});

test('offer-evaluation：訂單型態推導與底線總額', () => {
  assert.equal(resolveOrderType(1), 'single');
  assert.equal(resolveOrderType(2), 'stack');
  assert.equal(resolveOrderType(3, 'addon'), 'addon');
  close(calcMinExpectedFee(1, 1, 'single'), 33.03);
  close(calcMinExpectedFee(2, 2, 'stack'), 10 + (23.03 + 14.81) * 2);
});

test('offer-evaluation：單筆評估的完整數值鏈（legacy 距離模型）', () => {
  const result = evaluateOffer({
    totalFee: 105,
    minutes: 20,
    orderCount: 1,
    multiplier: 1,
    variableCostPerKm: 2,
  }, RATE_RULES_LEGACY);
  const hiddenDistanceFee = 95 - 23.03;
  const estimatedKm = hiddenDistanceFee / 10 + 1.5;
  const tripCost = estimatedKm * 2;
  close(result.variableFee, 95);
  close(result.unscaledFee, 95);
  close(result.hiddenDistanceFee, hiddenDistanceFee);
  close(result.estimatedKm, estimatedKm);
  close(result.tripCost, tripCost);
  // netProfit 現在以「保底後報酬 − 成本」計算並四捨五入到分
  close(result.netProfit, Math.round((105 - tripCost) * 100) / 100, 1e-9);
  close(result.minuteYield, 5.25);
  assert.equal(result.level, 'good');
  assert.equal(result.highRiskAddon, false);
  assert.equal(result.lowFeeWarning, false);
});

test('專法模式不再用里程：距離與成本歸零、淨利等於報酬', () => {
  const platform = evaluateOffer({
    totalFee: 105,
    minutes: 20,
    orderCount: 1,
    multiplier: 1,
    variableCostPerKm: 2,
  });
  assert.equal(platform.model, 'platform');
  assert.equal(platform.hiddenDistanceFee, 0);
  assert.equal(platform.estimatedKm, 0);
  assert.equal(platform.tripCost, 0);
  assert.equal(platform.netProfit, 105); // 報酬不再扣里程成本
  assert.equal(platform.minuteYield, 5.25);
});

test('offer-evaluation：分鐘收益分級門檻（>4.5 優質、<3.0 不建議）', () => {
  // 用 legacy 規則驗「說明書 §6.5 的純分鐘收益分級」，
  // 專法規則會先套 45 元保底，門檻測試會被保底拉高（另見 rate-rules.test.ts）。
  const base = { orderCount: 1, multiplier: 1, variableCostPerKm: 1 };
  const legacy = RATE_RULES_LEGACY;
  assert.equal(evaluateOffer({ ...base, totalFee: 100, minutes: 10 }, legacy).level, 'good');
  assert.equal(evaluateOffer({ ...base, totalFee: 40, minutes: 10 }, legacy).level, 'consider');
  assert.equal(evaluateOffer({ ...base, totalFee: 20, minutes: 10 }, legacy).level, 'reject');
  assert.equal(evaluateOffer({ ...base, totalFee: 0, minutes: 10 }, legacy).level, 'neutral');
});

test('offer-evaluation：夾單高風險條件（總額 <= 33 或隱藏里程費 <= 2）', () => {
  const riskyByTotal = evaluateOffer({
    totalFee: 30,
    minutes: 15,
    orderCount: 2,
    orderType: 'addon',
    multiplier: 1,
    variableCostPerKm: 1,
    bottomLineAlertEnabled: true,
  });
  assert.equal(riskyByTotal.highRiskAddon, true);
  assert.equal(riskyByTotal.level, 'reject');
  assert.equal(riskyByTotal.lowFeeWarning, true);

  const safeAddon = evaluateOffer({
    totalFee: 120,
    minutes: 15,
    orderCount: 2,
    orderType: 'addon',
    multiplier: 1,
    variableCostPerKm: 1,
    bottomLineAlertEnabled: true,
  });
  assert.equal(safeAddon.highRiskAddon, false);
  assert.equal(safeAddon.lowFeeWarning, false);
});

test('offer-evaluation：疊單分鐘拆解總和守恆', () => {
  const split = splitMinutesAcrossOrders(30, 3, 10);
  assert.deepEqual(split, [10, 10, 10]);
  assert.equal(
    split.reduce((sum, value) => sum + value, 0),
    30
  );
});

test('settings-utils：每公里成本依動力模式計算', () => {
  const gas = createDefaultVehicle('vehicle1', 'gas', '光陽', 'GP125');
  close(calcVehicleVariableCostPerKm(gas), 30 / 35 + 1.5);

  const evFlat = createDefaultVehicle('vehicle2', 'ev_flat', 'gogoro', 'viva');
  close(calcVehicleVariableCostPerKm(evFlat), 0.6);

  const evMetered = createDefaultVehicle('vehicle2', 'ev_metered', 'gogoro', '2');
  close(calcVehicleVariableCostPerKm(evMetered), 1.5 + 0.6);

  assert.equal(calcVehicleVariableCostPerKm(null), 0);
});

test('新安裝預設光陽 GP 125，MIG9 月費與每公里成本分開', () => {
  const { vehicles, activeVehicleId } = resolveVehicleSelection();
  assert.equal(activeVehicleId, 'vehicle1');
  assert.equal(getVehicleDisplayName(vehicles[0]), '光陽 GP 125');
  close(calcVehicleVariableCostPerKm(vehicles[0]), 30 / 35 + 1.5);
  assert.equal(getVehicleDisplayName(vehicles[1]), 'Ionex MIG9');
  assert.equal(vehicles[1].monthlyFixedCost, 498);
  close(calcVehicleVariableCostPerKm(vehicles[1]), 0.6);
});

test('新增 MIG9 車種時保留現有選擇，並遷移舊的預設選擇到 GP 125', () => {
  const stock = createDefaultVehicle('vehicle1', 'gas', '光陽', 'GP 125');
  const backup = createDefaultVehicle('vehicle2', 'ev_metered', 'Gogoro', 'VIVA');
  const legacyVehicles = [stock, backup];
  const upgraded = resolveVehicleSelection(legacyVehicles, stock.id);
  assert.equal(upgraded.activeVehicleId, stock.id);
  assert.deepEqual(upgraded.vehicles.slice(0, 2), legacyVehicles);
  assert.equal(upgraded.vehicles[2].id, 'ionex-mig9');
  assert.equal(resolveVehicleSelection(legacyVehicles, stock.id, true).activeVehicleId, stock.id);
  assert.equal(resolveVehicleSelection(legacyVehicles, backup.id).activeVehicleId, backup.id);

  const edited = { ...stock, gasPricePerL: 32 };
  assert.equal(resolveVehicleSelection([edited, backup], edited.id).activeVehicleId, edited.id);
  const ionex = upgraded.vehicles[2];
  assert.equal(resolveVehicleSelection([ionex, stock, backup], ionex.id).activeVehicleId, stock.id);
  const customizedIonex = { ...ionex, monthlyFixedCost: 520 };
  assert.equal(
    resolveVehicleSelection([customizedIonex, stock, backup], customizedIonex.id).activeVehicleId,
    customizedIonex.id
  );
  assert.equal(
    resolveVehicleSelection([ionex, stock, backup], ionex.id, true).activeVehicleId,
    ionex.id
  );
  assert.equal(resolveVehicleSelection([ionex], ionex.id).vehicles[0].id, 'vehicle1');
});

test('settings-utils：顯示名稱與時長格式', () => {
  const vehicle = createDefaultVehicle('vehicle1', 'ev_flat', '預設車輛', '預設');
  assert.equal(vehicle.name, '預設車輛 預設');
  assert.equal(getVehicleDisplayName(vehicle), '預設車輛 預設');
  assert.equal(getVehicleDisplayName(null), '未設定');

  assert.equal(formatDurationText(0), '0分');
  assert.equal(formatDurationText(-5), '0分');
  assert.equal(formatDurationText(45), '45秒');
  assert.equal(formatDurationText(90), '1分30秒');
  assert.equal(formatDurationText(600), '10分');
  assert.equal(formatDurationText(3700), '1小時1分');
});

test('settings-utils：月份 key 與日期 key', () => {
  assert.equal(toMonthKeyFromDateKey('2026-11-15'), '2026-11');
  assert.equal(toMonthKeyFromDateKey(''), '');
  assert.equal(toMonthKeyFromDateKey('2026'), '');
});

test('run-utils：CSV 儲存格一律加引號並轉義', () => {
  assert.equal(toCsvCell('abc'), '"abc"');
  assert.equal(toCsvCell('a"b'), '"a""b"');
  assert.equal(toCsvCell(null), '""');
  assert.equal(toCsvCell(12.5), '"12.5"');
});

test('run-utils：CSV 公式注入前置單引號（數值與負數不受影響）', () => {
  assert.equal(toCsvCell('=1+1'), '"\'=1+1"');
  assert.equal(toCsvCell('+886'), '"\'+886"');
  assert.equal(toCsvCell('@SUM(A1)'), '"\'@SUM(A1)"');
  assert.equal(toCsvCell('-2+3'), '"\'-2+3"');
  assert.equal(toCsvCell('-12.5'), '"-12.5"');
});

test('run-utils：全形數字正規化', () => {
  assert.equal(normalizeDigitChars('１２３'), '123');
  assert.equal(normalizeDigitChars('a１b'), 'a1b');
});

test('run-utils：金額輸入直接以「元」計（45→45.00、45.50→45.50）', () => {
  assert.equal(normalizeMoneyInputDisplay('45'), '45');
  assert.equal(normalizeMoneyInputDisplay('45.5'), '45.5');
  assert.equal(normalizeMoneyInputDisplay('45.50'), '45.50');
  assert.equal(normalizeMoneyInputDisplay('10500'), '10500');
  assert.equal(normalizeMoneyInputDisplay('１２３'), '123');
  assert.equal(normalizeMoneyInputDisplay('.5'), '0.5');
  assert.equal(normalizeMoneyInputDisplay('0'), '0');
  assert.equal(normalizeMoneyInputDisplay(''), '');
  assert.equal(normalizeMoneyInputDisplay('abc'), '');
  // 小數最多兩位、整數最多六位
  assert.equal(normalizeMoneyInputDisplay('45.678'), '45.67');
  assert.equal(normalizeMoneyInputDisplay('1234567'), '123456');
});

test('run-utils：HUD 夾單 payload 解析與 modal 預設值', () => {
  assert.deepEqual(parseHudAddOnPayload('105.00|2'), { fee: '105.00', count: 2 });
  assert.equal(parseHudAddOnPayload('0|2'), null);
  assert.equal(parseHudAddOnPayload(''), null);
  assert.equal(parseHudAddOnPayload(null), null);
  assert.equal(parseHudAddOnPayload('105.00'), null);

  assert.deepEqual(resolveAddOnModalDefaults({ payload: '88.50|3' }), {
    feeInput: '88.50',
    count: 3,
    source: 'hud',
  });
  assert.deepEqual(resolveAddOnModalDefaults({ fallbackFeeInput: ' 50 ', fallbackCount: 9 }), {
    feeInput: '50',
    count: 3,
    source: 'fallback',
  });
});

test('run-utils：金額拆分後總和守恆（以分為單位）', () => {
  const parts = splitFeeAcrossOrders(100, 3);
  assert.equal(parts.length, 3);
  close(parts.reduce((sum, value) => sum + value, 0), 100, 1e-9);
  assert.deepEqual(splitFeeAcrossOrders(10.01, 2), [5.01, 5]);
});

test('run-utils：戰績 CSV 具備 22 欄（含逐單對帳與時間戳）與 breakdown 展開', () => {
  const run: Run = {
    id: '2026-11-15T10:00:00.000Z',
    time: '18:00',
    fee: 300,
    duration: 1800,
    estimatedDuration: 1800,
    estKm: 8,
    distanceKm: 5.5,
    distanceSource: 'gps',
    vehicleId: 'vehicle1',
    variableCostPerKm: 1.5,
    variableCostTotal: 8.25,
    netProfit: 291.75,
    orderCount: 2,
    cpm: 10,
    breakdown: [
      { fee: 200, duration: 900, cpm: 13.333333 },
      { fee: 100, duration: 900, cpm: 6.666666 },
    ],
  };
  const result = buildHistoryCsv([run]);
  assert.equal(result.rowCount, 2);
  assert.equal(result.expectedRowCount, 2);
  const lines = result.content.split('\n');
  assert.equal(lines[0].replace('\uFEFF', '').split(',').length, 22);
  assert.equal(lines.length, 3);
  assert.ok(result.fileName.startsWith('接單輔助程式_西元'));
  assert.ok(result.fileName.endsWith('_戰績匯出.csv'));
});

test('metrics：每公里淨利門檻（1 km / 180 秒）', () => {
  assert.equal(NET_PER_KM_MIN_DISTANCE_KM, 1);
  assert.equal(NET_PER_KM_MIN_ELAPSED_SECONDS, 180);

  assert.equal(
    calcNetPerKm({ totalFee: 100, distanceKm: 0.9, variableCostPerKm: 1, elapsedSeconds: 600 }),
    null
  );
  assert.equal(
    calcNetPerKm({ totalFee: 100, distanceKm: 5, variableCostPerKm: 1, elapsedSeconds: 60 }),
    null
  );
  close(
    calcNetPerKm({ totalFee: 100, distanceKm: 5, variableCostPerKm: 2, elapsedSeconds: 600 }) as number,
    18
  );
  // 未提供時間時不做時間門檻
  close(
    calcNetPerKm({ totalFee: 100, distanceKm: 5, variableCostPerKm: 2 }) as number,
    18
  );
});

test('metrics：接單率與動態時薪', () => {
  close(calcTakeRatePercent(3, 4), 75);
  assert.equal(calcTakeRatePercent(3, 0), 0);

  // 初期（<180 秒）用預估時薪：100 元 / 600 秒 → 600 元/時
  close(calcDynamicHourlyRate({ totalFee: 100, elapsedSeconds: 60, projectedTotalSeconds: 600 }), 600);
  // 超過混合窗口後貼近實測時薪：100 元 / 1800 秒 → 200 元/時
  const late = calcDynamicHourlyRate({
    totalFee: 100,
    elapsedSeconds: 1800,
    projectedTotalSeconds: 600,
  });
  close(late, 200, 1e-6);
});

test('hud-layout：精簡 HUD 為固定 72dp 正圓', () => {
  const result = calcHudLayout({
    safeWidthPx: 1080,
    safeHeightPx: 2200,
    sizePercent: 100,
    mode: 'simple',
    lockDeviceAspect: true,
  });
  assert.equal(result.widthDp, HUD_SIMPLE_DIAMETER_DP);
  assert.equal(result.heightDp, HUD_SIMPLE_DIAMETER_DP);
  assert.equal(result.hudAspect, 1);
});

test('hud-layout：完整 HUD 為較寬矩形且受上下限約束', () => {
  const result = calcHudLayout({
    safeWidthPx: 1080,
    safeHeightPx: 2200,
    sizePercent: 100,
    mode: 'full',
    lockDeviceAspect: true,
  });
  assert.ok(result.hudAspect >= 1.32 && result.hudAspect <= 1.95, `aspect=${result.hudAspect}`);
  assert.ok(result.widthDp >= 140, `width=${result.widthDp}`);
  assert.ok(result.heightDp >= 96, `height=${result.heightDp}`);
  assert.ok(result.widthDp > result.heightDp, '完整 HUD 應該比高度寬');

  const larger = calcHudLayout({
    safeWidthPx: 1080,
    safeHeightPx: 2200,
    sizePercent: 112,
    mode: 'full',
    lockDeviceAspect: true,
  });
  assert.ok(larger.widthDp >= result.widthDp, '尺寸百分比越大寬度不應變小');
});

test('hud-layout：尺寸百分比與滑桿映射（50~112 ↔ 0~100）', () => {
  assert.equal(clampHudSizePercent(10), 50);
  assert.equal(clampHudSizePercent(200), 112);
  assert.equal(clampHudSizePercent(100), 100);

  assert.equal(hudSizePercentToSliderValue(50), 0);
  assert.equal(hudSizePercentToSliderValue(112), 100);
  assert.equal(sliderValueToHudSizePercent(0), 50);
  assert.equal(sliderValueToHudSizePercent(100), 112);

  assert.equal(normalizeHudAutoSimpleSeconds(20), 20);
  assert.equal(normalizeHudAutoSimpleSeconds(15), 0);
  assert.equal(normalizeHudAutoSimpleSeconds('30'), 30);
});
