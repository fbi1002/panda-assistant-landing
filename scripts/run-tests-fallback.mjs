#!/usr/bin/env node
/**
 * 當 esbuild / tsx 不可用時的替代測試入口。
 *
 * 背景：本專案正式測試指令是 `npm run test:hud`（＝`tsx --test src/lib/*.test.ts`）。
 * 但 tsx 依賴 esbuild 的原生二進位；若它被鎖住（例如安裝中或防毒掃描，症狀為
 * `Error: spawn EBUSY`），`tsx --test` 會連測試檔都載入不了。此外 Windows PowerShell
 * 的執行原則若封鎖 `npx.ps1`，也無法用 `npx tsx`。
 *
 * 本腳本改用 Node 24 內建的 TypeScript type-stripping 直接執行測試，
 * 並用 `module.register()` 注入一個最小的 resolve hook，把
 *   - `@/...`（tsconfig paths 別名）→ `<repo>/src/...`
 *   - 相對路徑省略副檔名（moduleResolution: bundler 允許）→ 補 `.ts`
 * 解析掉。因此它不需要任何額外套件、不依賴 %TEMP%、可在 repo 內重現。
 *
 * 用法：
 *   node scripts/run-tests-fallback.mjs                # 跑 src/lib 下所有 *.test.ts
 *   node scripts/run-tests-fallback.mjs src/lib/a.test.ts  # 只跑指定檔案
 *
 * 注意：type-stripping 只做「去除型別」，**不做型別檢查**；
 * 型別檢查請用 `node node_modules/typescript/bin/tsc --noEmit`。
 */
import { register } from 'node:module';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcRoot = path.join(repoRoot, 'src').replace(/\\/g, '/');

// 以 data: URL 注入 loader，讓本腳本保持單檔、不需額外 loader 檔案。
const loaderSource = `
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SRC_ROOT = ${JSON.stringify(srcRoot)};

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const base = SRC_ROOT + '/' + specifier.slice(2);
    const candidates = [base + '.ts', base + '.tsx', base + '/index.ts', base + '/index.tsx', base];
    for (const candidate of candidates) {
      if (existsSync(candidate)) return nextResolve(pathToFileURL(candidate).href, context);
    }
    throw new Error('[run-tests-fallback] cannot resolve ' + specifier);
  }
  if (
    (specifier.startsWith('./') || specifier.startsWith('../')) &&
    !/\\.[A-Za-z0-9]+$/.test(specifier) &&
    (context.parentURL || '').startsWith('file:')
  ) {
    const parentDir = new URL('./', context.parentURL);
    for (const suffix of ['.ts', '.tsx', '/index.ts', '.mjs', '.js']) {
      const candidateUrl = new URL(specifier + suffix, parentDir).href;
      if (existsSync(new URL(candidateUrl))) return nextResolve(candidateUrl, context);
    }
  }
  return nextResolve(specifier, context);
}
`;

register(new URL(`data:text/javascript,${encodeURIComponent(loaderSource)}`));

const cliArgs = process.argv.slice(2);
const testFiles =
  cliArgs.length > 0
    ? cliArgs.map((arg) => path.resolve(repoRoot, arg))
    : readdirSync(path.join(repoRoot, 'src', 'lib'))
        .filter((name) => name.endsWith('.test.ts'))
        .sort()
        .map((name) => path.join(repoRoot, 'src', 'lib', name));

if (testFiles.length === 0) {
  console.error('[run-tests-fallback] 找不到任何 *.test.ts');
  process.exitCode = 1;
} else {
  console.log(`[run-tests-fallback] 共 ${testFiles.length} 個測試檔`);
  for (const file of testFiles) {
    if (!existsSync(file)) {
      console.error(`[run-tests-fallback] 檔案不存在：${file}`);
      process.exitCode = 1;
      continue;
    }
    await import(pathToFileURL(file).href);
  }
}
