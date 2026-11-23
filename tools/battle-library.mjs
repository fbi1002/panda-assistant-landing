#!/usr/bin/env node
/**
 * 讀 App 匯出的戰績 CSV，累積成「自己的實際時間」統計（data/battle-library.json）。
 *
 * 為什麼要這支：
 * 報酬明細只有日期、沒有接單時間；戰績 CSV 有「接單時間＋花費秒數」，
 * 所以「時段模型」只能靠它。這支只做統計，不改模型（樣本夠了再併進去）。
 *
 * 注意：CSV 的「服務分鐘」是 App 依實際秒數回算的，不是平台預估，
 * 所以這裡只統計「實際分鐘」與「時段」，不拿它當分母算比值。
 *
 * 用法：node tools/battle-library.mjs --dir "G:\...\資料庫" [--out data/battle-library.json]
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const dirIndex = args.indexOf('--dir');
const dir = dirIndex >= 0 ? args[dirIndex + 1] : 'G:\\我的雲端硬碟\\接單輔助程式\\資料庫';
const outIndex = args.indexOf('--out');
const out = outIndex >= 0 ? args[outIndex + 1] : 'data/battle-library.json';

const HOUR_BANDS = [
  [0, 6, '凌晨 0–5'],
  [6, 10, '早 6–9'],
  [10, 14, '午 10–13'],
  [14, 17, '午後 14–16'],
  [17, 21, '晚 17–20'],
  [21, 24, '夜 21–23'],
];
const FEE_BANDS = [
  [0, 46, '未滿 46 元'],
  [46, 60, '46–60'],
  [60, 80, '60–80'],
  [80, 100, '80–100'],
  [100, 10000, '100 以上'],
];

const percentile = (values, p) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
};
const round = (value, digits = 1) => Number(value.toFixed(digits));

const parseCsv = (file) => {
  const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2) return [];
  const head = lines[0].split(',').map((name) => name.trim());
  const at = (name) => head.indexOf(name);
  const iFee = at('單筆收入');
  const iSeconds = at('花費時間(秒)');
  const iStart = at('接單時間');
  const rows = [];
  for (const line of lines.slice(1)) {
    const cells = line.split(',');
    const fee = Number(cells[iFee]);
    const seconds = Number(cells[iSeconds]);
    const start = String(cells[iStart] ?? '');
    const match = start.match(/(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2})/);
    if (!Number.isFinite(fee) || !Number.isFinite(seconds) || !match) continue;
    rows.push({ date: match[1], hour: Number(match[3]), fee, minutes: seconds / 60 });
  }
  return rows;
};

const files = fs.existsSync(dir)
  ? fs.readdirSync(dir).filter((name) => name.toLowerCase().endsWith('.csv')).map((name) => path.join(dir, name))
  : [];
const rows = files.flatMap((file) => parseCsv(file));
if (!rows.length) {
  console.error(`沒有可用的戰績資料（${dir}）`);
  process.exit(2);
}

const agg = (list) => ({
  orders: list.length,
  avgMinutes: round(list.reduce((sum, row) => sum + row.minutes, 0) / list.length),
  p80Minutes: round(percentile(list.map((row) => row.minutes), 80)),
});

const payload = {
  generatedAt: new Date().toISOString(),
  source: { dir, files: files.map((file) => path.basename(file)), orders: rows.length },
  dates: [...new Set(rows.map((row) => row.date))].sort(),
  hours: HOUR_BANDS.map(([lo, hi, label]) => ({ label, ...agg(rows.filter((row) => row.hour >= lo && row.hour < hi)) }))
    .filter((band) => band.orders > 0),
  feeBands: FEE_BANDS.map(([lo, hi, label]) => ({ label, ...agg(rows.filter((row) => row.fee >= lo && row.fee < hi)) }))
    .filter((band) => band.orders > 0),
};

fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
fs.writeFileSync(path.resolve(out), `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

console.log(`已寫入 ${out}：${rows.length} 筆、${payload.dates.length} 天`);
for (const band of payload.hours) console.log(`  ${band.label}：${band.orders} 筆，平均 ${band.avgMinutes} 分、P80 ${band.p80Minutes} 分`);
for (const band of payload.feeBands) console.log(`  金額 ${band.label}：${band.orders} 筆，平均 ${band.avgMinutes} 分、P80 ${band.p80Minutes} 分`);

/*
 * 就緒判準（給「要不要把戰績併進模型」用）：
 * - 至少跨 5 天（避免同一天的天氣／時段偏差）
 * - 每個要用的時段至少 20 筆（現在只用「早/午/午後/晚」四個常跑時段）
 * 兩條都成立才建議併入，並且以權重 0.3 起跳。
 */
const READY_DAYS = 5;
const READY_PER_BAND = 20;
const activeBands = payload.hours.filter((band) => band.orders >= 3);
const thinBands = activeBands.filter((band) => band.orders < READY_PER_BAND);
const daysShort = Math.max(0, READY_DAYS - payload.dates.length);
const bandsShort = thinBands.map((band) => `${band.label}(還差 ${READY_PER_BAND - band.orders})`);

console.log('\n== 併入模型的就緒度 ==');
console.log(`  天數：${payload.dates.length} / ${READY_DAYS}${daysShort > 0 ? `（還差 ${daysShort} 天）` : ' ✔'}`);
if (bandsShort.length === 0) {
  console.log(`  各時段樣本：都 ≥ ${READY_PER_BAND} 筆 ✔`);
} else {
  console.log(`  樣本不足的時段：${bandsShort.join('、')}`);
}
const ready = daysShort === 0 && bandsShort.length === 0;
console.log(ready ? '  → 可以併入模型（權重 0.3 起）' : '  → 還不要併入（繼續累積）');
