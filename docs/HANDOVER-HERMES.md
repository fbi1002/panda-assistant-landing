# 接單輔助程式 — 交接文件（給 HM / Hermes）

> 交接時間：2026-11-15 22:5x（Asia/Taipei）
> 交接原因：使用者回報「取消沒有辦法取消」「HUD 沒有正常動作」，要求交接給 HM 接手。
> 撰寫者：DSH（本機 Agent），請以本文件為事實基礎，**但所有結論都請自行重跑驗證**。

---

## 0. 一句話現況

核心功能（專法計價、逐單對帳、HUD 顯示與動作）在本機模擬器上都驗過；但**使用者實機體驗有問題**，
且「取消」與「HUD」兩項投訴我**無法在模擬器重現**（詳見 §6）。下一個接手者請優先取得**真機 logcat**。

---

## 1. 專案位置與版本

| 項目 | 值 |
|---|---|
| 主目錄 | `C:\dev\panda-helper` |
| 鏡像（只同步原始碼） | `K:\CODE\panda-helper` |
| 救援包（原始碼片段、舊 APK 解包、Codex 對話紀錄） | `K:\CODE\panda-run-helper` |
| 版本 | `V1.2.1.11`（versionCode `1202111`） |
| 最新 commit | `fec8c82` 之後的 HUD 修正（見 `git log --oneline -10`） |
| APK | `android/app/build/outputs/apk/debug/app-debug.apk`（debug 簽章，**不可對外發放**） |
| 測試 | `npm.cmd run test:hud` → 74/74 |
| 類型檢查 | `node node_modules\typescript\bin\tsc --noEmit` → 0 錯誤 |

---

## 2. 環境（照做才不會得到假失敗）

- **Windows PowerShell 5.1**（沒有 pwsh）；`.ps1` 需 `powershell -NoProfile -ExecutionPolicy Bypass -File`。
- 讀 UTF-8 檔請用 `[System.IO.File]::ReadAllText($p,[Text.Encoding]::UTF8)`，不要用 `Get-Content`（cp950 假亂碼）。
- **DNS 被導到 10.0.0.1**：對外需經 `http://127.0.0.1:8877`（腳本 `K:\CODE\panda-run-helper\tools\dnsproxy.mjs`）。
- Gradle（無 gradlew）：
  `C:\Users\fbi10\.gradle\wrapper\dists\gradle-8.11.1-all\2qik7nd48slq1ooc2496ixf4i\gradle-8.11.1\bin\gradle.bat`
  需 `JAVA_HOME=C:\Program Files\Eclipse Adoptium\jdk-17.0.18.8-hotspot`、`ANDROID_HOME=C:\Android\Sdk`。
- adb：`C:\Android\Sdk\platform-tools\adb.exe`；AVD `Pixel_6_API_35`（啟動：
  `C:\Android\Sdk\emulator\emulator.exe -avd Pixel_6_API_35 -no-window -no-audio -no-boot-anim -gpu swiftshader_indirect`）。
- `adb shell am start ... --es dispatchAction "start_delivery:105\|2"`：`|` 會被 sh 吃掉，要跳脫。

### 建置 + 安裝（完整流程）

```powershell
cd C:\dev\panda-helper
node node_modules\typescript\bin\tsc --noEmit
npm.cmd run test:hud
npm.cmd run build
node scripts\android-sync.mjs
cd android
& "C:\Users\fbi10\.gradle\wrapper\dists\gradle-8.11.1-all\2qik7nd48slq1ooc2496ixf4i\gradle-8.11.1\bin\gradle.bat" --no-daemon assembleDebug
adb install -r -d app\build\outputs\apk\debug\app-debug.apk
```

> **安裝後務必 `adb shell pm clear com.deliveryassistant.app` 再啟動**。
> 實測：直接覆蓋安裝後 WebView 會拿到舊資產，出現「畫面空白只剩 HUD」的假故障（我這次也被騙過一次）。

---

## 3. 架構地圖

```
Next.js 15 (static export)  ──build──▶  out/  ──android-sync──▶  android/.../assets/public/
        │
        └─ public/native-bridge.js  偽造 window.Capacitor，轉呼 window.DSHBridge.request()
                                        │
MainActivity (WebView + WebViewAssetLoader + NativeBridge)   ← 唯一 Java 入口
                                        │
HudOverlayService (TYPE_APPLICATION_OVERLAY)  ── 顯示 HUD、HUD 編輯器、動作佇列
```

