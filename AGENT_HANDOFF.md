# AGENT_HANDOFF — Foodpanda 接單輔助工具

> 產生：2026-11-27（DSH 工作階段）｜更新：2026-11-29（路徑統一）｜專案：`D:\code\接單輔助程式`
> 本檔是斷點續作的唯一入口。**裡面的「已完成」都有對應 commit 或可重跑的驗證指令**；
> 沒有驗證過的一律標「未驗證」，不寫成已完成。

> ⚠️ **2026-11-29 路徑已統一**：原本的 `C:\dev\panda-helper` 已整併進 `D:\code\接單輔助程式` 並刪除，
> `C:\dev` 整個移除。這裡**同時是 git 專案根目錄**，所有指令直接在此執行。
> 因為路徑含中文，`android/gradle.properties` 需要 `android.overridePathCheck=true`，
> 否則 AGP 會直接擋下建置（詳見 §8 地雷）。

> 📘 **要看「有哪些功能、規則怎麼算」請讀 `功能規格-20261129.md`**（2026-11-29 新增）。
> 本檔是「怎麼接手／改過什麼」，功能規格檔才是「這個 App 到底做什麼」。
> 該檔已把 22 個核心模組全部補到「有說明或指向」（原先是 8/22），
> 並誠實標出仍無單元測試的 4 個模組與 3 個未解風險。

> 🚀 **2026-11-28：Antigravity 接手包已產出 → `ANTIGRAVITY-接手包.md`**
> 內含環境實測值、**沒有 gradle wrapper** 的絕對路徑解法、五個地雷、
> 接手事項 H1–H8（每項有通過標準）、建議事項 D1–D9（含 P0 與紅線）。
> 交接給 Antigravity 時**先給它那一份**，本檔作為技術細節補充。

---

## 1. 專案現況（已核實）

| 項目 | 實際值 | 怎麼核實 |
|---|---|---|
| 版本 | `1.2.1.14`（versionCode `1202114`） | `node scripts/verify-version.mjs`（PASS） |
| Git | 以 `git log --oneline -1` 為準（本次更新後的行） | `git log --oneline -5` |
| 工作區 | `data/payslip-library.json`、`tsconfig.tsbuildinfo`（刻意不提交）；另 2026-11-28 新增 `ANTIGRAVITY-接手包.md`、`docs/agent-handoff/`（**應提交**） | `git status --porcelain` |
| 單元測試 | **195 / 195**（147 原有 + 17 估時 + 31 歸檔/手打來源） | `npm run test:hud` |
| Android 建置 | `assembleDebug` 成功 | **專案沒有 gradle wrapper**，須用絕對路徑 `& "C:\Users\fbi10\.gradle\wrapper\dists\gradle-8.11.1-all\2qik7nd48slq1ooc2496ixf4i\gradle-8.11.1\bin\gradle.bat" -p android assembleDebug`（詳見 §9） |
| 模擬器驗收 | **83 / 83**（5 情境 45 + t13 14 + t14 9 + t15 9 + t16 6） | `python %TEMP%\runall.py`、`t13.py`、`t14.py`、`t15.py`、`t16.py` |
| 歷史資料庫 | 71 筆 / 2 天（2026-11-23、2026-11-25），去重 33 筆重複下載 | `node tools/battle-library.mjs --dir "G:\我的雲端硬碟\接單輔助程式\資料庫"` |
| 實機 | **未驗證** | 無實機 |

架構（現場確認）：Next.js 15 靜態輸出 → `out/` → `scripts/android-sync.mjs` → `android/app/src/main/assets/public` → WebView。
原生 `DeliveryEngine`（SQLite）為訂單狀態唯一真相來源，`HudOverlayService` 廣播 `engineSnapshot`；
前端以 `sync_state`（全量覆寫）回寫引擎。純函式層在 `leg-progress.ts`。

---

## 2. Agent 能力矩陣（本次實測，非假設）

