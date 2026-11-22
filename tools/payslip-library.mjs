#!/usr/bin/env node
/**
 * 報酬明細資料庫解析器（唯讀輸入，輸出 JSON）
 *
 * 為什麼要這支：
 * 使用者提供的 foodpanda 報酬明細裡，訂單編號格式是「店家前綴-時段碼-隨機碼」（例：iyuy-2643-wmst），
 * 這代表我們不用 GPS 也能得到「同一家店」的資訊，用來做：
 *   1) 店家時間修正係數（實際完成 ÷ 預估時間）
 *   2) 金額帶 → 平均估時表（比固定 4.0833 反推更貼近實際）
 *   3) 同店相鄰（＝保證順路）的加單機會比例
 *
 * 用法：
 *   node tools/payslip-library.mjs --dir "G:\\我的雲端硬碟\\接單輔助程式\\資料庫\\明細" --out data/payslip-library.json
 *
 * 依賴：pdftotext（Git for Windows 內建，路徑見 PDFTOTEXT 常數）。
 * 重要：pdftotext 不要加 -layout（加了會讓標籤/數值上下錯開一行）。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const PDFTOTEXT = 'C:/Program Files/Git/mingw64/bin/pdftotext.exe';
const ROW_RE = /(\d{4}-\d{2}-\d{2})\s+([a-z0-9]{4})-(\d{4})-([a-z0-9]{4})\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/g;
const FEE_BANDS = [
  [45, 45.01, '45 元（地板）'],
  [45.01, 60, '46–60'],
  [60, 80, '60–80'],
  [80, 100, '80–100'],
  [100, 130, '100–130'],
  [130, 9999, '130+'],
];

const parseArgs = (argv) => {
  const args = { dir: '', out: 'data/payslip-library.json', keepText: false };
  for (let i = 2; i < argv.length; i += 1) {
    const key = argv[i];
    const value = argv[i + 1];
    if (key === '--dir') { args.dir = value; i += 1; }
    else if (key === '--out') { args.out = value; i += 1; }
    else if (key === '--keep-text') { args.keepText = true; }
  }
  return args;
};

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

const pdfToText = (pdfPath, outDir, mode = 'default') => {
  const base = path.basename(pdfPath).replace(/\.pdf$/i, '');
  const txtPath = path.join(outDir, `${base}${mode === 'default' ? '' : '.' + mode}.txt`);
  const args = mode === 'default'
    ? ['-enc', 'UTF-8', pdfPath, txtPath]
    : [mode, '-enc', 'UTF-8', pdfPath, txtPath];
  execFileSync(PDFTOTEXT, args, { stdio: 'ignore' });
  return txtPath;
};

/**
 * 有些期別的 PDF 是不同版型：預設模式下「日期＋編號」與數字欄位會被拆到不同區塊，
 * 解析不到任何一列。這時改用 -layout 再試一次（實測 2026.08.17–08.30 那期就是這樣）。
 */
const extractRows = (pdfPath, workDir, period) => {
  const first = pdfToText(pdfPath, workDir, 'default');
  const firstRows = parseRows(fs.readFileSync(first, 'utf8'), period);
  fs.unlinkSync(first);
  if (firstRows.length > 0) return { rows: firstRows, mode: 'default' };
  const layout = pdfToText(pdfPath, workDir, '-layout');
  const layoutRows = parseRows(fs.readFileSync(layout, 'utf8'), period);
  fs.unlinkSync(layout);
  return { rows: layoutRows, mode: '-layout' };
};

const parseRows = (text, period) => {
  const rows = [];
  ROW_RE.lastIndex = 0;
  let match;
  while ((match = ROW_RE.exec(text)) !== null) {
    rows.push({
      period,
      date: match[1],
      prefix: match[2],
      code: `${match[2]}-${match[3]}-${match[4]}`,
      estMinutes: Number(match[5]),
      estFee: Number(match[6]),
      actualMinutes: Number(match[7]),
      actualFee: Number(match[8]),
      adjust: Number(match[9]),
      finalFee: Number(match[10]),
    });
  }
  return rows;
};