| 檔案 | 責任 |
|---|---|
| `src/app/page.tsx` | 主狀態機（idle/running/queue/history/settings）、HUD payload、結算、快照 |
| `src/features/delivery/main/lib/rate-rules.ts` | **計價中心**：45 地板、每分鐘 4.0833、ceil 0.1、`calcOrderPayout` |
| `src/features/delivery/main/lib/offer-evaluation.ts` | 單筆評估：`model`（platform/legacy）、`platformExpectedReward`、`legalMinimumReward` |
| `src/features/delivery/main/lib/run-utils.ts` | `buildRunBreakdown`（逐單下限）、CSV（22 欄）、`applyRunEdit` |
| `src/features/delivery/main/hud/hud-controller.ts` | 動作字串解析、去重、自動精簡判定 |
| `android/.../HudOverlayService.java` | 覆蓋層、按鈕、編輯器（內建數字鍵盤）、動作佇列、看門狗 |
| `android/.../MainActivity.java` | WebView、資產載入、橋接、權限 |

---

## 4. 已完成且驗過的功能

1. **專法計價**：每單 `max(45, 4.0833×分鐘)`、進位 0.1、小費排除、30 秒規則、格式 `start_delivery` 動作。
2. **平台對照**：`最終發放 = max(預估, 實際)`、跨行費 10 元/期、`platformExpectedReward`/`platformRewardGap`。
3. **逐單對帳**：`buildRunBreakdown` 每單各自算服務分鐘/下限/報價/差額；戰績逐單顯示「對帳」列與接單/完成時間；CSV 22 欄。
4. **HUD**：full/simple 版型、開始/下一站/完成/加單、動作去重、隱藏除錯面板（`?hudDebug=1`）、位置記憶、拖曳夾邊界、長按確認（完成）、送出確認 Toast 與 4 秒逾時警告。
5. **計時**：服務期間從**接單**起算（HUD 與主程式預設往前 30 秒）；快照還原不把關閉期間算進工時。
6. **UI**：介面縮放 85/100/115/130%、金額/時間顯示、疊單只輸入一個總額。

---

## 5. 使用者的明確要求（務必遵守）

1. **疊單 = 一個金額內含多單**：接單當下只看得到一個總額 → **不要**要使用者逐單輸入金額。
2. **夾單 = A 單取餐後再派一單**：追加即可，金額各自獨立。
3. **第二單通常是 45 元底價順路單**（所以 110 = 45 + 65，達標線 ≈ 26.9 分）。
4. **接單 30 秒內填完**：HUD 輸入要快，但**不要再加一堆按鍵**（曾因加常用金額/接單時間選項被否決）。
5. 回覆用繁中、要具體證據（路徑、行號、指令輸出）；不要用推測填空。

---

## 6. 使用者回報的兩個問題（我的診斷與狀態）

### 6.1 「第一沒有辦法取消」

- **原因**：設定 `longPressConfirmEnabled` 預設開啟時，取消／完成是 `LongPressActionButton`（需按住 0.9 秒），
  但按鈕上**沒有任何提示**，單擊完全沒反應 → 使用者認為壞了。
- **已做**：按鈕加上「長按」字樣（`RunFooterActions.tsx`）；HUD 完成鈕單擊會 Toast 提示。
- **另一個真 bug（已修）**：`handleCancelRun()` 先 `setPendingUndo(...)` 再 `resetRunState()`，
  而 `resetRunState()` 內部會 `setPendingUndo(null)` → **取消成功但無法復原**。已改為先重置再寫入快照。
- **驗證**：模擬器長按取消 → 回到待機（`reports/chk-3-cancel.png`）。復原列待 HM 再驗一次。

### 6.2 「HUB 沒有正常動作」

- **我無法重現**：在 Pixel 6 API 35 模擬器上，HUD 開始/下一站/完成/加單、長按確認、Toast、位置記憶都正常
  （證據：`reports/hud-*.png`、`addon-*.png`、`multi-*.png`、logcat `consumeHudAction -> [...]`）。
- **曾出現的「畫面空白只剩 HUD」**：確認是**覆蓋安裝後 WebView 拿舊資產**造成，`pm clear` 後就正常（§2 已註記）。
- **請 HM 優先取得真機資訊**（沒有這些就是猜）：
  ```powershell
  adb logcat -d | findstr "HudOverlayService consumeHudAction DSHBridge chromium"
  adb shell dumpsys window windows | findstr /i "deliveryassistant APPLICATION_OVERLAY"
  adb shell dumpsys package com.deliveryassistant.app | findstr versionName
  ```
  並確認：手機廠牌型號、Android 版本、是否有開省電/自啟動限制、懸浮窗權限是否真的開。
- **已知會失效的情境（非 bug，Android 設計）**：`HIDE_NON_SYSTEM_OVERLAY_WINDOWS`
  （系統設定、權限頁、銀行 App）會強制隱藏非系統懸浮窗，任何 App 都無法覆蓋。