| 代理 | 可用？ | 實測證據 | 限制 |
|---|---|---|---|
| **DSH（本代理）** | ✅ 就是目前這個工作階段 | 直接有 shell / 檔案 / adb / gradle | 有上下文與額度上限，需斷點 |
| **子代理（Spawn，最多 5 並行）** | ✅ | 本階段成功派工 | 各自獨立 context，**看不到彼此狀態**；回報必須用 `git diff` 覆核 |
| **Hermes Agent（HM）** | ✅ | `C:\Users\fbi10\AppData\Local\hermes-sbx\se-20261011-150954\home\bin\hermes.exe --help` 有 `-z PROMPT`（one-shot）／`--yolo`／`-t TOOLSETS` | 自己是完整 agent，會**獨立改檔**；不可與我同時改同一檔 |
| **本地 LLM（llama.cpp）** | ✅ | `C:\llama.cpp\build\bin\llama-cli.exe`；模型 `gpt-oss-20b-Q4_K_M.gguf`、`Qwen3.5-9B-Q6_K.gguf` | 20B 在 16GB VRAM 邊緣，只適合短輸入短輸出；用於文件整理與摘要 |
| **Codex CLI** | ❌ **不可用** | `Get-Command codex` 找不到；只有 `~/.codex` 狀態目錄，無執行檔 | 無法呼叫，故「Codex 總控」職責由 DSH 執行並如實記錄 |

> 規則（沿用過往教訓）：任何代理說「已完成」，一律以 `git status` / `git diff` / 重跑測試為準。
> 曾發生子代理回報改了 `HudOverlayService.java`、帶行號，但 `git diff` 顯示檔案沒動 → 該次作廢、改由 DSH 重做。

---

## 3. P0 已確認根因與修法（**已修、已驗**）

| # | 問題 | 根因 | 修法 | 位置 |
|---|---|---|---|---|
| P0-1 | 完成配送後戰績沒新增 | 收工寫入時讀到 stale closure 的舊 state，`duration` 變 0；HUD 觸發的 `complete_leg` 走 `completeCurrentLeg()` 繞過 `handleLegComplete()`，`pendingUndo` 沒建立 | 改以 `latestRunRef` + `commitRunToHistory()` 讀最新狀態；`complete_leg` 改走 `handleLegComplete()` | `src/app/page.tsx` |
| P0-2 | 完成後數值沒重置 | HUD idle 時只廣播新 payload，沒清 `legText/legFeeText/legActualText/legElapsedText`；遲到的 `engineSnapshot` 又把它寫回跑單中 | idle 時主動清四個欄位；`engineIdleSinceMs` 5 秒內以引擎為準；`displayPayload` 先於 engine 區塊賦值 | `HudOverlayService.java` |
| P0-3 | HUD／主介面／佇列頁不同步 | 前端與引擎各自維護訂單狀態，指令式事件（start/next/complete）會漏 | 引擎為唯一真相來源；前端改用 `sync_state` 全量覆寫；`adoptEngineSnapshot` 加 revision guard | `page.tsx`、`DeliveryEngine.java`、`leg-progress.ts` |
| P0-4 | 復原後再完成一次，整趟戰績消失 | `finishedRunKeyRef` 幂等鍵在復原時沒清 | `handleUndo` 清鍵；型別改 `number \| null` | `page.tsx` |
| P0-5 | 夾單時算單面看不到第 2 單 | 算單面只有「當前站點」視角 | `RunningPanel` 新增逐單清單與 `onDeliverOrder`；完成非當前單不推站點 | `RunningPanel.tsx`、`page.tsx` |

驗證證據：`%TEMP%\report3/8/9/10/11.json`；說明見 `修正報告-20261126-HUD同步.md` 第七節。

---

## 4. 共用資料契約（以**現有實際型別**為準，`src/features/delivery/main/types.ts`）

已存在、直接沿用，**不要另創第二套**：

```
Order          { id, fee, estTime, status, startTime, acceptedAt?, actualDuration, feeSplit? }
RunBreakdownItem { fee, duration, cpm, serviceMinutes?, legalMinimum?, payout?, completedAt?, acceptedAt? }
Run            { id, time, fee, duration, estimatedDuration, estKm, distanceKm, distanceSource,
                 vehicleId, variableCostPerKm, variableCostTotal, netProfit, orderCount, cpm,
                 breakdown[], estimatedReward?, actualReward?, payoutAdjustment?, platformPaid?,
                 startedAt?, endedAt? }
```

