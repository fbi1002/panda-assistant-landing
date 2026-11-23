#!/usr/bin/env node
/**
 * 由 data/payslip-library.json 產生「估時模型」TypeScript 模組。
 *
 * 為什麼要產生而不是每天重算：
 * 估算需要「過去 4 期明細」統計出來的店家係數（實際 ÷ 預估）與金額帶表。
 * 這些數字要能進版本控制、且每次更新明細時可重跑，所以做成產生器。
 *
 * 統計處理（重點）：
 * - 貝氏收縮：ratio' = (n × ratio + K × 1) / (n + K)，K = 5。
 *   兩三筆資料的店不會被當成「慢 2.5 倍」，避免估時爆走。
 * - 只收錄 n >= 3 的店；係數限制在 [0.6, 2.0]。
 *
 * 用法：node tools/emit-estimate-model.mjs
 *       （先跑 node tools/payslip-library.mjs --dir <資料夾> 產生 JSON）
 */
import fs from 'node:fs';
import path from 'node:path';

const K = 5;
const MIN_ORDERS = 3;
const CLAMP = [0.6, 2.0];

const src = path.resolve('data/payslip-library.json');
if (!fs.existsSync(src)) {
  console.error('找不到 data/payslip-library.json，先跑 payslip-library.mjs');
  process.exit(2);
}
const lib = JSON.parse(fs.readFileSync(src, 'utf8'));

const clamp = (value, [lo, hi]) => Math.min(hi, Math.max(lo, value));

const bands = lib.feeBands.map((band, index) => ({
  label: band.label,
  minFee: band.minFee,
  maxFee: band.maxFee,
  minutes: band.avgEstMinutes,
  median: band.medianEstMinutes,
  orders: band.orders,
  orders: band.orders,
  // P80：八成訂單的實際分鐘（保守估時用）
  p80: band.p80ActualMinutes ?? band.avgActualMinutes ?? band.avgEstMinutes,
  p90: band.p90ActualMinutes ?? band.p80ActualMinutes ?? band.avgEstMinutes,
}));

const stores = lib.stores
  .filter((store) => store.orders >= MIN_ORDERS)
  .map((store) => {
    const shrunk = (store.orders * store.timeRatio + K * 1) / (store.orders + K);
    return {
      prefix: store.prefix,
      orders: store.orders,
      rawRatio: store.timeRatio,
      ratio: Number(clamp(shrunk, CLAMP).toFixed(2)),
      extraMinutes: store.extraMinutesPerOrder,
    };
  })
  .sort((a, b) => b.orders - a.orders || b.ratio - a.ratio);

const chipStores = stores.slice(0, 8).map((store) => store.prefix);

const header = `/**
 * 由 tools/emit-estimate-model.mjs 自動產生，請勿手改。
 * 來源：${lib.totals.orders} 筆報酬明細（${lib.documents.map((doc) => doc.period).join('、')}）
 * 店家 ${lib.totals.stores} 家；收錄 ${stores.length} 家（樣本 ≥ ${MIN_ORDERS} 筆、貝氏收縮 K=${K}）
 * 產生時間：${new Date().toISOString()}
 */

/** 金額帶 → 平台平均估時（僅作顯示與參考，實際估時以費率推導為主）。 */
export const FEE_BAND_TABLE: ReadonlyArray<{ label: string; minFee: number; maxFee: number; minutes: number; median: number; orders: number; p80: number; p90: number }> = ${JSON.stringify(
  bands.map(({ label, minFee, maxFee, minutes, median, orders, p80, p90 }) => ({ label, minFee, maxFee, minutes, median, orders, p80, p90 })),
  null,
  2,
)} as const;

/**
 * 店家時間係數（實際 ÷ 預估，已貝氏收縮到 1.0）。
 * > 1 表示這家店比平台估時慢（拖餐或距離遠），< 1 表示比預期快。
 */
export const STORE_TIME_RATIO: Readonly<Record<string, { ratio: number; orders: number; extraMinutes: number }>> = ${JSON.stringify(
  Object.fromEntries(stores.map((store) => [store.prefix, { ratio: store.ratio, orders: store.orders, extraMinutes: store.extraMinutes }])),
  null,
  2,
)} as const;

/** 加單面板的常用店快捷（依樣本數排序）。 */
export const COMMON_STORES: ReadonlyArray<string> = ${JSON.stringify(chipStores)};

/** 收縮強度與收錄門檻（顯示說明用）。 */
export const ESTIMATE_MODEL_META = { shrinkageK: ${K}, minOrders: ${MIN_ORDERS}, orders: ${lib.totals.orders}, stores: ${lib.totals.stores}, periods: ${JSON.stringify(lib.documents.map((doc) => doc.period))}, generatedAt: "${new Date().toISOString()}" } as const;
`;

const out = path.resolve('src/features/delivery/main/lib/estimate-model.ts');
fs.writeFileSync(out, header, 'utf8');
console.log(`已寫入 ${out}（${stores.length} 家店、常用店 ${chipStores.join('/')}）`);