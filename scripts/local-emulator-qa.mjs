#!/usr/bin/env node
/**
 * 接單輔助程式 — 嚴謹多輪模擬器端到端回歸測試 ＋ 本地模型（Qwen3.5-9B）稽核管線。
 *
 * 設計原則（見 docs/LOCAL-LLM-QA-SPEC.md）：
 * 1. 所有操作與數值斷言由決定性腳本執行（零幻覺、零寬容）。
 * 2. 多輪重複執行（預設 2 輪），自動偵測跨輪不穩定（flaky）、狀態漂移、IPC 過頻與 Crash。
 * 3. 彙整各輪結構化結果與 logcat 錯誤後，呼叫本機 llama.cpp（http://127.0.0.1:18081，Qwen3.5-9B-Q6_K）
 *    進行嚴格 JSON QA 稽核（不消耗雲端額度、遵守 local-llm-busy.lock）。
 *
 * 用法：
 *   node scripts/local-emulator-qa.mjs [--rounds 2] [--serial emulator-5554] [--no-local-llm] [--shots-dir <dir>]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PKG_JSON = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const EXPECTED_VERSION = `V${PKG_JSON.appVersion}`;

const args = process.argv.slice(2);
const argVal = (flag, fallback) => {
  const i = args.indexOf(flag);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
};
const ROUNDS = Math.max(1, Number(argVal('--rounds', '2')) || 2);
const SERIAL = argVal('--serial', 'emulator-5554');
const USE_LOCAL_LLM = !args.includes('--no-local-llm');
const SHOTS_DIR = argVal('--shots-dir', '');

const ADB = process.env.ADB || (process.platform === 'win32' ? 'C:/Android/Sdk/platform-tools/adb.exe' : 'adb');
const PKG = 'com.deliveryassistant.app';
const MAIN = `${PKG}/.MainActivity`;
const LOCAL_LLM_BASE = process.env.LOCAL_LLM_BASE || 'http://127.0.0.1:18081/v1';
const LOCAL_LLM_MODEL = process.env.LOCAL_LLM_MODEL || 'Qwen3.5-9B-Q6_K';
const LOCAL_LOCK_PATH = 'C:\\Users\\fbi10\\.dsh\\tools\\local-llm-busy.lock';

if (SHOTS_DIR) fs.mkdirSync(SHOTS_DIR, { recursive: true });

const adb = (argv, allowFail = false) => {
  try {
    return execFileSync(ADB, ['-s', SERIAL, ...argv], {
      encoding: 'utf8',
      maxBuffer: 20 * 1024 * 1024,
    });
  } catch (err) {
    if (allowFail) return '';
    throw new Error(`adb ${argv.join(' ')} failed: ${err.message}`);
  }
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const captureShot = (name) => {
  if (!SHOTS_DIR) return null;
  const out = path.join(SHOTS_DIR, `${name}.png`);
  const buf = execFileSync(ADB, ['-s', SERIAL, 'exec-out', 'screencap', '-p'], {
    maxBuffer: 20 * 1024 * 1024,
  });
  fs.writeFileSync(out, buf);
  return out;
};

const getJson = (url) =>
  new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          try {
            resolve(JSON.parse(data));
          } catch (e) {
            reject(e);
          }
        });
      })
      .on('error', reject);
  });

const connectCdp = async (port = 9231) => {
  let lastErr = null;
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    try {
      const pid = adb(['shell', 'pidof', PKG], true).trim().split(/\s+/)[0];
      if (!pid) throw new Error('App process not running');
      adb(['forward', `tcp:${port}`, `localabstract:webview_devtools_remote_${pid}`]);
      const targets = await getJson(`http://127.0.0.1:${port}/json`);
      const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (!page) throw new Error('WebView DevTools page target not found');
      const ws = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise((resolve, reject) => {
        ws.addEventListener('open', resolve, { once: true });
        ws.addEventListener('error', reject, { once: true });
      });
      let reqCounter = 0;
      const evalJs = (expression) =>
        new Promise((resolve, reject) => {
          const id = ++reqCounter;
          const timer = setTimeout(() => reject(new Error('CDP eval timeout')), 12000);
          const onMsg = (ev) => {
            const msg = JSON.parse(String(ev.data));
            if (msg.id !== id) return;
            clearTimeout(timer);
            ws.removeEventListener('message', onMsg);
            if (msg.error) return reject(new Error(JSON.stringify(msg.error)));
            if (msg.result?.exceptionDetails) {
              return reject(new Error(JSON.stringify(msg.result.exceptionDetails)));
            }
            resolve(msg.result?.result?.value);
          };
          ws.addEventListener('message', onMsg);
          ws.send(
            JSON.stringify({
              id,
              method: 'Runtime.evaluate',
              params: { expression, awaitPromise: true, returnByValue: true },
            })
          );
        });
      return { evalJs, close: () => ws.close() };
    } catch (err) {
      lastErr = err;
      await sleep(800);
    }
  }
  throw lastErr || new Error('Failed to connect WebView CDP');
};

const readLastJsonFromLogcat = (tag) => {
  const text = adb(['logcat', '-d', '-s', tag], true);
  const lines = text.split('\n').filter((l) => l.includes('{'));
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      return JSON.parse(lines[i].slice(lines[i].indexOf('{')));
    } catch {}
  }
  return null;
};

const runRound = async (roundNum) => {
  const startedAt = Date.now();
  const checks = [];
  const check = (id, name, ok, detail = '') => {
    checks.push({ id, name, ok: Boolean(ok), detail });
    console.log(`  [R${roundNum}] ${ok ? 'PASS' : 'FAIL'} ${id} ${name}${detail ? ` (${detail})` : ''}`);
  };

  // 1. Clean reset + permissions + engineSelfTest
  adb(['shell', 'pm', 'clear', PKG]);
  adb(['shell', 'appops', 'set', PKG, 'SYSTEM_ALERT_WINDOW', 'allow']);
  adb(['shell', 'pm', 'grant', PKG, 'android.permission.POST_NOTIFICATIONS'], true);
  adb(['logcat', '-c']);
  adb(['shell', 'am', 'start', '-n', MAIN, '--ez', 'hudOn', 'true', '--ez', 'engineSelfTest', 'true']);
  await sleep(4500);

  const selfTestLog = adb(['logcat', '-d', '-s', 'DeliveryEngineTest'], true);
  check('C01', 'DeliveryEngine 原生 SQLite 自測 PASS', selfTestLog.includes('DeliveryEngine selftest PASS'));

  let cdp = await connectCdp();
  const meta = await cdp.evalJs(`(async () => {
    const start = Date.now();
    while (
      (document.readyState !== 'complete' ||
        !document.documentElement.dataset.appVersion ||
        window.innerHeight <= 0 ||
        !document.getElementById('fee-input')) &&
      Date.now() - start < 8000
    ) {
      await new Promise((r) => setTimeout(r, 150));
    }
    return {
      ready: document.readyState,
      version: document.documentElement.dataset.appVersion,
      viewportH: window.innerHeight,
      screenH: window.screen.height,
    };
  })()`);
  check('C02', `冷啟動與版本對齊 ${EXPECTED_VERSION}`, meta.ready === 'complete' && meta.version === EXPECTED_VERSION, JSON.stringify(meta));

  // Verify Android 15 system bar padding applied natively on root container
  const winDump = adb(['shell', 'dumpsys', 'window', 'windows'], true);
  check(
    'C03',
    'Android 15 WebView 安全邊距已套用（WebView 高度小於螢幕全高）',
    meta.viewportH > 0 && meta.viewportH < meta.screenH,
    `innerHeight=${meta.viewportH} screenH=${meta.screenH} hasWin=${winDump.length > 0}`
  );

  // 2. P1 Estimate Source: auto -> manual -> platform toggle -> fee change preserves -> clear restores auto
  const p1 = await cdp.evalJs(`(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const setVal = (el, v) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const fee = document.getElementById('fee-input');
    const min = document.getElementById('est-minutes');
    setVal(fee, '4500');
    await wait(200);
    const s1 = { fee: fee.value, min: min.value, isHistory: document.body.innerText.includes('歷史參考') };
    setVal(min, '35');
    await wait(200);
    const s2 = { min: min.value, isManual: document.body.innerText.includes('手動設定') };
    const srcBtn = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('估時來源'));
    if (srcBtn) srcBtn.click();
    await wait(200);
    const s3 = { isPlatform: document.body.innerText.includes('平台時間') };
    if (srcBtn) srcBtn.click();
    await wait(200);
    setVal(fee, '8000');
    await wait(200);
    const s4 = { fee: fee.value, min: min.value, stillManual: document.body.innerText.includes('手動設定') };
    document.querySelector('button[aria-label="清除算單輸入"]').click();
    await wait(200);
    setVal(fee, '8000');
    await wait(200);
    const s5 = { fee: fee.value, min: min.value, backHistory: document.body.innerText.includes('歷史參考') };
    document.querySelector('button[aria-label="清除算單輸入"]').click();
    await wait(150);
    return { s1, s2, s3, s4, s5 };
  })()`);
  check('C04', '輸入 4500 自動帶入 11 分（歷史參考）', p1.s1.fee === '45.00' && p1.s1.min === '11' && p1.s1.isHistory, JSON.stringify(p1.s1));
  check('C05', '手改 35 分標示手動設定', p1.s2.min === '35' && p1.s2.isManual, JSON.stringify(p1.s2));
  check('C06', '估時來源可一鍵切換為「平台時間」', p1.s3.isPlatform, JSON.stringify(p1.s3));
  check('C07', '改金額 8000 不覆蓋手動 35 分', p1.s4.fee === '80.00' && p1.s4.min === '35' && p1.s4.stillManual, JSON.stringify(p1.s4));
  check('C08', '按清除後再打 8000 恢復自動帶入 20 分', p1.s5.min === '20' && p1.s5.backHistory, JSON.stringify(p1.s5));

  // 3. P0-1 HUD Save Failure Protection
  const p01 = await cdp.evalJs(`(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const setVal = (el, v) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    setVal(document.getElementById('fee-input'), '6000');
    await wait(200);
    [...document.querySelectorAll('button')].find((b) => b.textContent.includes('開始配送')).click();
    await wait(400);
    window.__origSet = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k === 'panda_data_v28') throw new Error('QuotaExceededError');
      return window.__origSet.call(this, k, v);
    };
    await window.Capacitor.Plugins.HudOverlay.runEngineCommand({ action: 'complete_delivery', commandId: 'qa-fail-${roundNum}', payload: '{}' });
    const snap = await window.Capacitor.Plugins.HudOverlay.getEngineSnapshot();
    window.__DSHEvent('HudOverlay', 'engineSnapshot', JSON.stringify(snap));
    await wait(1200);
    const hasBanner = document.body.innerText.includes('戰績儲存失敗');
    const keptOrders = document.body.innerText.includes('第 1 / 1 單');
    Storage.prototype.setItem = window.__origSet;
    const retryBtn = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('重試儲存'));
    if (retryBtn) retryBtn.click();
    await wait(1300);
    const bannerGone = !document.body.innerText.includes('戰績儲存失敗');
    const saved = JSON.parse(localStorage.getItem('panda_data_v28') || '{}');
    const pendingAfter = await window.Capacitor.Plugins.HudOverlay.listPendingRuns();
    return { hasBanner, keptOrders, bannerGone, count: (saved.history || []).length, pending: pendingAfter.length };
  })()`);
  check('C09', 'P0-1 HUD 寫入失敗保留資料並顯示紅條', p01.hasBanner && p01.keptOrders, JSON.stringify(p01));
  check('C10', 'P0-1 重試儲存後戰績落地且 Outbox 歸零', p01.bannerGone && p01.count === 1 && p01.pending === 0, JSON.stringify(p01));

  // 4. P0-2 Background 2-Run Outbox Drain
  adb(['shell', 'input', 'keyevent', 'KEYCODE_HOME']);
  await sleep(1200);
  const outboxBefore = await cdp.evalJs(`(async () => {
    const H = window.Capacitor.Plugins.HudOverlay;
    await H.runEngineCommand({ action: 'start_delivery', commandId: 'qa-ob-s1-${roundNum}', payload: JSON.stringify({ fee: 75, count: 1, minutes: 25, acceptOffsetSeconds: 30, estTimeSource: 'manual' }) });
    await H.runEngineCommand({ action: 'complete_delivery', commandId: 'qa-ob-c1-${roundNum}', payload: '{}' });
    await H.runEngineCommand({ action: 'start_delivery', commandId: 'qa-ob-s2-${roundNum}', payload: JSON.stringify({ fee: 55, count: 1, minutes: 13, acceptOffsetSeconds: 30, estTimeSource: 'history' }) });
    await H.runEngineCommand({ action: 'complete_delivery', commandId: 'qa-ob-c2-${roundNum}', payload: '{}' });
    return (await H.listPendingRuns()).length;
  })()`);
  check('C11', 'P0-2 背景連完兩趟 Outbox 同時保有 2 筆', outboxBefore === 2, `pending=${outboxBefore}`);

  adb(['shell', 'am', 'start', '-n', MAIN]);
  await sleep(2200);
  const afterOutbox = await cdp.evalJs(`(async () => {
    const saved = JSON.parse(localStorage.getItem('panda_data_v28') || '{}');
    const pending = await window.Capacitor.Plugins.HudOverlay.listPendingRuns();
    const fees = (saved.history || []).map((r) => r.fee).sort((a, b) => a - b);
    const manualRun = (saved.history || []).find((r) => r.fee === 75);
    return {
      count: (saved.history || []).length,
      fees,
      manualPreserved: manualRun?.breakdown?.[0]?.estimateSource === 'manual',
      pending: pending.length,
      idleSynced: document.body.innerText.includes('今日 3 單'),
    };
  })()`);
  check(
    'C12',
    'P0-2 回前景補寫兩趟、保留 manual 來源、首頁同步 3 單',
    afterOutbox.count === 3 &&
      afterOutbox.pending === 0 &&
      JSON.stringify(afterOutbox.fees) === '[55,60,75]' &&
      afterOutbox.manualPreserved &&
      afterOutbox.idleSynced,
    JSON.stringify(afterOutbox)
  );

  // 5. P0-3 HUD Low-IPC + Long-Press Complete + Full Reset + P0-5 Two-Digit Keypad (45 -> $45.00)
  await cdp.evalJs(`(async () => {
    const H = window.Capacitor.Plugins.HudOverlay;
    await H.runEngineCommand({ action: 'start_delivery', commandId: 'qa-hud-s1-${roundNum}', payload: JSON.stringify({ fee: 95, count: 1, minutes: 22, acceptOffsetSeconds: 30, estTimeSource: 'manual' }) });
    const snap = await H.getEngineSnapshot();
    window.__DSHEvent('HudOverlay', 'engineSnapshot', JSON.stringify(snap));
  })()`);
  await sleep(600);
  adb(['logcat', '-c']);
  adb(['shell', 'input', 'keyevent', 'KEYCODE_HOME']);
  await sleep(4500);
  const hudLogs = adb(['logcat', '-d', '-s', 'HudOverlayService'], true);
  const updateCalls = (hudLogs.match(/HUD_UPDATE/g) || []).length;
  check('C13', 'HUD 背景低耗電 IPC 節流（4.5 秒內 HUD_UPDATE ≤ 3 次）', updateCalls >= 1 && updateCalls <= 3, `HUD_UPDATE=${updateCalls}`);

  if (roundNum === ROUNDS) captureShot('01-hud-running');
  const runBounds = readLastJsonFromLogcat('HUD_BOUNDS');
  if (runBounds?.nextButton) {
    adb([
      'shell',
      'input',
      'swipe',
      String(runBounds.nextButton.cx),
      String(runBounds.nextButton.cy),
      String(runBounds.nextButton.cx),
      String(runBounds.nextButton.cy),
      '1200',
    ]);
    await sleep(2500);
  }
  if (roundNum === ROUNDS) captureShot('02-hud-after-complete');
  const idleBounds = readLastJsonFromLogcat('HUD_BOUNDS');
  check(
    'C14',
    'P0-3 HUD 長按完成後立即重置回待機（startButton 現身、nextButton 消失）',
    Boolean(idleBounds && idleBounds.state === 'idle' && idleBounds.startButton && !idleBounds.nextButton),
    JSON.stringify(idleBounds)
  );

  // P0-5: Tap HUD "開始配送" -> keypad 4 -> 5 -> 確認 -> verify fee === 45.0 (NOT 0.45!)
  let keypadFee = 0;
  if (idleBounds?.startButton) {
    adb(['shell', 'input', 'tap', String(idleBounds.startButton.cx), String(idleBounds.startButton.cy)]);
    await sleep(1400);
    const edBounds = readLastJsonFromLogcat('HUD_BOUNDS');
    if (edBounds?.editorKey4 && edBounds?.editorKey5 && edBounds?.editorConfirm) {
      adb(['shell', 'input', 'tap', String(edBounds.editorKey4.cx), String(edBounds.editorKey4.cy)]);
      await sleep(250);
      adb(['shell', 'input', 'tap', String(edBounds.editorKey5.cx), String(edBounds.editorKey5.cy)]);
      await sleep(250);
      adb(['shell', 'input', 'tap', String(edBounds.editorConfirm.cx), String(edBounds.editorConfirm.cy)]);
      await sleep(1200);
      const snapAfterKeypad = await cdp.evalJs(`window.Capacitor.Plugins.HudOverlay.getEngineSnapshot()`);
      keypadFee = Number(snapAfterKeypad?.orders?.[0]?.fee ?? 0);
      // Reset this test run cleanly before continuing (both native engine and React state)
      await cdp.evalJs(`(async () => {
        const idleSnap = await window.Capacitor.Plugins.HudOverlay.resetEngine();
        if (window.__DSHEvent) window.__DSHEvent('HudOverlay', 'engineSnapshot', JSON.stringify(idleSnap));
      })()`);
      await sleep(400);
    }
  }
  check('C15', 'P0-5 HUD 自帶鍵盤輸入兩位數 45 正確記為 $45.00（非 $0.45）', Math.abs(keypadFee - 45) < 0.01, `fee=${keypadFee}`);

  // 6. Resume foreground -> check HistoryView, SettingsView, Midnight Rollover, JSON Backup/Restore
  adb(['shell', 'am', 'start', '-n', MAIN]);
  await sleep(2200);

  const viewsCheck = await cdp.evalJs(`(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const clickTab = (label) => {
      const btn = [...document.querySelectorAll('nav button')].find((b) => b.textContent.trim() === label);
      if (btn) btn.click();
    };
    clickTab('戰績');
    await wait(500);
    const histText = document.body.innerText;
    const hasDayPicker = histText.includes('按日查看') && histText.includes('完整備份 JSON') && histText.includes('匯入還原');
    const hidesDeadZeroCards = !histText.includes('閒置時間') && !histText.includes('上線時間') && !histText.includes('毛收入時薪');
    const savedCount = (JSON.parse(localStorage.getItem('panda_data_v28') || '{}').history || []).length;
    return { hasDayPicker, hidesDeadZeroCards, savedCount };
  })()`);
  if (roundNum === ROUNDS) captureShot('03-history-view');
  check(
    'C16',
    '戰績頁含按日查看＋JSON備份還原、隱藏 4 張恆 0 卡且累計 4 趟',
    viewsCheck.hasDayPicker && viewsCheck.hidesDeadZeroCards && viewsCheck.savedCount === 4,
    JSON.stringify(viewsCheck)
  );

  // Midnight rollover test (+1 day)
  const rollover = await cdp.evalJs(`(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const origNow = Date.now;
    const oneDayMs = 24 * 60 * 60 * 1000;
    Date.now = () => origNow() + oneDayMs;
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
    await wait(800);
    const stored = JSON.parse(localStorage.getItem('panda_data_v28') || '{}');
    const todayOrdersZero = stored.dayOrders === 0 && stored.dayTotal === 0;
    const archivedCount = (stored.dailySnapshots || []).length;
    const historyPreserved = (stored.history || []).length === 4;
    Date.now = origNow;
    return { todayOrdersZero, archivedCount, historyPreserved, snapshotDate: stored.dailySnapshots?.[0]?.date, snapshotGross: stored.dailySnapshots?.[0]?.grossIncome };
  })()`);
  check(
    'C17',
    'P1-2 跨午夜自動歸零今日並自動歸檔昨日至 dailySnapshots（4 筆歷史保留）',
    rollover.todayOrdersZero && rollover.archivedCount >= 1 && rollover.historyPreserved && rollover.snapshotGross === 285,
    JSON.stringify(rollover)
  );

  // JSON Backup + Clear + Restore test
  const backupRes = await cdp.evalJs(`(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const before = JSON.parse(localStorage.getItem('panda_data_v28') || '{}');
    const backupPayload = JSON.stringify({
      schemaVersion: 1,
      appVersion: '${EXPECTED_VERSION}',
      exportedAt: new Date().toISOString(),
      data: {
        history: before.history,
        dailySnapshots: before.dailySnapshots,
        monthlyMaintenanceCosts: before.monthlyMaintenanceCosts || {},
      },
    });
    // 模擬清除戰績
    const origConfirm = window.confirm;
    const origAlert = window.alert;
    window.confirm = () => true;
    window.alert = () => {};
    const clearBtn = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('清除所有統計'));
    if (clearBtn) clearBtn.click();
    await wait(400);
    const afterClearCount = (JSON.parse(localStorage.getItem('panda_data_v28') || '{}').history || []).length;
    // 透過檔案輸入模擬匯入還原 JSON
    const fileInput = document.querySelector('input[type="file"][accept*=".json"]');
    const dt = new DataTransfer();
    dt.items.add(new File([backupPayload], 'backup.json', { type: 'application/json' }));
    fileInput.files = dt.files;
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(700);
    const afterRestore = JSON.parse(localStorage.getItem('panda_data_v28') || '{}');
    window.confirm = origConfirm;
    window.alert = origAlert;
    return {
      afterClearCount,
      restoredHistory: (afterRestore.history || []).length,
      restoredSnapshots: (afterRestore.dailySnapshots || []).length,
    };
  })()`);
  check(
    'C18',
    'P2-3 JSON 完整備份 → 清除戰績 → 匯入還原 100% 恢復',
    backupRes.afterClearCount === 0 && backupRes.restoredHistory === 4 && backupRes.restoredSnapshots >= 1,
    JSON.stringify(backupRes)
  );

  // SettingsView opacity order + screenshot
  const settingsCheck = await cdp.evalJs(`(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const btn = [...document.querySelectorAll('nav button')].find((b) => b.textContent.trim() === '設定');
    if (btn) btn.click();
    await wait(450);
    const main = document.querySelector('main');
    if (main) main.scrollTop = 950;
    await wait(250);
    const opacityHeading = [...document.querySelectorAll('h3, div')]
      .find((el) => el.childNodes.length === 1 && el.textContent.trim() === 'HUD 不透明度');
    const opacityCard = opacityHeading ? opacityHeading.closest('.rounded-lg, .rounded-xl, [class*="border"]') : null;
    const opacityButtons = opacityCard
      ? [...opacityCard.querySelectorAll('button')].map((b) => b.textContent.trim())
      : [];
    return { opacityButtons };
  })()`);
  if (roundNum === ROUNDS) captureShot('04-settings-view');
  const crashLog = adb(['logcat', '-d', '-s', 'AndroidRuntime:E'], true);
  const hasCrash = crashLog.includes('FATAL EXCEPTION');
  check(
    'C19',
    '設定頁不透明度按鈕排序正確（60/70/85/100%）且全程零 Crash',
    JSON.stringify(settingsCheck.opacityButtons) === '["60%","70%","85%","100%"]' && !hasCrash,
    JSON.stringify({ ...settingsCheck, hasCrash })
  );

  // 7. V1.2.1.16 多單亂序完成全鏈同步（支援 4 單、5 單…第 X 單）+ 佇列頁專法即時金額 + HUD 多列直接指定完成
  const multiSetup = await cdp.evalJs(`(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const clickTab = (label) => {
      const btn = [...document.querySelectorAll('nav button')].find((b) => b.textContent.trim() === label);
      if (btn) btn.click();
    };
    const H = window.Capacitor.Plugins.HudOverlay;
    await H.resetEngine();
    await H.runEngineCommand({
      action: 'start_delivery',
      commandId: 'qa-multi-start-${roundNum}',
      payload: JSON.stringify({ fee: 180, count: 3, minutes: 30, acceptOffsetSeconds: 60, estTimeSource: 'manual' }),
    });
    // 再夾 2 單 → 驗證第 4 單、第 5 單（第 X 單）完整支援
    await H.runEngineCommand({
      action: 'add_order',
      commandId: 'qa-multi-add-${roundNum}',
      payload: JSON.stringify({ fee: 100, count: 2, minutes: 20, estTimeSource: 'manual' }),
    });
    const snap = await H.getEngineSnapshot();
    window.__DSHEvent('HudOverlay', 'engineSnapshot', JSON.stringify(snap));
    await wait(500);
    clickTab('佇列');
    await wait(600);
    const qText = document.body.innerText;
    // 第 2～5 單計時已開始，實際金額必須依專法顯示 $45.00 以上，不可顯示「待補」
    const noPendingPlaceholder = !qText.includes('待補（還沒有服務時間）') && !qText.includes('開始配送後從 45 元起算');
    const actual45Count = (qText.match(/\\$45\\.00/g) || []).length;
    return { noPendingPlaceholder, actual45Count, totalOrders: snap?.orders?.length || 0 };
  })()`);
  if (roundNum === ROUNDS) captureShot('05-queue-5orders-act');
  check(
    'C20',
    '專法：佇列頁第 2～5 單（含第 4/5 單）一接單即計時並顯示實際金額（絕非待補）',
    multiSetup.noPendingPlaceholder && multiSetup.actual45Count >= 5 && multiSetup.totalOrders === 5,
    JSON.stringify(multiSetup)
  );

  // 在佇列頁先按「第 4 單」送達 → 驗證佇列、算單頁與原生引擎三方同步
  const deliver4th = await cdp.evalJs(`(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const clickTab = (label) => {
      const btn = [...document.querySelectorAll('nav button')].find((b) => b.textContent.trim() === label);
      if (btn) btn.click();
    };
    const deliverBtns = [...document.querySelectorAll('button')].filter((b) => b.textContent.trim() === '送達' && !b.disabled);
    // deliverBtns[3] = 第 4 單
    if (deliverBtns[3]) deliverBtns[3].click();
    await wait(700);
    const qAfter = document.body.innerText;
    const queueSynced = qAfter.includes('4 單') && qAfter.includes('已完成 1 單');
    clickTab('算單');
    await wait(500);
    const calcAfter = document.body.innerText;
    const calcSynced = calcAfter.includes('已完成 1/5');
    const snap = await window.Capacitor.Plugins.HudOverlay.getEngineSnapshot();
    return {
      queueSynced,
      calcSynced,
      order1Status: snap?.orders?.[0]?.status,
      order4Status: snap?.orders?.[3]?.status,
      order5Status: snap?.orders?.[4]?.status,
      remaining: snap?.remainingCount,
    };
  })()`);
  check(
    'C21',
    '佇列頁先按第 4 單送達，佇列／算單／原生引擎三方即時同步',
    deliver4th.queueSynced &&
      deliver4th.calcSynced &&
      deliver4th.order1Status === 'active' &&
      deliver4th.order4Status === 'completed' &&
      deliver4th.order5Status === 'pending' &&
      deliver4th.remaining === 4,
    JSON.stringify(deliver4th)
  );

  // 退背景開啟 HUD v2 → 依序驗證：mini 超薄條 → peek 側邊耳 → drawer 展開整列送達第 5 單自動收合 → quickFee 1 秒快選加第 6 單
  adb(['logcat', '-c']);
  adb(['shell', 'input', 'keyevent', 'KEYCODE_HOME']);
  await sleep(1800);
  if (roundNum === ROUNDS) captureShot('06-hud-v2-mini');
  const miniBounds = readLastJsonFromLogcat('HUD_BOUNDS');

  // C22: mini -> peek 側邊半隱藏耳 -> 點耳彈回 mini
  let peekTest = { enteredPeek: false, poppedBack: false, peekWidth: 0 };
  if (miniBounds?.presentation === 'mini' && miniBounds?.peekButton) {
    adb(['logcat', '-c']);
    adb(['shell', 'input', 'tap', String(miniBounds.peekButton.cx), String(miniBounds.peekButton.cy)]);
    await sleep(1100);
    if (roundNum === ROUNDS) captureShot('07-hud-v2-peek');
    const peekBounds = readLastJsonFromLogcat('HUD_BOUNDS');
    peekTest.enteredPeek = peekBounds?.presentation === 'peek' && Number(peekBounds?.rootW || 999) < 160;
    peekTest.peekWidth = Number(peekBounds?.rootW || 0);
    if (peekBounds?.peekButton) {
      adb(['logcat', '-c']);
      adb(['shell', 'input', 'tap', String(peekBounds.peekButton.cx), String(peekBounds.peekButton.cy)]);
      await sleep(1100);
      const backMini = readLastJsonFromLogcat('HUD_BOUNDS');
      peekTest.poppedBack = backMini?.presentation === 'mini';
    }
  }
  check(
    'C22',
    'HUD v2 超薄條收邊變 34dp 側邊半隱藏耳，單擊耳朵立即彈回超薄條',
    peekTest.enteredPeek && peekTest.poppedBack,
    JSON.stringify(peekTest)
  );

  // C23: 點「送達▾」展開整列多單清單 → 直接按第 5 單「送達」→ 自動收合回 mini 並同步各頁
  const miniNow = readLastJsonFromLogcat('HUD_BOUNDS');
  let drawerTest = { openedDrawer: false, autoCollapsed: false };
  if (miniNow?.nextButton) {
    adb(['logcat', '-c']);
    adb(['shell', 'input', 'tap', String(miniNow.nextButton.cx), String(miniNow.nextButton.cy)]);
    await sleep(1200);
    if (roundNum === ROUNDS) captureShot('08-hud-v2-drawer');
    const drawerBounds = readLastJsonFromLogcat('HUD_BOUNDS');
    drawerTest.openedDrawer =
      drawerBounds?.presentation === 'drawer' &&
      Array.isArray(drawerBounds?.orderDeliverButtons) &&
      drawerBounds.orderDeliverButtons.length === 5;
    if (drawerTest.openedDrawer) {
      const btn5 = drawerBounds.orderDeliverButtons.find((b) => b.index === 4);
      if (btn5) {
        adb(['logcat', '-c']);
        adb(['shell', 'input', 'tap', String(btn5.cx), String(btn5.cy)]);
        await sleep(1300);
        const afterDeliverBounds = readLastJsonFromLogcat('HUD_BOUNDS');
        const snapAfter5 = await cdp.evalJs(`window.Capacitor.Plugins.HudOverlay.getEngineSnapshot()`);
        drawerTest = {
          ...drawerTest,
          autoCollapsed: afterDeliverBounds?.presentation === 'mini',
          order4Status: snapAfter5?.orders?.[3]?.status,
          order5Status: snapAfter5?.orders?.[4]?.status,
          order1Status: snapAfter5?.orders?.[0]?.status,
          remaining: snapAfter5?.remainingCount,
        };
      }
    }
  }

  // C24: 點超薄條「+」→ 編輯器以末兩位為分鍵入 4545 ($45.45) → 確認加入第 6 單（且無整數快選佔版面）
  let addDecimalTest = { noQuickPresets: false, addedOrder6Fee: 0, totalAfterAdd: 0 };
  const miniBeforeAdd = readLastJsonFromLogcat('HUD_BOUNDS');
  if (miniBeforeAdd?.addOnButton) {
    adb(['logcat', '-c']);
    adb(['shell', 'input', 'tap', String(miniBeforeAdd.addOnButton.cx), String(miniBeforeAdd.addOnButton.cy)]);
    await sleep(1300);
    if (roundNum === ROUNDS) captureShot('09-hud-v2-editor');
    const edBounds = readLastJsonFromLogcat('HUD_BOUNDS');
    addDecimalTest.noQuickPresets = !edBounds?.quickFeeButtons || edBounds.quickFeeButtons.length === 0;
    if (edBounds?.editorKey4 && edBounds?.editorKey5 && edBounds?.editorConfirm) {
      adb(['shell', 'input', 'tap', String(edBounds.editorKey4.cx), String(edBounds.editorKey4.cy)]);
      await sleep(200);
      adb(['shell', 'input', 'tap', String(edBounds.editorKey5.cx), String(edBounds.editorKey5.cy)]);
      await sleep(200);
      adb(['shell', 'input', 'tap', String(edBounds.editorKey4.cx), String(edBounds.editorKey4.cy)]);
      await sleep(200);
      adb(['shell', 'input', 'tap', String(edBounds.editorKey5.cx), String(edBounds.editorKey5.cy)]);
      await sleep(250);
      adb(['shell', 'input', 'tap', String(edBounds.editorConfirm.cx), String(edBounds.editorConfirm.cy)]);
      await sleep(1200);
      const snapAfterAdd = await cdp.evalJs(`window.Capacitor.Plugins.HudOverlay.getEngineSnapshot()`);
      addDecimalTest.totalAfterAdd = snapAfterAdd?.orders?.length || 0;
      addDecimalTest.addedOrder6Fee = Number(snapAfterAdd?.orders?.[5]?.fee ?? 0);
    }
  }

  adb(['shell', 'am', 'start', '-n', MAIN]);
  await sleep(1600);
  const fgSyncedAfterHud = await cdp.evalJs(`(async () => {
    const text = document.body.innerText;
    const ok = text.includes('已完成 2/6') && text.includes('第 1 / 6 單');
    await window.Capacitor.Plugins.HudOverlay.resetEngine();
    return { ok };
  })()`);

  check(
    'C23',
    'HUD v2 展開整列清單送達第 5 單後自動縮回超薄條並同步（第 4/5 單已完成）',
    drawerTest.openedDrawer &&
      drawerTest.autoCollapsed &&
      drawerTest.order4Status === 'completed' &&
      drawerTest.order5Status === 'completed' &&
      drawerTest.order1Status === 'active' &&
      drawerTest.remaining === 3,
    JSON.stringify(drawerTest)
  );
  check(
    'C24',
    'HUD v2 夾單鍵盤無多餘快選並精準輸入 4545 → $45.45 加入第 6 單同步前景（已完成 2/6）',
    addDecimalTest.noQuickPresets &&
      addDecimalTest.totalAfterAdd === 6 &&
      Math.abs(addDecimalTest.addedOrder6Fee - 45.45) < 0.01 &&
      fgSyncedAfterHud.ok,
    JSON.stringify({ ...addDecimalTest, fgOk: fgSyncedAfterHud.ok })
  );

  cdp.close();

  const errLogs = adb(['logcat', '-d', '-s', 'AndroidRuntime:E', 'DeliveryEngine:E', 'HudOverlayService:E'], true)
    .split('\n')
    .filter((l) => l.trim() && !l.startsWith('---------'))
    .slice(-30);

  return {
    round: roundNum,
    durationMs: Date.now() - startedAt,
    passed: checks.filter((c) => c.ok).length,
    total: checks.length,
    failed: checks.filter((c) => !c.ok),
    checks,
    errorLogLines: errLogs,
  };
};

const auditWithLocalLlm = async (summaryPayload) => {
  // 遵守本機 GPU 鎖檔，避免與 DSH / Hermes 衝突
  if (fs.existsSync(LOCAL_LOCK_PATH)) {
    const ageMs = Date.now() - fs.statSync(LOCAL_LOCK_PATH).mtimeMs;
    if (ageMs < 120_000) {
      return { ok: false, skipped: true, reason: 'local-llm-busy.lock held by another agent' };
    }
  }
  const systemPrompt = [
    '你是嚴格的 Android + WebView 品質稽核員。',
    '規則（零容錯）：',
    '1. 只要任何一輪有任何 failed 斷言，或 errorLogLines 出現 FATAL/Exception/crash，verdict 必須是 "FAIL"。',
    '2. 檢查跨輪耗時與各項細部數值是否有不穩定（flaky）或狀態漂移。',
    '3. 只輸出純 JSON，不要加任何 markdown 圍欄或額外文字，格式：',
    '{"verdict":"PASS"|"FAIL","flakeDetected":boolean,"criticalFindings":[string],"warnings":[string],"summaryZh":string}',
  ].join('\n');

  try {
    const res = await fetch(`${LOCAL_LLM_BASE}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer local',
      },
      body: JSON.stringify({
        model: LOCAL_LLM_MODEL,
        temperature: 0,
        max_tokens: 600,
        chat_template_kwargs: { enable_thinking: false },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: JSON.stringify(summaryPayload) },
        ],
      }),
    });
    if (!res.ok) return { ok: false, reason: `HTTP ${res.status}` };
    const data = await res.json();
    const raw = data?.choices?.[0]?.message?.content?.trim() || '';
    const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const parsed = JSON.parse(cleaned);
    return { ok: true, model: LOCAL_LLM_MODEL, audit: parsed };
  } catch (err) {
    return { ok: false, reason: String(err?.message || err) };
  }
};

const main = async () => {
  console.log(`=== 開始執行 ${ROUNDS} 輪嚴謹模擬器回歸測試（裝置：${SERIAL}，版本：${EXPECTED_VERSION}）===`);
  const rounds = [];
  for (let r = 1; r <= ROUNDS; r++) {
    console.log(`\n--- 第 ${r} / ${ROUNDS} 輪 ---`);
    rounds.push(await runRound(r));
  }

  const totalChecks = rounds.reduce((s, r) => s + r.total, 0);
  const totalPassed = rounds.reduce((s, r) => s + r.passed, 0);
  const allHardPassed = totalPassed === totalChecks;

  const report = {
    appVersion: EXPECTED_VERSION,
    serial: SERIAL,
    roundsRequested: ROUNDS,
    totalPassed,
    totalChecks,
    allHardPassed,
    rounds: rounds.map((r) => ({
      round: r.round,
      durationMs: r.durationMs,
      passed: r.passed,
      total: r.total,
      failed: r.failed,
      errorLogLines: r.errorLogLines,
    })),
  };

  console.log(`\n=== 硬斷言總計：${totalPassed} / ${totalChecks} 通過（${ROUNDS} 輪）===`);

  let llmVerdictOk = true;
  if (USE_LOCAL_LLM) {
    console.log(`\n=== 呼叫本地模型 ${LOCAL_LLM_MODEL} 進行嚴格跨輪稽核 ===`);
    const llmRes = await auditWithLocalLlm(report);
    console.log(JSON.stringify(llmRes, null, 2));
    if (llmRes.ok && llmRes.audit?.verdict !== 'PASS') {
      llmVerdictOk = false;
    }
  }

  if (!allHardPassed || !llmVerdictOk) {
    process.exit(1);
  }
};

main().catch((err) => {
  console.error('LOCAL EMULATOR QA ERROR:', err);
  process.exit(2);
});