概念 → 現況對照：

| 概念欄位 | 現況 | 結論 |
|---|---|---|
| `orderId` | `Order.id`（前端產生） | ✅ 已有 |
| `orderState` | `Order.status` + 引擎 `appState` | ✅ 已有 |
| `estimatedMinutes` | `Order.estTime`（分） | ✅ 已有 |
| `estimateSource` | ✅ `Order.estTimeSource` + `RunBreakdownItem.estimateSource`（`platform` / `history` / `manual`） | 本輪已加 |
| `isManualOverride` | 由 `estimateSource === 'manual'` 推得，**不另開欄位**（避免兩份真相） | 本輪已定案 |
| `completedAt` | `RunBreakdownItem.completedAt`、`Run.endedAt` | ✅ 已有 |
| `archiveDate` | `runArchiveDateKey(run)` 以 `Asia/Taipei` 推導，**不搬資料** | 本輪已完成 |
| `saveStatus` | ✅ `idle` / `saving` / `error`（`page.tsx` `SaveStatus`，畫面有提示與重試） | 本輪已完成 |

歸檔判定順序（`archive-date.ts`）：`endedAt` → `breakdown[].completedAt` 最大值 → `startedAt` → `''`。
晚接／跨午夜的單一律以**完成時間**歸檔（23:55 接、00:10 完成 → 算隔天），且**不搬動既有資料**，
因此在沒有分鐘級時間戳的舊資料上只會「少算到今天」，不會重複計入。

---

## 5. 檔案負責範圍（避免同時編輯衝突）

| 範圍 | 主責 | 檔案 |
|---|---|---|
| React 訂單狀態／戰績／整合 | **DSH** | `src/app/page.tsx`（唯一整合點，任何代理都不得與 DSH 同時改） |
| 純函式模組（新檔） | 子代理 A | `src/features/delivery/main/lib/estimate-source.ts` + `src/lib/estimate-source.test.ts` |
| 純函式模組（新檔） | 子代理 B | `src/features/delivery/main/lib/archive-date.ts` + `src/lib/archive-date.test.ts` |
| 資料分析與文件 | Hermes Agent | `docs/agent-reports/*.md`（只寫這個資料夾） |
| Android 原生 | DSH（本輪不派工） | `android/app/src/main/java/...` |

---

## 6. 進度看板

| Phase | 內容 | 狀態 |
|---|---|---|
| 0 | 備份與盤點、能力矩陣、資料契約 | ✅ 本檔 |
| 1 | P0 戰績儲存修復 | ✅ 完成（P0-1、P0-4） |
| 2 | P0 HUD 重置修復 | ✅ 完成（P0-2、P0-3、P0-5） |
| 3 | P1 預估時間（來源標記＋人工優先＋新單恢復） | ✅ 完成 |
| 4 | P1 每日戰績歸檔與日期切換 | ✅ 完成 |
| 5 | 全面驗收、APK、交接 | ✅ 完成（83 / 83） |
| — | T05 儲存失敗注入（`saveStatus`） | ✅ 完成（t15：9 / 9） |

### 3.1 Phase 3 / 4 期間新抓到的真 bug（都已修、已驗）

