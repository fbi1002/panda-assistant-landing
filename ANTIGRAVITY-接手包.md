# Antigravity 接手包

- **專案**：熊貓跑單輔助（Foodpanda 接單輔助工具）
- **專案路徑**：`D:\code\接單輔助程式`（唯一路徑，`C:\dev\panda-helper` 已移除）
- **版本**：`1.2.1.14`
- **產生日期**：2026-11-28
- **交接對象**：Antigravity（接手的開發代理／開發者）
- **前一棒**：DSH（Claude）

> 這份文件的用途：讓你**不必問任何人**就能接手。前半是「照抄就能跑」的環境與驗證步驟，
> 中段是**接手事項**（按順序做，每項都有通過標準），後段是**建議事項**（我認為你該先做什麼、
> 以及絕對不要做什麼）。
>
> 文件裡的每一個路徑、版本號、指令，都是我實際在機器上跑過確認的。凡是**我沒驗證過**的事，
> 我會明白標示「未驗證」，不會寫成事實。

---

## 0. 先讀什麼（建議順序，總共約 40 分鐘）

| 順序 | 文件 | 為什麼要讀 |
| --- | --- | --- |
| 1 | **本文件**（`ANTIGRAVITY-接手包.md`） | 環境、接手步驟、建議事項、地雷 |
| 2 | `功能規格-20261129.md` | 目前版本的**完整功能規格**（計算公式、資料模型、子系統、覆蓋率表） |
| 3 | `AGENT_HANDOFF.md` | 歷來交接的技術檢查點與踩過的地雷 |
| 4 | `docs/HANDOVER-HERMES.md` | 更早一輪的交接紀錄（部分內容已過時，見下方「文件衝突」） |
| 5 | `docs/real-device-checklist.md` | 真機驗證清單（**至今沒人跑完**，見 §7） |
| 6 | `docs/codex-review-2026-11-15.md` | 上一輪外部審查的意見（33KB，可跳讀） |

### 文件衝突提醒

- `docs/HANDOVER-HERMES.md` 寫的專案路徑是 `C:\dev\panda-helper`，**已失效**，現為 `D:\code\接單輔助程式`。
- 任何文件若寫「尚未實作估時來源」「戰績會重複計算」「換日後顯示昨天」，那是 **v1.2.1.14 之前** 的描述，已全部修掉。
- **以 `功能規格-20261129.md` 為功能事實的唯一來源**，其他文件只作歷史參考。

---

## 1. 一句話現況

**v1.2.1.14 功能面已收斂**：P0（戰績儲存狀態機、HUD 完成後正確重置）與 P1（估時來源三分法、每日戰績自動歸檔、跨午夜不搬資料）
全部完成並驗證（單元測試 195/195、Android 模擬器 83/83）。
剩下的不是「做不完的功能」，而是 **三件需要你決策的外部依賴與技術債**（見 §4 建議事項）。

---

## 2. 環境（實測值）

### 2.1 工具鏈

| 項目 | 實測值 | 備註 |
| --- | --- | --- |
| OS | Windows / x86_64 | 路徑含中文，見 §3 H4 地雷 1 |
| Node.js | `v24.14.0` | |
| npm | `11.9.0` | |
| Java | Temurin `17.0.18` | AGP 要求 17 |
| `ANDROID_HOME` | `C:\Android\Sdk` | |
| adb | `C:\Android\Sdk\platform-tools\adb.exe`（v37.0.0） | |
| emulator | `C:\Android\Sdk\emulator\emulator.exe` | |
| AVD 清單 | `Pixel_6_API_35`、`Samsung_S25_Plus_API35` | 兩台都已建立可用 |
| Python | `3.10.11` | 給 `scripts/*.py` 的模擬器驗證腳本用 |
| Gradle | **8.11.1，但專案內沒有 wrapper** | 見 §2.2 |

### 2.2 ⚠️ 沒有 gradle wrapper（這點最容易卡住你）

專案**沒有** `gradlew` / `gradlew.bat` / `gradle/wrapper/`。
`./gradlew` 這類指令在本專案**不存在**，硬跑只會得到「找不到檔案」。

請用機器上已快取的 Gradle 絕對路徑：

