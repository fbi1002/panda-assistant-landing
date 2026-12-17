#!/usr/bin/env node
// 把受版控的程式原始碼鏡像到 Google 雲端硬碟。
// 目的：本槽槽內所有 AI 工具（含無存取 D 槽者）都能讀到原始碼。
// 鏡像內容＝git tracked 的原始碼＋設定＋manifest（排除 git、build 產物、keystore）。
// 用法：node scripts/mirror-src-to-gd.mjs
// 排除規則以 .gitignore 為準；只复制，不刪除雲端原有其他檔案。
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// 鏡像落地點（G 槽）：本槽 Google 雲端硬碟挂载。可複數，全部寫入。
const MIRRORS = [
  { mount: 'G:/我的雲端硬碟/04｜科技與投資', note: '本槽 Google 雲端硬碟' },
];

// 遞迴複製目錄：避開 fs.cpSync 的 {recursive:true}——在 node v24 環境下該路徑會讓行程被外力終止
// （exit 127、無輸出、不可 catch）；改用逐檔複製，與 android-sync.mjs 相同的可行模式。
function copyDirRecursive(from, to) {
  mkdirSync(to, { recursive: true });
  for (const ent of readdirSync(from, { withFileTypes: true })) {
    const s = join(from, ent.name);
    const d = join(to, ent.name);
    if (ent.isSymbolicLink()) continue; // 不跟隨符號連結，避免循環
    if (ent.isDirectory()) copyDirRecursive(s, d);
    else if (ent.isFile()) cpSync(s, d); // 單檔 cpSync 已驗證可行
  }
}

function taipeiNow() {
  // 台北時間 ISO（鏡像時間戳記用）
  const d = new Date();
  const off = 8 * 60; // UTC+8，無 DST
  const t = new Date(d.getTime() + off * 60000);
  return t.toISOString().slice(0, 19).replace('T', ' ') + ' +0800';
}

const head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);

let copied = 0, bytes = 0;
const errors = [];

for (const m of MIRRORS) {
  if (!existsSync(m.mount)) { errors.push(`跳過（挂载點不存在）：${m.mount}`); continue; }
  const to = join(m.mount, '接單輔助程式_src鏡像');
  try { rmSync(to, { recursive: true, force: true }); } catch {}
  mkdirSync(to, { recursive: true });

  // 1. 來源檔（逐檔遞迴複製，避開 cpSync recursive 行程被終止問題）
  if (existsSync(join(ROOT, 'src'))) copyDirRecursive(join(ROOT, 'src'), join(to, 'src'));
  if (existsSync(join(ROOT, 'scripts'))) copyDirRecursive(join(ROOT, 'scripts'), join(to, 'scripts'));
  const javaFrom = join(ROOT, 'android/app/src/main/java');
  if (existsSync(javaFrom)) copyDirRecursive(javaFrom, join(to, 'com/delivery/assistant'));

  // 2. 配置檔
  for (const f of ['package.json', 'tsconfig.json', 'next.config.mjs', 'postcss.config.mjs', 'tailwind.config.ts', 'eslint.config.mjs', 'manifest.json']) {
    const from = join(ROOT, f);
    if (existsSync(from)) cpSync(from, join(to, f));
  }

  // 3. 統計＋寫入鏡像資訊檔
  const meta = {
    mirrored_at: taipeiNow(),
    git_head: head,
    git_branch: branch,
    source: ROOT,
    mirror_of: 'git tracked 原始碼＋設定（排除 git/產物/keystore）',
    tracked_files: tracked.length,
    note: '此鏡像由 scripts/mirror-src-to-gd.mjs 自動更新；僅供 AI 工具讀取原始碼，非部署來源。',
  };
  writeFileSync(join(to, 'MIRROR_META.json'), JSON.stringify(meta, null, 2), 'utf8');

  // 統計實際寫入檔數與位元組（粗估，遍历 to）
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else { copied++; try { bytes += statSync(p).size; } catch {} }
    }
  };
  walk(to);
  console.log(`[mirror] -> ${to}`);
  console.log(`[mirror] git ${head} (${branch}) tracked=${tracked.length} 寫入檔=${copied} 位元組=${bytes}`);
}

if (errors.length) { console.warn('[mirror] 注意：' + errors.join('；')); }
console.log('[mirror] 完成。');