| # | 症狀 | 根因 | 修法 |
|---|---|---|---|
| B-1 | 算單面手打的分鐘數，下次改金額就被歷史推估蓋掉 | 手打路徑只 `setEstTimeInput`，沒把來源改成 `manual` | 新增純函式 `nextSourceOnTypedInput(typed, autoMinutes)`，`page.tsx` 以此為唯一判定點 |
| B-2 | 手動 35 分開單後，單子被記成「歷史推估」 | `startDeliveryWith` 的 `useCallback` 依賴陣列**漏了 `estTimeSource`**，閉包永遠讀到初始值 `history` | 補依賴 + `handleStartDelivery` 明確傳入 |
| B-3 | 開單後來源一定會被打回 `history` | `adoptEngineSnapshot` 由引擎 snapshot 重建訂單時**丟掉** `estTimeSource`（引擎沒有這個欄位） | 用 id 從 `latestRunRef` 接回前端語意欄位（與 `feeSplit` 同法） |
| B-4 | 戰績 breakdown 沒有來源紀錄 | 手動組 breakdown 物件時漏寫 `estTimeSource` | 補上 `estTimeSource: order.estTimeSource` |
| B-5 | 戰績存檔失敗時資料被靜默丟掉 | `writeJson` 吞掉例外、回傳 `undefined`；`finishRun` 先清畫面 | `writeJson` 回傳 boolean；新增 `SaveStatus` 狀態機 + `pendingFinalizeRef`，**寫入成功才清畫面**，失敗顯示紅條與「重試儲存」 |
| B-6 | 戰績匯出檔解析錯誤（外部工具） | `battle-library.mjs` ①小時取到分鐘分組 ②只認 `*.csv`（Google 下載無副檔名）③逗號硬切忽略引號 ④重複下載未去重 | 改用 `splitCsvLine`、副檔名嗅探、`趟次ID#第幾單` 去重；現為 71 筆 / 2 天 |
| B-7 | 收班後 App 開著過午夜，隔天早上「今日」還停在昨天 | `todayDateKey` 只在渲染時算一次，沒有任何換日觸發 | `useState` + 每分鐘 tick + `visibilitychange` 立即重算；只改「今天是哪天」，不動歷史資料 |

> B-1~B-3 是同一條線的連續三層，任何一層漏掉，來源標記都會失真（而且使用者無從察覺），
> 所以三層都要有驗證，不能只修最上面那層。

---

## 7. 下一步（接手者照做）

```powershell
cd D:\code\接單輔助程式
git log --oneline -5
git status --porcelain                # 只該有 data/payslip-library.json、tsconfig.tsbuildinfo
npm run test:hud                      # 195 / 195
node scripts/verify-version.mjs       # PASS
npx tsc --noEmit                      # 無輸出＝乾淨
# 模擬器回歸（需 emulator 已開，adb install -r 之後）
python %TEMP%\runall.py               # 45 / 45
python %TEMP%\t13.py                  # 14 / 14（估時來源三態）
python %TEMP%\t14.py                  # 9 / 9（每日歸檔）
python %TEMP%\t15.py                  # 9 / 9（存檔失敗注入）
python %TEMP%\t16.py                  # 6 / 6（跨午夜自動換日）
```

剩下沒做的（誠實列出，不要當成已完成）：

1. **HUD 浮層的原生端沒有顯示估時來源**。引擎 snapshot 沒有 `estimateSource` 欄位，
   要在浮層上顯示就得動 `DeliveryEngine` 的 schema（新欄位 + migration），屬於本輪「不新增 DB」的禁止範圍，因此刻意不做。
   目前來源在算單面與跑單面板顯示；HUD 送出的分鐘數一律記為 `manual`（使用者是照平台顯示手打的）。
2. **`HudOverlayService` 沒有自動化測試**（只有模擬器端到端斷言）。
3. **`npm run lint` 無 ESLint 設定**，跑不起來，非本輪範圍。
4. **`K:\CODE\panda-helper` 鏡像已過期**（停在 11-22，沒有 `leg-progress.ts`），若要使用需重新同步。

---

## 8. Antigravity 接手（2026-11-28 新增）

**先讀 `ANTIGRAVITY-接手包.md`**，那份是給接手者的完整入口（接手事項 H1–H8 + 建議事項 D1–D9 + 紅線）。本節只做重點摘錄與差異說明。

### 8.1 環境實測值（本機，2026-11-28 實跑）

| 項目 | 值 |
|---|---|
| Node / npm | `v24.14.0` / `11.9.0` |
| Java | Temurin `17.0.18` |
| `ANDROID_HOME` | `C:\Android\Sdk` |
| adb | `C:\Android\Sdk\platform-tools\adb.exe`（v37.0.0） |
| emulator | `C:\Android\Sdk\emulator\emulator.exe` |
| AVD | `Pixel_6_API_35`、`Samsung_S25_Plus_API35` |
| Python | `3.10.11` |

### 8.2 沒有 gradle wrapper（重要）

專案內**沒有** `gradlew` / `gradlew.bat` / `gradle/wrapper/`。`./gradlew` 會直接失敗。
唯一驗證過可用的建置指令：