```powershell
& "C:\Users\fbi10\.gradle\wrapper\dists\gradle-8.11.1-all\2qik7nd48slq1ooc2496ixf4i\gradle-8.11.1\bin\gradle.bat" -p android assembleDebug
```

（這條路徑已驗證存在且可成功產出 APK。若你要改為在專案內補上 wrapper，那是**建議事項 D7**，不是接手前必須做的。）

APK 產出位置：`android\app\build\outputs\apk\debug\app-debug.apk`

### 2.3 npm scripts 全清單（含「跑不起來」的那一個）

| 指令 | 實際內容 | 狀態 |
| --- | --- | --- |
| `npm run dev` | `next dev --turbopack -p 9002` | ✅ |
| `npm run build` | `next build`（靜態匯出到 `out/`） | ✅ |
| `npm run start` | `next start` | ✅（靜態匯出下意義有限） |
| `npm run lint` | `eslint . --ext .js,.jsx,.ts,.tsx` | ❌ **無法使用**：專案沒有任何 ESLint 設定檔（建議事項 D4） |
| `npm run test:hud` | `tsx --test src/lib/*.test.ts` | ✅ 20 個測試檔，195 個斷言 |
| `npm run check:encoding` | `node scripts/check-encoding.mjs` | ✅ |
| `npm run check:version` | `node scripts/verify-version.mjs` | ✅ 檢查版本號 7 處同步 |
| `npm run sync:sw-version` | `node scripts/sync-sw-version.mjs` | ✅ |

> 注意測試檔位置：**測試放在 `src/lib/*.test.ts`**（不是跟被測程式碼同目錄）。
> 被測的業務邏輯在 `src/features/delivery/main/lib/*.ts`，測試從 `src/lib/` 匯入它們。
> 所以你新增測試時要放 `src/lib/`，否則 `npm run test:hud` 抓不到。

### 2.4 完整驗證鏈（照抄，逐步確認）

```powershell
cd D:\code\接單輔助程式

# 1) 版本號一致性（7 處同步）
node scripts/verify-version.mjs
#    通過標準：印出 Version aligned: V1.2.1.14 (1202114)，exit code 0
#    （不一致時會列出哪幾處對不上）

# 2) 型別檢查
npx tsc --noEmit
#    通過標準：無輸出、exit code 0

# 3) 單元測試
npm run test:hud
#    通過標準：# pass 195 / # fail 0

# 4) 靜態建置
npm run build
#    通過標準：產出 out/ 目錄且無 error

# 5) 同步前端產物到 Android 資產目錄
node scripts/android-sync.mjs
#    通過標準：out/ 內容被複製到 android/app/src/main/assets/public

# 6) 打包 APK（注意沒有 gradlew，用絕對路徑）
& "C:\Users\fbi10\.gradle\wrapper\dists\gradle-8.11.1-all\2qik7nd48slq1ooc2496ixf4i\gradle-8.11.1\bin\gradle.bat" -p android assembleDebug
#    通過標準：BUILD SUCCESSFUL，產生 app-debug.apk

# 7) 模擬器驗證（需先啟動 AVD）
& "C:\Android\Sdk\emulator\emulator.exe" -avd Pixel_6_API_35
& "C:\Android\Sdk\platform-tools\adb.exe" install -r android\app\build\outputs\apk\debug\app-debug.apk
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\run-android-smoke-serial.ps1
#    通過標準：83 個斷言全過
```

**只改前端（`src/`）時**：步驟 1→7 全跑。
**只改原生（`android/`）時**：步驟 1、2、6、7。
**只改文件時**：步驟 1 就好（確保沒動到版本）。

---

## 3. 接手事項（依序執行）

以下每一項都有「做什麼 / 指令 / 通過標準 / 失敗怎麼查」。**沒過就不要往下走。**

### H1. 環境自檢

**做什麼**：確認工具鏈跟你機器一致。

```powershell
node -v          # 期望 v24.14.0（v20 以上大致可用，但別用更舊的）
npm -v           # 期望 11.x
java -version    # 期望 17.x
echo $env:ANDROID_HOME                       # 期望 C:\Android\Sdk
& "C:\Android\Sdk\platform-tools\adb.exe" version
& "C:\Android\Sdk\emulator\emulator.exe" -list-avds
python --version
```