---

## 7. 接手後請先做的 6 件事

1. `git log --oneline -10` + `git status` 確認工作樹與我交出的 commit 一致。
2. 跑 §2 的四道驗證（tsc / tests / build / assembleDebug），確認 74/74 與 0 錯誤。
3. 用 §2 流程重裝 **且 `pm clear`**，走一次：HUD 開始配送 → 下一站 → 長按完成 → 戰績看逐單對帳。
4. 用真機（使用者手上的 S25 Plus 或其他）跑 §6.2 的 logcat 指令，定位「HUD 沒動作」的真正原因。
5. 驗「取消 → 8 秒內復原」是否出現復原列（我修的 undo 順序）。
6. 把結果寫回本文件 §9（交接紀錄）。

---

## 8. 不要亂動的地方

- `rate-rules.ts` 的 `legalPerMinuteRate = 4.0833`、`legalMinBasicRewardPerOrder = 45`、`rewardRoundUpToTenth`：
  是依 foodpanda 2026-10-26～11-08 明細反推並與使用者確認過的數字。
- `RATE_RULES_ACT_20260721.placeholder = true`：`fixedFee/singleBaseCost/addonBaseCost/addonRiskFee/addonHiddenDistanceRiskFee`
  仍是過渡值（platform 模式輸出已歸零，但物件數字未改）。
- 疊單的「逐單金額」欄位是**本程式平均拆分**，不是平台事實（對帳以「趟次總收入」為準）。
- 不要把 `Run.id` 改成 uuid：`parseRunDate` 依賴 `run-<epoch ms>` 格式。

---

## 9. 交接紀錄（HM 填寫）

| 日期 | 項目 | 結果 | 備註 |
|---|---|---|---|
| | | | |

## §9 交接紀錄

### 2026-11-16（HM 接手）

**D1 恢復舊版訊息頁**
- 新增 `src/features/delivery/main/lib/message-templates.ts`（舊 APK 五則預設範本原文、單號占位符規則、遷移）。
- 新增 `src/features/delivery/main/components/views/MessagesView.tsx`（單號選填、新增／編輯／刪除、點卡片複製、toast 已複製／失敗提示）。
- `page.tsx`：底部導覽五格（算單／佇列／訊息／戰績／設定）、`PersistedData.messageTemplates`、
  `storage-keys.ts` 新增 `LEGACY_AGE_KEYS`（v27～v22 回找）。
- 遷移：v28 有陣列就沿用（含空陣列）；沒有才回找舊 key；都沒有才補五則預設。原本程式沒有這個欄位，
  每次寫檔會把舊範本吃掉，這次一併修掉。
- 測試：`src/lib/message-templates.test.ts`（11 條）。

**跑單中保留底部分頁**
- `page.tsx` 移除「跑單中隱藏 nav」的條件；`RunFooterActions` 操作列上移到 nav 之上（`bottom: 5.8rem`），
  `main` 底部留白 `pb-32`。切到訊息／佇列再回算單，訂單、站點、計時都接續（實測 00:38 → 00:47）。

**佇列逐筆時間與金額**
- 新增 `src/features/delivery/main/lib/order-display.ts`（配送中／待送／已完成、已服務／已接單／實際用時、預估或未提供、本單報價或待補、本單試算）。
- `SortablePendingOrderCard` 改吃整筆 Order；`QueueView` 新增「配送中」卡片與 `now`／`rules` props；已完成區塊改顯示實際用時＋本單報價＋試算。
- `Order.feeSplit`：只輸入總額、逐單分攤時標「分攤估計」。
- 測試：`src/lib/order-display.test.ts`（7 條）。

**完整版 HUD 以本單為主**
- `page.tsx` hudDisplay 新增 `legText／legElapsedText／legFeeText／legTrialText／runTotalText`。
- `HudOverlayService`：大字＝本單報價；第二行＝第幾單／共幾單＋已服務＋本單試算；第三行＝整趟金額／時間＋每分每時。

**驗證**
- `tsc --noEmit` 0 錯誤；`npm run test:hud` 106/106；`next build` 成功；`gradle assembleDebug` BUILD SUCCESSFUL。
- APK：`android/app/build/outputs/apk/debug/app-debug.apk`
  SHA256 `5a6d2e94f86e3fdb299866a223cf12a01fb9ad3298f9ba2f833ba690f507a5f7`。
- 模擬器 Pixel 6 API 35：跑單中五格分頁可見、切頁後計時接續、佇列顯示「配送中 本單報價 $52.50 分攤估計 已服務 00:38 本單試算 $45.00／待送 已接單 00:38」、
  HUD 背景顯示「$52.50／第 2 / 2 單 已服務／本單試算 $45.00／整趟 $105.00」。