```powershell
& "C:\Users\fbi10\.gradle\wrapper\dists\gradle-8.11.1-all\2qik7nd48slq1ooc2496ixf4i\gradle-8.11.1\bin\gradle.bat" -p android assembleDebug
```

### 8.3 本輪（非功能）修正

| 項目 | 問題 | 處置 |
|---|---|---|
| `scripts/agent-handoff.mjs` | 產出的 guardrails 指向**不存在的資源**：`docs/codex-prompting-standard.md`、`npm run smoke:android:serial` | 改為指向 `AGENT_HANDOFF.md` / `功能規格-20261129.md` 與實際存在可用的 `scripts\run-android-smoke-serial.ps1`；已重新生成 `docs/agent-handoff/latest.md` / `latest.json` |
| `交接-20261128\HANDOFF.json` | `apk.sha256` 與 `bytes` 是舊值（`0C9BE85D…` / `5267326`），與實際 APK 不符 | 依實際檔案重算（`d3579a1b…` / `5267450`），並同步 `SHA256SUMS.txt` |
| 本機 PowerShell | `npm` 會因執行原則被擋（`npm.ps1 cannot be loaded…`） | 文件一律改用 `& "C:\Program Files\nodejs\npm.cmd"` 或 `npx tsx --test src/lib/*.test.ts` |

### 8.4 五個地雷（完整說明見 `ANTIGRAVITY-接手包.md` §H4）

1. **AGP 不支援非 ASCII 路徑** → 靠 `android.overridePathCheck=true`，**不要刪**。
2. **`交接-*/` 被 `.gitignore` 忽略** → 交付物不在版控，別以為 `clone` 會有。
3. **`K:\CODE\panda-helper` 已過期** → 不可當基準。
4. **PowerShell 少了 `$` 的 `>$null`** 會靜默產出 `null` 垃圾檔。
5. **`npm` 在 PowerShell 需走 `npm.cmd`**。

---

## 8. 路徑統一與地雷（2026-11-29）

### 做了什麼
`C:\dev\panda-helper` → `D:\code\接單輔助程式`（**合併**，非單純搬移；該資料夾原本已有 `交接-*`、`V1.0`、`README.txt`）。
做法是「先複製、驗證、才刪來源」，驗證項目：

| 驗證 | 結果 |
|---|---|
| robocopy 檔案數 | 27971 複製、0 失敗 |
| `git ls-files -s` 索引比對（含 blob hash / mode） | 185 檔**逐位元一致** |
| `git fsck` | 無錯誤 |
| `tsc --noEmit` / `test:hud` / `verify-version` | 全綠 |
| `gradle clean` + `assembleDebug` | 成功（清快取重建，非命中舊產物） |
| 模擬器回歸 83 項 | 83 / 83 |

### 地雷 1：AGP 拒絕非 ASCII 專案路徑（會直接讓建置失敗）
```
Android Gradle plugin does not support non-ASCII project paths on Windows
```
`D:\code\接單輔助程式` 含中文，AGP 會擋。解法是在 `android/gradle.properties` 加：
```properties
android.overridePathCheck=true
```
這條是「已用 clean build + 模擬器實測過」才留著的，不是照抄。
**若日後 AGP 升級後建置失敗、錯誤指向 aapt2／資源編譯，優先懷疑這一條。**

### 地雷 2：交付資料夾就是 git 根目錄
`交接-20261126/`、`交接-20261128/`、`V1.0/`、`README.txt` 現在位於 repo 根目錄下，
已加入 `.gitignore`，避免 `git status` 被大量文件與 APK 污染。**不要把它們 commit 進去。**

### 地雷 3：`android/nul` 這種檔名
路徑越深、又含中文時，少數工具會產生 `nul` 這類保留名檔案（`cmd` 無法刪除）。
真的遇到時用 `\\?\D:\...\nul` 或 `robocopy /MIR` 空目錄覆蓋處理，不要用一般 `Remove-Item`。
（本次在 `C:\dev` 就清掉了一個 123 KB 的 `null` 垃圾檔，是早期指令重導向寫錯造成的。）