**通過標準**：版本相符；`-list-avds` 至少列出 `Pixel_6_API_35`。

**失敗怎麼查**：`adb` 不在 PATH 沒關係（本文件都用絕對路徑）；`ANDROID_HOME` 沒設就去系統環境變數補上並重開終端。

---

### H2. 讀完 §0 的清單

**做什麼**：至少讀完 `功能規格-20261129.md` 的 §4（覆蓋率表）與 §7（未解問題）。
**通過標準**：你能說出「估時來源有三種、manual 永遠優先」與「歸檔依完成時間、23:55 接單 00:10 完成算隔天」。
**為什麼**：這兩條是最容易被後續改動破壞的不變式，也是我認為最需要你守住的行為。

---

### H3. 建立你自己的驗證基準線

**做什麼**：**在改任何一行程式碼之前**，先跑一次 §2.4 的 1→3（版本、型別、測試）。
**通過標準**：195/195 通過。**請在動手前先看到這 195 綠燈**，之後任何紅燈你才知道是自己弄壞的。
**失敗怎麼查**：若一開始就紅，先確認你沒在別的 git 分支、`git status` 是否乾淨、`node_modules` 是否完整（必要時 `npm ci`）。

---

### H4. 確認五個地雷（會直接讓你卡住半天）

#### 地雷 1：AGP 不支援非 ASCII 專案路徑

`D:\code\接單輔助程式` 含中文，AGP 會直接拒絕：

```
Android Gradle plugin does not support non-ASCII project paths on Windows
```

**已修的解法**：`android/gradle.properties` 內有

```properties
android.overridePathCheck=true
```

**你要做的**：**不要刪掉這一行**。也不要「為了避免問題」把專案搬到純英文路徑後就以為沒事了——搬路徑要重跑完整驗證（我搬過一次，C: 的快取會造成「看起來成功」的假象，必須 `clean` 後重打才算數）。

#### 地雷 2：交接資料夾不進 git

`.gitignore` 有一行 `交接-*/`。所以 `交接-20261128\`（APK、報告、SHA256SUMS）**不在版本控制裡**。
**你要做的**：需要那些交付物就從本機磁碟拿，不要以為 `git clone` 會有。
**這也是為什麼本文件放在專案根目錄**（`ANTIGRAVITY-接手包.md` 是 git 追蹤的），而不是放進 `交接-*/`。

#### 地雷 3：`K:\CODE\panda-helper` 鏡像是過期的

雲端硬碟上有一份鏡像，**卡在 11-22 的狀態**，不是現在這份程式碼。
**你要做的**：不要拿 K: 那份當基準，也不要從那裡覆蓋回來。要嘛汰除，要嘛明確標記過期（建議事項 D6）。

#### 地雷 4：PowerShell 反引號 + `$` 的組合會靜默產出垃圾檔

我踩過：`... 2>null` 少了 `$`，結果 PowerShell 把 `>$null` 解讀成寫入名為 `null` 的檔案，在 `C:\dev\` 留下一個 123KB 的網頁檔。
**你要做的**：重導向一律寫 `>$null`（有 `$`）；不確定就先 `Test-Path` 檢查有沒有生出莫名檔案。

#### 地雷 5：`npm` 在 PowerShell 被執行原則擋掉

在本機直接打 `npm run test:hud` 會失敗：

```
npm.ps1 cannot be loaded because running scripts is disabled on this system
```

**解法（二選一，不要為此改系統安全性設定）**：

```powershell
# 用 npm.cmd 而非 npm.ps1
& "C:\Program Files\nodejs\npm.cmd" run test:hud