- 待驗收：18 分／24 分的長時間情境（未在實機等 18 分鐘）、逐單不同金額（介面目前只能輸入總額或經 HUD 逐單）、
  背景 HUD 計時（WebView 節流，原生端目前吃推播字串，未自行每秒跳秒）、小螢幕／放大字體版面。

### 2026-11-16 晚間（HM 接手，第二段）

**跑單中保留底部分頁**
- `page.tsx` 拿掉「跑單中隱藏 nav」；`RunFooterActions` 上移到 `bottom: calc(5.8rem + safe-area)`；`<main>` 改 `pb-32`。
- 修掉一個會咬人的 bug：原本「開始跑單」的 sticky 列壓在分頁列上，點「訊息」會誤觸開始跑單。

**主畫面「送達」按鈕修好、重複按鈕移除**
- 根因：`handleDeliverOrder` 只把 `status` 改成 completed，沒有推進 `currentLegIndex`，畫面停在原地＝看起來沒作用。
- 現在當前站點走跟「下一單」同一條路徑（含 undo 快照、推進、最後一單結算）；佇列裡非當前站點只標記完成。
- 面板上的重複「送達」按鈕已移除，送達／換站統一由下方「下一單／完成」操作。

**佇列逐筆時間與金額**
- 新增 `src/features/delivery/main/lib/order-display.ts`：配送中／待送／已完成、已服務／已接單／實際用時、預估或未提供、預估金額、實際金額、實際算式、實領。
- `Order.feeSplit`：只輸入整批總額時逐單標「分攤估計」。
- 佇列新增「配送中」卡片（不可拖曳、highlight）；已完成區塊改顯示實際用時＋本單報價＋實際金額。
- 測試：`src/lib/order-display.test.ts` 12 條。

**金額語意（使用者 2026-11-16 最終定調）**
- 使用者輸入的是**平台預估金額**；實際金額＝`max(45, 4.0833 × 服務分鐘)` 進位 0.1，會隨時間遞增；實領＝`max(預估, 實際)`。
- 佇列卡片三塊：預估金額／**實際金額（主角，45 元起累計）**／實際算式；實際超過預估時多一行「已超過預估 $x，實領取實際（+$y）」。
- 介面目前把這個數字叫「實際金額」（使用者說名稱未定，可能改成計時金額／累計金額／目前可領）。

**完整版 HUD 以本單為主**
- 大字＝實際金額；第二行＝第幾單／共幾單＋已服務時間；第三行＝預估金額；第四行＝整趟金額／整趟時間＋每分每時。
- payload 新增 `legText / legElapsedText / legActualText / legEstimateText / legFeeText / runTotalText`。

**驗證**
- `tsc --noEmit` 0；`npm run test:hud` **111/111**；`next build`；`gradle assembleDebug` 全綠。
- 實機（Pixel 6 API 35）：跑單中五格分頁可見、切頁計時接續（00:38→00:47）；佇列卡片三塊金額與算式可讀；
  HUD 背景顯示「$45.00／第 1 / 2 單 已服務 01:13／預估 $52.50／整趟 $105.00」。
- commits：`9af7fd6`（分頁／佇列／HUD 第一版）、`5a757a5`（金額三塊）、`b5ccd00`（實際金額當主角）。
- APK：`android/app/build/outputs/apk/debug/app-debug.apk`
  SHA256 `BBA18424F75780ACBFF9BC0BB2CBA716F4BD0B74B11D02168882E3CCA415CADC`。

**待驗收（未完成，下一次接手先看這裡）**
1. 逐單不同金額的輸入入口：目前只能輸入整批總額（分攤估計）或經 HUD 逐單金額；要讓 A 53.09／B 61.26 各自帶入，需要在佇列卡加「改這筆金額」。
2. 18 分／24 分鐘的長時段流程：算法有單元測試（18 分→$73.50、14 分→$57.20 但實領 $61.26），實機沒有真的等 18 分鐘；想把快照時間往前推來模擬，但 WebView 重載會把快照寫回去，模擬沒生效。
3. 背景 HUD 計時：原生端目前吃主程式推來的字串，WebView 被節流時畫面會凍結（截圖出現過整趟 00:20 的凍結值）。要原生自行依時間戳跳秒＝原本列的 A2 工程。
4. 小螢幕／放大字體：只確認一般字級下操作列與分頁列都在，沒有逐一切放大比例驗。
5. 舊 APK 自訂範本的升級：用注入舊資料＋單元測試驗過，沒有拿真實舊 APK 的自訂範本升級一輪。
6. 「實際金額」這個名稱待使用者定案（計時金額／累計金額／目前可領）。
