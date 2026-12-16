#!/usr/bin/env node
/**
 * 把 `out/`（Next.js 靜態輸出）同步進 Android assets，並在 HTML 注入原生橋接墊片。
 *
 * 為什麼要注入：`native-bridge.js` 必須在 React bundle 之前執行，否則
 * `native-plugins.ts` 在首次 render 時還看不到 `window.Capacitor`。
 * 直接改 `out/` 會在下次 `next build` 被覆蓋，所以注入只發生在這裡。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'out');
const ASSETS_DIR = path.join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'public');
const BRIDGE_TAG = '<script src="/native-bridge.js"></script>';

if (!fs.existsSync(OUT_DIR)) {
  console.error(`[android-sync] out/ 不存在，請先執行 npm run build`);
  process.exit(1);
}

fs.mkdirSync(ASSETS_DIR, { recursive: true });

let copied = 0;
const walk = (source, target) => {
  fs.mkdirSync(target, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    // native-bridge.js 由 android 專案自己維護，不被 out/ 覆蓋。
    if (entry.name === 'native-bridge.js') continue;
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (entry.isDirectory()) {
      walk(from, to);
    } else {
      fs.copyFileSync(from, to);
      copied += 1;
    }
  }
};
walk(OUT_DIR, ASSETS_DIR);

// 清除 out/ 已不存在的舊檔（保留 native-bridge.js）
const prune = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const absolute = path.join(dir, entry.name);
    const relative = path.relative(ASSETS_DIR, absolute);
    if (relative === 'native-bridge.js') continue;
    const source = path.join(OUT_DIR, relative);
    if (!fs.existsSync(source)) {
      if (entry.isDirectory()) {
        prune(absolute);
        if (fs.readdirSync(absolute).length === 0) fs.rmdirSync(absolute);
      } else {
        fs.unlinkSync(absolute);
      }
    } else if (entry.isDirectory()) {
      prune(absolute);
    }
  }
};
prune(ASSETS_DIR);

let injected = 0;
for (const file of ['index.html', '404.html']) {
  const target = path.join(ASSETS_DIR, file);
  if (!fs.existsSync(target)) continue;
  let html = fs.readFileSync(target, 'utf8');
  if (html.includes('native-bridge.js')) continue;
  html = html.replace(/<head>/i, `<head>${BRIDGE_TAG}`);
  fs.writeFileSync(target, html, 'utf8');
  injected += 1;
}

// 防呆驗證：兩份 HTML 都必須已注入 native-bridge.js，缺一即失敗（V1.2.1.25 教訓：
// HUD 完全不見的主因就是 assets 內的 HTML 沒有這支 script）。
for (const file of ['index.html', '404.html']) {
  const target = path.join(ASSETS_DIR, file);
  if (!fs.existsSync(target)) {
    console.error(`[android-sync][FAIL] 缺少 ${file}，無法確認 native-bridge.js 注入`);
    process.exit(1);
  }
  if (!fs.readFileSync(target, 'utf8').includes('native-bridge.js')) {
    console.error(`[android-sync][FAIL] ${file} 未包含 native-bridge.js，同步中止`);
    process.exit(1);
  }
}

console.log(`[android-sync] 複製 ${copied} 個檔案，注入 bridge 到 ${injected} 個 HTML，輸出 ${ASSETS_DIR}`);
console.log('[android-sync] 防呆驗證通過：index.html 與 404.html 均已注入 native-bridge.js');