const round = (value, digits = 2) => Number(value.toFixed(digits));

const main = () => {
  const args = parseArgs(process.argv);
  if (!args.dir || !fs.existsSync(args.dir)) {
    console.error('用法：node tools/payslip-library.mjs --dir <明細資料夾> [--out data/payslip-library.json]');
    process.exit(2);
  }
  const outPath = path.resolve(args.out);
  const workDir = path.join(path.dirname(outPath), '_payslip_txt');
  fs.mkdirSync(workDir, { recursive: true });

  const pdfs = fs.readdirSync(args.dir).filter((name) => /\.pdf$/i.test(name)).map((name) => path.join(args.dir, name));
  const seen = new Map();
  const unique = [];
  for (const pdf of pdfs) {
    const hash = sha256(pdf);
    if (seen.has(hash)) {
      seen.get(hash).push(path.basename(pdf));
    } else {
      seen.set(hash, [path.basename(pdf)]);
      unique.push({ path: pdf, hash });
    }
  }

  const allRows = [];
  const docs = [];
  for (const doc of unique) {
    const txt = pdfToText(doc.path, workDir);
    const text = fs.readFileSync(txt, 'utf8');
    const periodMatch = text.match(/(\d{4})\.(\d{2})\.(\d{2})\s*-\s*(\d{4})\.(\d{2})\.(\d{2})/);
    const period = periodMatch ? `${periodMatch[1]}-${periodMatch[2]}-${periodMatch[3]}~${periodMatch[4]}-${periodMatch[5]}-${periodMatch[6]}` : path.basename(doc.path);
    if (!args.keepText) fs.unlinkSync(txt);
    const { rows, mode } = extractRows(doc.path, workDir, period);
    allRows.push(...rows);
    docs.push({
      file: path.basename(doc.path),
      duplicates: seen.get(doc.hash).filter((name) => name !== path.basename(doc.path)),
      period,
      orders: rows.length,
      sha256: doc.hash.slice(0, 16),
      parseMode: mode,
    });
  }

  // 店家統計
  const storeMap = new Map();
  for (const row of allRows) {
    const entry = storeMap.get(row.prefix) ?? {
      prefix: row.prefix,
      orders: 0,
      estMinutes: 0,
      actualMinutes: 0,
      estFee: 0,
      lateCount: 0,
    };
    entry.orders += 1;
    entry.estMinutes += row.estMinutes;
    entry.actualMinutes += row.actualMinutes;
    entry.estFee += row.estFee;
    if (row.actualMinutes > row.estMinutes) entry.lateCount += 1;
    storeMap.set(row.prefix, entry);
  }
  const stores = [...storeMap.values()].map((entry) => ({
    prefix: entry.prefix,
    orders: entry.orders,
    avgEstMinutes: round(entry.estMinutes / entry.orders, 1),
    avgActualMinutes: round(entry.actualMinutes / entry.orders, 1),
    avgEstFee: round(entry.estFee / entry.orders, 1),
    // 實際/預估：>1 代表這家店比平台估時慢（拖餐或距離遠）
    timeRatio: round(entry.actualMinutes / Math.max(0.01, entry.estMinutes), 2),
    extraMinutesPerOrder: round((entry.actualMinutes - entry.estMinutes) / entry.orders, 1),
    lateRate: round(entry.lateCount / entry.orders, 2),
  })).sort((a, b) => b.orders - a.orders);

  // 金額帶統計（分段估時表的來源）
  const percentile = (values, p) => {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return sorted[index];
  };

  const bands = FEE_BANDS.map(([lo, hi, label]) => {
    const group = allRows.filter((row) => row.estFee >= lo && row.estFee < hi);
    if (group.length === 0) return { label, orders: 0 };
    const est = group.reduce((sum, row) => sum + row.estMinutes, 0) / group.length;
    const actual = group.reduce((sum, row) => sum + row.actualMinutes, 0) / group.length;
    const actualList = group.map((row) => row.actualMinutes);
    const estList = group.map((row) => row.estMinutes);
    return {
      label,
      minFee: lo,
      maxFee: hi,
      orders: group.length,
      avgEstMinutes: round(est, 1),
      avgActualMinutes: round(actual, 1),
      medianEstMinutes: percentile(estList, 50),
      // P80 / P90：保守估時（「八成訂單會在 X 分內完成」），比平均值更適合擋超時。
      p80ActualMinutes: round(percentile(actualList, 80), 1),
      p90ActualMinutes: round(percentile(actualList, 90), 1),
    };
  }).filter((band) => band.orders > 0);

  // 同店相鄰（保證順路的加單機會）
  let adjacentPairs = 0;
  let sameStorePairs = 0;
  for (let i = 1; i < allRows.length; i += 1) {
    if (allRows[i].date === allRows[i - 1].date) {
      adjacentPairs += 1;
      if (allRows[i].prefix === allRows[i - 1].prefix) sameStorePairs += 1;
    }
  }

  // 模型比較：現在用的公式 vs 分段表 vs 分段表×店家係數
  const bandValue = (fee) => {
    const band = bands.find((item) => {
      const def = FEE_BANDS.find((entry) => entry[2] === item.label);
      return def && fee >= def[0] && fee < def[1];
    });
    return band ? band.avgEstMinutes : Math.max(11, Math.round(fee / 4.0833));
  };
  const storeRatio = new Map(stores.map((store) => [store.prefix, store.timeRatio]));
  let maeFormula = 0;
  let maeBand = 0;
  let maeBandStore = 0;
  for (const row of allRows) {
    maeFormula += Math.abs(Math.max(11, Math.round(row.estFee / 4.0833)) - row.actualMinutes);
    maeBand += Math.abs(bandValue(row.estFee) - row.actualMinutes);
    const ratio = storeRatio.get(row.prefix) ?? 1;
    maeBandStore += Math.abs(bandValue(row.estFee) * ratio - row.actualMinutes);
  }
  const models = {
    formula: { name: 'round(金額/4.0833)、地板 11', mae: round(maeFormula / allRows.length, 2) },
    band: { name: '金額帶平均（本檔 bands）', mae: round(maeBand / allRows.length, 2) },
    bandStore: { name: '金額帶 × 店家係數', mae: round(maeBandStore / allRows.length, 2) },
  };

  const totals = {
    documents: docs.length,
    orders: allRows.length,
    stores: stores.length,
    estMinutes: round(allRows.reduce((sum, row) => sum + row.estMinutes, 0), 1),
    actualMinutes: round(allRows.reduce((sum, row) => sum + row.actualMinutes, 0), 1),
    actualOverEstimate: round(
      allRows.reduce((sum, row) => sum + row.actualMinutes, 0) /
        Math.max(0.01, allRows.reduce((sum, row) => sum + row.estMinutes, 0)),
      3,
    ),
    adjacentPairs,
    sameStorePairs,
    sameStoreRate: round(sameStorePairs / Math.max(1, adjacentPairs), 3),
  };

  const result = {
    generatedAt: new Date().toISOString(),
    source: { dir: args.dir, pdftext: PDFTOTEXT },
    documents: docs,
    totals,
    models,
    feeBands: bands,
    stores,
  };
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2), 'utf8');

  console.log(`文件 ${docs.length} 份、訂單 ${allRows.length} 筆、店家 ${stores.length} 家`);
  console.log(`實際/預估 ${totals.actualOverEstimate}、同店相鄰 ${sameStorePairs}/${adjacentPairs}（${(totals.sameStoreRate * 100).toFixed(1)}%）`);
  console.log('模型 MAE（對實際分鐘）：' + Object.values(models).map((model) => `${model.name}=${model.mae}`).join('、'));
  console.log(`已寫入 ${outPath}`);
};

main();