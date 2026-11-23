#!/usr/bin/env node
/**
 * 一鍵更新估時模型：吃新明細 → 重建模型 → 印出變化。
 *
 * 為什麼要這支：明細是每兩週一份，模型（金額帶 P80、店家係數）要跟著更新，
 * 但先前要手動跑兩支腳本、還要自己比對數字。這支把三步串起來並輸出「改了什麼」。
 *
 * 用法：
 *   node tools/update-model.mjs               # 用預設資料夾
 *   node tools/update-model.mjs --dir "D:\明細"  # 指定資料夾
 *
 * 注意：只讀 PDF、只寫 data/payslip-library.json 與 src/.../estimate-model.ts，不動 App。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const DEFAULT_DIR = 'G:\\我的雲端硬碟\\接單輔助程式\\資料庫\\明細';
const args = process.argv.slice(2);
const dirIndex = args.indexOf('--dir');
const sourceDir = dirIndex >= 0 ? args[dirIndex + 1] : DEFAULT_DIR;
const node = process.execPath;

const run = (script, extra = []) => {
  const output = execFileSync(node, [script, ...extra], { encoding: 'utf8' });
  process.stdout.write(output);
  return output;
};

const readModel = () => {
  const file = path.resolve('data/payslip-library.json');
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
};

const before = readModel();
console.log(`== 1/2 解析明細（${sourceDir}）==`);
run(path.resolve('tools/payslip-library.mjs'), ['--dir', sourceDir, '--out', 'data/payslip-library.json']);
console.log('== 2/2 重建估時模型 ==');
run(path.resolve('tools/emit-estimate-model.mjs'));

const after = readModel();
if (!before || !after) {
  console.log('（第一次產生，沒有可比對的舊資料）');
  process.exit(0);
}

const summary = (lib) => ({
  orders: lib.totals?.orders ?? 0,
  docs: (lib.documents ?? []).length,
  stores: lib.totals?.stores ?? 0,
  bands: (lib.feeBands ?? []).map((band) => `${band.label}:P80=${band.p80ActualMinutes ?? band.avgActualMinutes ?? '?'}`),
});

const changed = (prev, next) => prev !== next;

const prev = summary(before);
const next = summary(after);
console.log('\n== 差異 ==');
console.log(`  訂單：${prev.orders} → ${next.orders}${changed(prev.orders, next.orders) ? '  ← 有變化' : ''}`);
console.log(`  期數：${prev.docs} → ${next.docs}${changed(prev.docs, next.docs) ? '  ← 有變化' : ''}`);
console.log(`  店家：${prev.stores} → ${next.stores}${changed(prev.stores, next.stores) ? '  ← 有變化' : ''}`);
for (let i = 0; i < Math.max(prev.bands.length, next.bands.length); i += 1) {
  const a = prev.bands[i] ?? '（新增）';
  const b = next.bands[i] ?? '（移除）';
  if (changed(a, b)) console.log(`  金額帶 ${a} → ${b}  ← 有變化`);
}
console.log('\n完成：模型已更新（App 需重新 build 才會帶到 HUD）。');
