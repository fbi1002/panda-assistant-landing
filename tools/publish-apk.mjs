#!/usr/bin/env node
/**
 * 發佈 APK：同時產生「帶日期版本」與固定名稱的 latest，並印出 sha256。
 *
 * 為什麼要固定名稱：
 * 每次版本都用「日期＋說明」命名，手機上要挑檔案很麻煩；
 * latest 這個名字永遠指向最新版，使用者只要記一個名字。
 *
 * 用法：
 *   node tools/publish-apk.mjs                       # 用預設資料夾
 *   node tools/publish-apk.mjs --tag "P0修正"         # 檔名帶說明
 *   node tools/publish-apk.mjs --dir "D:\目標資料夾"
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DEFAULT_DIR = 'G:\\我的雲端硬碟\\接單輔助程式\\1.3版\\20261122-目標元分版';
const DEFAULT_APK = 'android/app/build/outputs/apk/debug/app-debug.apk';
const BASE_NAME = '熊貓跑單輔助';
const VERSION = 'V1.2.1.12';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
};

const apk = path.resolve(arg('--apk', DEFAULT_APK));
const dir = arg('--dir', DEFAULT_DIR);
const tag = arg('--tag', '');

if (!fs.existsSync(apk)) {
  console.error(`找不到 APK：${apk}`);
  process.exit(2);
}
if (!fs.existsSync(dir)) {
  console.error(`找不到資料夾：${dir}`);
  process.exit(2);
}

const sha = crypto.createHash('sha256').update(fs.readFileSync(apk)).digest('hex').slice(0, 16).toUpperCase();
const sizeMb = (fs.statSync(apk).size / 1024 / 1024).toFixed(1);
const stamp = new Date().toLocaleDateString('sv-SE').replace(/-/g, '');
const datedName = `${BASE_NAME}-${VERSION}-${tag ? `${tag}-` : ''}${stamp}.apk`;
const latestName = `${BASE_NAME}-latest.apk`;

fs.copyFileSync(apk, path.join(dir, datedName));
fs.copyFileSync(apk, path.join(dir, latestName));

console.log(`來源：${apk}（${sizeMb} MB, sha ${sha}…）`);
console.log(`已寫入：${path.join(dir, datedName)}`);
console.log(`已更新：${path.join(dir, latestName)}  ← 手機固定抓這個`);
