#!/usr/bin/env node
/**
 * 戰績匯出「金額異常」修正器（唯讀輸入，輸出修正副本）
 *
 * 目的：
 *   1) 找出單筆收入異常（預設 > 500 元）的列
 *   2) 依指定修正值，重算所有相依欄位（平台報價／下限差額／趟次總收入／趟次總效益／淨利）
 *   3) 輸出 `.corrected.csv` 與對照報告，不改動原檔
 *
 * 用法：
 *   node tools/fix-payout-anomaly.mjs --file "G:\\...\\接單輔助程式 戰績匯出" \
 *        --fix "run-1795429447639|2|53.09"        # 趟次ID|第幾單|正確預估報酬
 *
 * 規則（與 App 相同）：
 *   服務分鐘 = floor(秒/60) + (秒%60 >= 30 ? 1 : 0)
 *   法定下限 = max(45, ceil(4.0833 × 服務分鐘 × 10) / 10)
 *   平台報價(實拿) = max(預估報酬, 法定下限)
 *   下限差額     = 實拿 − 預估
 *   趟次總收入   = Σ 實拿
 *   趟次總效益   = 趟次總收入 ÷ (趟次總時間 / 60)
 *   淨利         = 趟次總收入 − 變動成本總額
 */
import fs from 'node:fs';
import path from 'node:path';

const RATE = 4.0833;
const FLOOR = 45;
const ANOMALY_THRESHOLD = 500;

const parseArgs = (argv) => {
  const args = { file: '', fixes: [], outSuffix: '.corrected.csv' };
  for (let i = 2; i < argv.length; i += 1) {
    if (argv[i] === '--file') { args.file = argv[i + 1]; i += 1; }
    else if (argv[i] === '--fix') { args.fixes.push(argv[i + 1]); i += 1; }
    else if (argv[i] === '--suffix') { args.outSuffix = argv[i + 1]; i += 1; }
  }
  return args;
};

const round2 = (v) => Math.round(v * 100) / 100;
const round1 = (v) => Math.round(v * 10) / 10;
const num = (v) => {
  const n = Number(String(v ?? '').replace(/[^0-9.\-]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const serviceMinutes = (seconds) => Math.floor(seconds / 60) + ((seconds % 60) >= 30 ? 1 : 0);
const legalFloor = (minutes) => Math.max(FLOOR, Math.ceil(RATE * minutes * 10) / 10);

const readCsv = (file) => {
  let raw = fs.readFileSync(file, 'utf8');
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
  const lines = raw.split(/\r?\n/).filter((line) => line.trim() !== '');
  const header = lines[0].split(',').map((cell) => cell.replace(/^"|"$/g, ''));
  const rows = lines.slice(1).map((line) => {
    const cells = line.split(',').map((cell) => cell.replace(/^"|"$/g, ''));
    const record = {};
    header.forEach((key, index) => { record[key] = cells[index] ?? ''; });
    return record;
  });
  return { header, rows };
};

const main = () => {
  const args = parseArgs(process.argv);
  if (!args.file || !fs.existsSync(args.file)) {
    console.error('用法：node tools/fix-payout-anomaly.mjs --file <戰績匯出檔> [--fix "趟次ID|單序|正確金額"]');
    process.exit(2);
  }
  const { header, rows } = readCsv(args.file);

  // 解析修正指令
  const fixes = new Map();
  for (const spec of args.fixes) {
    const [runId, legNo, value] = spec.split('|');
    if (!runId || !legNo || !value) {
      console.error(`修正格式錯誤：${spec}（應為 趟次ID|第幾單|金額）`);
      process.exit(2);
    }
    fixes.set(`${runId}#${legNo}`, Number(value));
  }

  // 1) 找出異常（在修正之前先記錄）
  const anomalies = rows
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => num(row['單筆收入']) > ANOMALY_THRESHOLD);

  // 2) 套用修正並重算
  let applied = 0;
  for (const row of rows) {
    const key = `${row['趟次ID']}#${row['趟次內的第幾單']}`;
    if (fixes.has(key)) {
      const before = num(row['單筆收入']);
      row['單筆收入'] = fixes.get(key).toFixed(2);
      applied += 1;
      console.log(`  修正 ${key}：${before} → ${row['單筆收入']}`);
    }
  }

  // 3) 逐列重算（以「實拿」為準）
  const runs = new Map();
  for (const row of rows) {
    const seconds = num(row['花費時間(秒)']);
    const minutes = serviceMinutes(seconds);
    const estimated = num(row['單筆收入']);
    const floor = legalFloor(minutes);
    const quote = Math.max(estimated, floor);

    row['花費時間(秒)'] = String(Math.round(seconds));
    row['服務分鐘'] = minutes.toFixed(2);
    row['法定下限'] = floor.toFixed(2);
    row['平台報價'] = quote.toFixed(2);
    row['下限差額'] = round2(quote - estimated).toFixed(2);
    row['單筆效益(元/分)'] = round1(quote / Math.max(0.01, seconds / 60)).toFixed(1);

    const run = runs.get(row['趟次ID']) ?? { orders: 0, quote: 0, seconds: 0, cost: 0, rows: [] };
    run.orders += 1;
    run.quote += quote;
    run.seconds = Math.max(run.seconds, num(row['趟次總時間(秒)']));
    run.cost = Math.max(run.cost, num(row['變動成本總額']));
    run.rows.push(row);
    runs.set(row['趟次ID'], run);
  }

  for (const run of runs.values()) {
    const runEffort = run.quote / Math.max(0.01, run.seconds / 60);
    for (const row of run.rows) {
      row['趟次總單數'] = run.orders.toFixed(0);
      row['趟次總收入'] = run.quote.toFixed(2);
      row['趟次總時間(秒)'] = String(Math.round(run.seconds));
      row['趟次總效益(元/分)'] = round1(runEffort).toFixed(1);
      row['淨利'] = round2(run.quote - run.cost).toFixed(2);
    }
  }

  // 4) 輸出副本（保留 BOM 供 Excel）
  const outPath = path.join(path.dirname(args.file), path.basename(args.file) + args.outSuffix);
  const lines = [header.join(',')];
  for (const row of rows) {
    lines.push(header.map((key) => {
      const value = row[key] ?? '';
      return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
    }).join(','));
  }
  fs.writeFileSync(outPath, '\ufeff' + lines.join('\r\n') + '\r\n', 'utf8');

  // 5) 報告
  const totalQuote = rows.reduce((sum, row) => sum + num(row['平台報價']), 0);
  const totalSeconds = rows.reduce((sum, row) => sum + num(row['花費時間(秒)']), 0);
  console.log('\n=== 異常列（> ' + ANOMALY_THRESHOLD + ' 元）===');
  if (anomalies.length === 0) console.log('  無');
  for (const { row } of anomalies) {
    console.log(`  ${row['趟次ID']} 第 ${row['趟次內的第幾單']} 單：${row['單筆收入']} 元`);
  }
  console.log(`\n套用修正 ${applied} 筆 → ${outPath}`);
  console.log(`全檔實拿合計 $${totalQuote.toFixed(2)}、花費 ${(totalSeconds / 60).toFixed(0)} 分 → $${(totalQuote / (totalSeconds / 60)).toFixed(2)}/分`);
};

main();