# 或直接呼叫底層工具
npx tsx --test src/lib/*.test.ts
```

---

### H5. 三個「會傳染」的程式碼陷阱

這三個不是我随口提醒，是**真的造成過線上 bug**，而且症狀會偽裝成「功能沒做」。

#### 陷阱 1：`useCallback` 依賴漏寫（stale closure）

`src/app/page.tsx` 內，`acceptOffsetSeconds` 與 `estTimeSource` 都曾因為 `useCallback` 依賴陣列漏項目，
導致回呼內永遠看到舊值 → 使用者覺得「我明明改了，App 沒反應」。
**規則**：只要 callback 內用到 state 或 props，就必須列進依賴陣列。改完務必手動驗一次該功能。

#### 陷阱 2：從 engine snapshot 重建 state 時，會掉前端欄位

原生 `DeliveryEngine` 是資料的單一來源，會廣播 `engineSnapshot`。前端收到後會重建訂單陣列——
但 `feeSplit`、`estTimeSource` 這兩個**只存在前端**的欄位不在 snapshot 裡，重建時會憑空消失。
現行做法是重建時用 id 對回舊資料，把前端欄位「重新掛回去」。**目前有兩處**這樣的重建點，改動時兩處都要顧。

#### 陷阱 3：先清 UI 再存檔 = 靜默資料遺失

原本 `writeJson` 把例外吞掉，`finishRun` 又先清畫面，於是「存檔失敗但畫面說完成」→ 戰績消失。
現行是 `SaveStatus = 'idle' | 'saving' | 'error'` 狀態機 + `pendingFinalizeRef`：
**只有寫入確認成功後才清畫面**，失敗會顯示錯誤並可重試。
**規則**：不要為了「畫面反應快」把清除時機提前。

---

### H6. 資料還原與測試重置 SOP

- **重置 App 狀態唯一可靠的方法**：`adb shell pm clear <package>`
  ⚠️ **不要用 `localStorage.clear()`** 當重置手段——React 會立刻把 state 寫回去，看起來像「清了又回來」。
- **前端寫入是「全量覆寫」**：前端把完整 state 透過 `sync_state` 寫回 engine，React 是權威方。
  engine 只接受 **5 個 action**：`start_delivery`、`add_order`、`next_leg`、`complete_delivery`、`sync_state`。
  新增行為請走前端狀態 + `sync_state`，**不要新增第 6 個 action**（會牽動原生 schema 與遷移）。
- **資料庫版本**：`DeliveryEngine` 的 `DB_VERSION = 2`。改 schema 必須寫遷移，且要考慮舊資料。
- **模擬器驗證的既有地雷**（我在驗證時踩過，已寫進腳本）：`adb` 指令中的 `|` 在 PowerShell 要跳脫；
  `uiautomator dump` 有時要等；devtools pid 取得方式在部分 AVD 上不同。
  若腳本卡住，先看 `scripts/run-android-smoke-serial.ps1` 的實作再手動重跑單一步驟。

---

### H7. 版本號流程（7 處同步，別手改）

版本號是單一來源 + 檢查腳本。**改版本時要在 build 之前改**，否則 APK 檔名與 App 內顯示會不一致（這個坑以前踩過，`publish-apk.mjs` 的註解有記錄）。

```powershell
node scripts/verify-version.mjs     # 先看目前 7 處是否一致
# ...改版本號（依 verify-version 列出的位置逐一更新）...
node scripts/verify-version.mjs     # 必須全綠
npm run build                       # 再建置
```

**通過標準**：`verify-version` 回報 7 處全部相同。
**規則**：不要在 `tools/publish-apk.mjs` 之類的地方硬寫版本字串（它現在從 `package.json` 讀，這是刻意的修正）。

---

### H8. 交付流程

```powershell
# 1) 打包（見 §2.2）
# 2) 發佈 APK：同時產生「帶日期版本」與固定名稱 latest，並印 sha256
node tools/publish-apk.mjs --dir "D:\code\接單輔助程式\交接-<日期>" --tag "<這次的說明>"
# 3) 產生/更新 SHA256SUMS.txt
# 4) 交付資料夾放：README-HANDOFF.txt、修正報告（A–F 格式）、AGENT_HANDOFF.md、
#    歷程-CHANGELOG.md、HANDOFF.json、SHA256SUMS.txt、APK
```

**通過標準**：`SHA256SUMS.txt` 內每個雜湊都與實際檔案相符（我曾發現 `HANDOFF.json` 的 APK 雜湊是舊的，已在本輪修正，**請你每次重新計算，不要沿用**）。

---

## 4. 建議事項（依優先度）

### P0 — 建議你最先處理（這兩個是「正確性風險」，不是新功能）

#### D1. 把費率從 placeholder 換成真實值

`src/features/delivery/main/lib/rate-rules.ts` 內有 5 項基礎費用標記 `placeholder: true` 與 `TODO(real-rates)`。
意思是：**目前的金額試算不是平台真實費率**。
我無法自己取得平台真實費率（需要你或使用者提供官方數字），所以刻意留著標記而不是隨便填。
**建議**：拿到真實費率後，一次改 `rate-rules.ts`，並補/改 `src/lib/rate-rules.test.ts`。

#### D2. 法規最低保障常數有兩份，必須收斂成一份

`DeliveryEngine.java` 第 49–50 行硬寫了 `LEGAL_FLOOR = 45`、`LEGAL_PER_MINUTE = 4.0833`，
而前端 `rate-rules.ts` 也有同一組概念。
**目前**兩邊數值恰好一致，所以沒事；但只要有人把前端切到 `legacy` 規則，**engine 與 UI 就會算出不同答案**。
**建議**：讓原生層從前端傳入（或反向由前端讀原生常數），確保只有一個來源。

### P1 — 技術債（不修不會馬上壞，但會愈來愈貴）

#### D3. 補測試（目前 5 塊沒測）

尚未有單元測試的模組：`queue-utils`、`native-plugins`、`telemetry`、`storage-keys`，以及原生 `HudOverlayService`（105KB，目前只有端到端驗證，沒有自動化測試）。
**建議順序**：`queue-utils`（純函式，最好寫）→ `storage-keys` → `telemetry` → `native-plugins` → HUD 原生層。

#### D4. 補 ESLint 設定檔

`npm run lint` 現在**跑不起來**（沒有設定檔）。這代表沒有靜態檢查網，`useCallback` 依賴漏寫這類問題只能靠人眼。
**建議**：補 `eslint.config.mjs`（Next.js 15 用 flat config），把 `react-hooks/exhaustive-deps` 設為 **error**。
這一項的投報率很高——它能自動抓到 H5 陷阱 1。

#### D5. HUD 原生懸浮層顯示「估時來源」

前端已經能顯示三種估時來源（`manual` 金黃 / `platform` 綠 / `history` 灰），
但**原生 HUD 懸浮層**還沒顯示，因為那需要改 `DeliveryEngine` schema + 寫 DB 遷移。
我刻意延後（當時的約束是「不新增 DB 變更」），並已記錄在 `功能規格-20261129.md` §7。
**建議**：如果你決定做，這是唯一需要動 DB 的項目，請單獨開一個版本做，不要混在功能版裡。

### P2 — 環境與維運

#### D6. 汰除或更新 `K:\CODE\panda-helper` 鏡像

那份是 11-22 的舊狀態。留著只會誤導下一個接手的人。**建議直接刪除**，或改名加上 `-OBSOLETE-20261122`。

#### D7. 補 gradle wrapper

現在靠機器上的絕對路徑（§2.2），換電腦就斷。
**建議**：用現有 Gradle 執行 `gradle wrapper --gradle-version 8.11.1` 生成 `gradlew`/`gradlew.bat`，之後文件與腳本都改用 `.\gradlew`。

#### D8. 真機驗證（一直沒做）

`docs/real-device-checklist.md` 存在但**從未完整執行**。模擬器過了不代表真機過（尤其是懸浮窗權限、電池優化、通知、背景存活）。
**建議**：在 P0 修正（D1/D2）之後、對外發佈之前，務必跑一次真機清單。

#### D9. 清理 `scripts/` 內可能已無用的工具

`prepare-agent-switch.ps1`、`agent-lock.mjs` 等是為多代理協作準備的。
`agent-lock.mjs` 目前沒在用；`agent-handoff.mjs` 已可用（但見 §8 的可信度提醒）。
**建議**：確認沒用就刪，避免下一個人誤用。

### 🚫 紅線（請絕對不要做）

1. **不要改 `sync_state` 的語意**（全量覆寫、React 為權威）。改了會造成兩邊資料打架。
2. **不要在午夜搬移戰績資料**。歸檔是「依完成時間分類」，不是「午夜搬資料夾」。23:55 接單、00:10 完成 → 算隔天。這條是明確需求，不要「優化」掉。
3. **不要把資料權威改成 engine**。目前設計是 React 權威 + engine 持久化；反過來要重寫同步層。
4. **不要用 `localStorage.clear()` 當重置**（見 H6）。
5. **不要期待 release build 有 debug 功能**：`MainActivity` 有 `isDebuggable()` 守衛，release 會忽略所有 debug intent extra。
6. **不要在沒跑 §2.4 的情況下宣告完成**。這個專案已經吃過「看起來成功」的虧（增量建置、舊快取、舊雜湊）。

---

## 5. 檔案地圖（你大概會動到的）

### 前端

| 路徑 | 作用 |
| --- | --- |
| `src/app/page.tsx` | **主控檔（約 2500 行）**，狀態、持久化、同步、所有 handler 都在這。改動風險最高。 |
| `src/features/delivery/main/types.ts` | 型別定義（`Order`、`EstimateSource`、`SaveStatus` 概念等） |
| `.../lib/rate-rules.ts` | 費率與試算（⚠️ 有 placeholder，見 D1） |
| `.../lib/estimate-source.ts` | 估時來源三分法的判定（`nextSourceOnTypedInput`、`normalizeEstimateSource`） |
| `.../lib/archive-date.ts` | Asia/Taipei 日期鍵與歸檔分類（依完成時間） |
| `.../lib/leg-progress.ts` | 純函式不變式層（這是最該維持「純」的檔案） |
| `.../lib/run-snapshot.ts` / `run-utils.ts` | 趟次快照與結算（結算的測試在 `src/lib/run-breakdown.test.ts`） |
| `.../lib/storage-keys.ts` | localStorage key 集中定義 |
| `.../lib/telemetry.ts` | 遙測（上限 600 筆） |
| `.../lib/hud-layout.ts` / `hud/hud-controller.ts` | HUD 版面與控制邏輯 |
| `.../components/views/*` | 五個主要畫面：Idle / Running / History / Messages / Settings |
| `src/lib/*.test.ts` | **所有測試都在這**（見 §2.3 的注意事項） |

### 原生（Android）

| 路徑 | 作用 |
| --- | --- |
| `android/app/src/main/java/com/deliveryassistant/app/DeliveryEngine.java` | SQLite 單一資料來源，`DB_VERSION = 2`，只吃 5 個 action（⚠️ 法規常數重複，見 D2） |
| `.../MainActivity.java` | WebView 宿主 + bridge + debug intent（`isDebuggable()` 守衛） |
| `.../HudOverlayService.java` | HUD 懸浮窗（105KB，只有端到端驗證） |
| `android/gradle.properties` | **含 `android.overridePathCheck=true`（地雷 1 的解藥）** |
| `android/app/src/main/assets/public/` | 由 `node scripts/android-sync.mjs` 從 `out/` 複製而來，**不要手改** |

### 工具與腳本

| 路徑 | 作用 |
| --- | --- |
| `scripts/android-sync.mjs` | 前端產物 → Android assets |
| `scripts/verify-version.mjs` | 版本號 7 處一致性檢查 |
| `scripts/run-android-smoke-serial.ps1` | 模擬器序列化驗證（83 斷言） |
| `scripts/android-hud-regression.py`、`android-business-smoke*.py` | 以 Python 驅動的 HUD / 業務流程驗證 |
| `tools/publish-apk.mjs` | 發佈 APK（帶日期版 + latest + sha256） |
| `tools/battle-library.mjs` | 戰績 CSV 匯入（本輪修掉 4 個真 bug：欄位錯位、無副檔名、逗號引號、重複下載） |
| `scripts/agent-handoff.mjs` | 產生 `docs/agent-handoff/latest.md|json`（⚠️ 見 §8） |
| `data/battle-library.json` | 匯入後的戰績資料（71 筆 / 2 個日期） |
| `data/payslip-library.json` | 薪資單資料（約 84KB） |

---

## 6. 已知風險與未解問題

| # | 風險 | 影響 | 建議 |
| --- | --- | --- | --- |
| R1 | `rate-rules.ts` 費率為 placeholder | 金額試算不等於平台真實值 | D1（需真實費率） |
| R2 | 法規常數在原生與前端各一份 | 切換規則時兩邊不一致 | D2 |
| R3 | 無 ESLint 設定 | 靜態檢查為零，hook 依賴靠人眼 | D4 |
| R4 | 5 個模組無測試 | 改動無安全網 | D3 |
| R5 | HUD 原生層無自動測試 | 只能端到端手動驗 | D3 / D8 |
| R6 | 未做真機驗證 | 懸浮窗/權限/背景行為未知 | D8 |
| R7 | `K:` 鏡像過期 | 可能被誤用為基準 | D6 |
| R8 | 交接資料夾被 gitignore | 交付物不在版本控制 | 已在本文件說明；交付物另存 |

---

## 7. 誠實聲明：這包「沒有」做到的事

我不會把沒做的事寫成做了。以下是我**明確沒做**的：

1. **沒做真機驗證**。所有驗證都在 Android 模擬器（`Pixel_6_API_35` / `Samsung_S25_Plus_API35`）完成。
2. **`npm run lint` 從未成功執行過**（沒有設定檔，見 D4）。
3. **HUD 原生懸浮層沒有自動化測試**，只有經由端到端流程間接驗證。
4. **費率不是真實平台費率**（D1）。
5. **沒有跑過 release 簽章流程**，驗證用的都是 debug APK。
6. `docs/real-device-checklist.md` 的項目**沒有逐項執行**。
7. 多代理協作工具（`agent-lock.mjs`）**沒有實際投入使用**，只是存在。

---

## 8. 工具可信度提醒：`scripts/agent-handoff.mjs` 曾產出錯誤的 guardrails

這個工具會生成 `docs/agent-handoff/latest.md`，裡面有一段「Guardrails」。**原本那段內容是錯的**：

- 它寫「先讀 `docs/codex-prompting-standard.md`」→ **該檔案不存在**（`docs/` 內只有 `codex-review-2026-11-15.md`、`HANDOVER-HERMES.md`、`real-device-checklist.md`）。
- 它寫「跑 `npm run smoke:android:serial`」→ **package.json 沒有這個 script**（實際是 `scripts/run-android-smoke-serial.ps1`）。

我已在 2026-11-28 修正這兩行，改成指向真實存在的 `AGENT_HANDOFF.md` / `功能規格-20261129.md` 與真實可用的 `run-android-smoke-serial.ps1`，並重新生成 `latest.md` / `latest.json`。

**給你的教訓**：這個專案裡「工具自己產生的文件」也可能過期或寫錯。
**看到任何指令，先確認它真的存在再執行**——這比相信文件快得多。

---

## 9. 交接檢查清單（你接手時打勾用）

- [ ] H1 環境自檢通過（Node 24 / npm 11 / Java 17 / ANDROID_HOME / AVD 清單）
- [ ] 知道 `npm` 要用 `npm.cmd` 或 `npx`（PowerShell 執行原則，地雷 5）
- [ ] 讀完 `功能規格-20261129.md` §4、§7
- [ ] **動手前**先跑出 195/195 綠燈（H3）
- [ ] 確認 `android/gradle.properties` 有 `android.overridePathCheck=true`
- [ ] 知道 gradle 要走絕對路徑（沒有 wrapper）
- [ ] 知道 `交接-*/` 不進 git
- [ ] 知道 `npm run lint` 目前無效
- [ ] 知道三個程式碼陷阱（useCallback 依賴 / snapshot 重建掉欄位 / 先清 UI 再存檔）
- [ ] 知道 `pm clear` 才是可靠重置
- [ ] 讀完 §4 建議事項，並決定 D1、D2 要不要排進第一個版本
- [ ] 讀完 §4 紅線，確認不會去動 `sync_state` 語意與午夜搬資料

---

*本文件由 DSH（Claude）於 2026-11-28 撰寫，內容對應專案版本 1.2.1.14。*
*若你改動了 §6 的任何風險項目，請一併更新本表與 `功能規格-20261129.md`。*
