#!/usr/bin/env node
/**
 * 懸浮窗（HUD）端到端自動測試。
 *
 * 為什麼要自己寫一支：
 * TYPE_APPLICATION_OVERLAY 的視窗**不會**出現在 `uiautomator dump` 裡（實測只看到 launcher），
 * 所以不能靠無障礙樹抓按鈕。可行做法是：
 *   1) 請原生把「按鈕在螢幕上的座標」寫進 logcat（ACTION_DUMP_BOUNDS → tag=HUD_BOUNDS）
 *   2) 用 adb input tap 打那個座標
 *   3) 用 DeliveryEngine 的 logcat（command committed / revision）驗證狀態真的推進
 * 這樣就完全不依賴截圖人眼判斷，也不需要 Appium。
 *
 * 用法：node tools/overlay-e2e.mjs [--serial <adbSerial>]
 * 前置：APK 已安裝、模擬器已啟動。
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ADB = process.env.ADB || 'C:/Android/Sdk/platform-tools/adb.exe';
const PKG = 'com.deliveryassistant.app';
const MAIN = `${PKG}/.MainActivity`;

const args = process.argv.slice(2);
const serialIndex = args.indexOf('--serial');
const serialArgs = serialIndex >= 0 ? ['-s', args[serialIndex + 1]] : [];

const adb = (argv, { allowFailure = false } = {}) => {
  try {
    return execFileSync(ADB, [...serialArgs, ...argv], { encoding: 'utf8' });
  } catch (error) {
    if (allowFailure) return '';
    throw new Error(`adb ${argv.join(' ')} 失敗：${error.message}`);
  }
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${name}${detail ? `（${detail}）` : ''}`);
};

const logcat = (tag) => adb(['logcat', '-d', '-s', tag], { allowFailure: true });

/** 解析 tag=HUD_BOUNDS 的最後一筆 JSON。 */
const readHudBounds = () => {
  const lines = logcat('HUD_BOUNDS').split('\n').filter((line) => line.includes('{'));
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const start = lines[i].indexOf('{');
    try {
      return JSON.parse(lines[i].slice(start));
    } catch {
      // 繼續找上一筆
    }
  }
  return null;
};

/** 解析 tag=DeliveryEngineDump 的最後一筆快照 JSON。 */
const readEngineSnapshot = () => {
  const lines = logcat('DeliveryEngineDump').split('\n').filter((line) => line.includes('{'));
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const start = lines[i].indexOf('{');
    try {
      return JSON.parse(lines[i].slice(start));
    } catch {
      // 繼續找上一筆
    }
  }
  return null;
};

/** 解析 tag=DeliveryEngine 最後的 revision。 */
const readLastRevision = () => {
  const lines = logcat('DeliveryEngine').split('\n').filter((line) => line.includes('committed'));
  const last = lines[lines.length - 1] ?? '';
  const match = last.match(/revision=(\d+)/);
  return match ? Number(match[1]) : 0;
};

const main = async () => {
  console.log('== 1. 重置狀態並用「原生命令」開一趟（不經 WebView）==');
  adb(['logcat', '-c']);
  adb(['shell', 'am', 'force-stop', PKG]);
  adb(['shell', 'am', 'start', '-n', MAIN, '--ez', 'engineReset', 'true']);
  await sleep(2000);
  adb(['shell', 'am', 'start', '-n', MAIN, '--es', 'engineCmd', 'start_delivery',
    '--ei', 'count', '2', '--ez', 'engineDump', 'true']);
  await sleep(4000);
  const started = readEngineSnapshot();
  check('引擎開單成功（running、2 單）', Boolean(started && started.appState === 'running' && started.totalLegs === 2),
    started ? `state=${started.appState} legs=${started.totalLegs} rev=${started.revision}` : '沒有快照');

  console.log('== 2. 顯示 HUD（背景）並取得按鈕座標 ==');
  // 回桌面 → HUD 會由原生顯示（debug build 每次顯示都會輸出座標），不必再開 Activity。
  adb(['shell', 'am', 'start', '-n', MAIN]);
  await sleep(2500);
  adb(['shell', 'input', 'keyevent', 'KEYCODE_HOME']);
  await sleep(5000);
  let bounds = readHudBounds();
  // 若已自動精簡成圓圈，先點圓圈展開再重新讀座標。
  if (bounds && bounds.mode === 'simple') {
    adb(['shell', 'input', 'tap', String(bounds.rootX + Math.round(bounds.rootW / 2)),
      String(bounds.rootY + Math.round(bounds.rootH / 2))]);
    await sleep(2000);
    bounds = readHudBounds();
  }
  check('原生回報 HUD 座標', Boolean(bounds && bounds.mode), bounds ? `mode=${bounds.mode} state=${bounds.state}` : '沒有座標');

  const nextButton = bounds?.nextButton ?? null;
  check('HUD 上有「下一站／完成配送」按鈕', Boolean(nextButton),
    nextButton ? `(${nextButton.cx},${nextButton.cy})` : '按鈕不存在（可能還是待機版型）');

  if (nextButton) {
    console.log('== 3. 點 HUD 的下一站，驗證是原生引擎接手 ==');
    // 取座標時 App 曾回到前景（會把 HUD 收掉），所以先回桌面讓 HUD 重新出現再點。
    adb(['shell', 'input', 'keyevent', 'KEYCODE_HOME']);
    await sleep(2500);
    const revisionBefore = readLastRevision();
    adb(['shell', 'input', 'tap', String(nextButton.cx), String(nextButton.cy)]);
    await sleep(2500);
    const revisionAfter = readLastRevision();
    check('點擊後引擎 revision 增加', revisionAfter > revisionBefore, `${revisionBefore} → ${revisionAfter}`);

    adb(['shell', 'am', 'start', '-n', MAIN, '--ez', 'engineDump', 'true']);
    await sleep(3000);
    const after = readEngineSnapshot();
    check('狀態真的推進到下一單', Boolean(after && after.currentLeg >= 1),
      after ? `leg=${after.currentLeg + 1}/${after.totalLegs} rev=${after.revision}` : '沒有快照');
    check('第一單已標記完成', Boolean(after && after.orders?.[0]?.status === 'completed'),
      after?.orders?.[0]?.status ?? '未知');
  }

  console.log('== 4. 程序重啟後狀態仍存在 ==');
  adb(['shell', 'am', 'force-stop', PKG]);
  await sleep(1000);
  adb(['shell', 'am', 'start', '-n', MAIN, '--ez', 'engineDump', 'true']);
  await sleep(4000);
  const restored = readEngineSnapshot();
  check('重啟後仍讀到同一趟（未回到待機）', Boolean(restored && restored.appState !== 'idle'),
    restored ? `state=${restored.appState} rev=${restored.revision}` : '沒有快照');

  const failed = results.filter((item) => !item.ok);
  console.log(`\n== 結果：${results.length - failed.length}/${results.length} 通過 ==`);
  if (failed.length) {
    console.log('失敗項目：');
    for (const item of failed) console.log(`  - ${item.name}${item.detail ? `（${item.detail}）` : ''}`);
    process.exit(1);
  }
  console.log(`logcat tag：HUD_BOUNDS / DeliveryEngineDump / DeliveryEngine（adb logcat -s <tag>）`);
};

main().catch((error) => {
  console.error(error);
  process.exit(2);
});
