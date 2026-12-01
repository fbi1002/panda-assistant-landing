# 接單輔助程式｜代理交接文件（HANDOFF）

> 產生時間：2026-12-02｜產生者：DSH 代理
> 這份文件的目的是讓**下一個代理（人或 AI）不用問任何人就能接手**。內容以「已驗證／未驗證」分開標記，沒有實測過的項目不會寫成已完成。

---

## 0. 一句話現況

Android 側載 App（原生 Java 殼 + Next.js 15 靜態頁面跑在 WebView），使用原生 `DeliveryEngine` 作為配送狀態唯一真相。V1.2.1.18 修復 HUD 編輯草稿與主頁的雙向同步，已在 Pixel_6_API_35 模擬器驗證切頁與重開 HUD 均保留輸入。

| 項目 | 值 |
|---|---|
| Repo | `D:\code\接單輔助程式`（鏡像 `K:\CODE\panda-helper`） |
| HEAD commit | 以 `git log --oneline -5` 為準 |
| App versionName | `1.2.1.18`（`1202118`，版本欄位已對齊） |
| APK | `share\熊貓跑單輔助-latest.apk`（5.0 MB, sha256 前16 `3A14271D2EAE1E11`） |
| 測試 | `npm.cmd run test:hud` → **205 / 205 通過**；Pixel AVD 草稿切頁往返通過 |
| SDK | compileSdk 35 / targetSdk 35 / minSdk 24（Android 7+） |

---

## 1. 架構總覽

```
┌──────────────── Android App ────────────────┐
│ MainActivity (WebView 殼 + JS Bridge)       │
│   ├─ assets/public/  ← Next.js 靜態輸出     │
│   ├─ DeliveryEngine (SQLite 狀態機)         │
│   └─ HudOverlayService (懸浮窗 FGS)         │
└─────────────────────────────────────────────┘
        ▲ JS Bridge (registerPlugin)      ▲ Broadcast(engineSnapshot/hudEvent)
        │                                  │
   React (src/app/page.tsx)  ──────►  HUD 顯示層（原生 View）
```

### 關鍵設計決策（不要改回去）

1. **DeliveryEngine 是唯一真相**：`android/.../DeliveryEngine.java`，SQLite 三張表（state / orders / commands），命令有 `commandId` 冪等、`revision` 單調遞增、狀態與命令同交易。
2. **HUD 直連引擎**（`engineFirst=true`）：HUD 的下一站／完成／開始／加單都呼叫引擎，不等 WebView。WebView 凍結時 HUD 仍可運作。
3. **專法計價在原生**：`legalMinimum = max(45, ceil(4.0833 × 分鐘 × 10)/10)`，分鐘 = 整分 + (餘秒 ≥30 ? 1 : 0)。
4. **金額輸入遮罩**：`fee-mask.ts`（前端）與 `HudOverlayService` 的 TextWatcher（原生）必須同規則：**≤2 位數照原樣、≥3 位數末兩位為分**。
5. **模型預估 = 金額帶 P80**（不是公式）：`estimate-model.ts` 由 `tools/emit-estimate-model.mjs` 從 `data/payslip-library.json` 產生，**不要手改**。

---

## 2. 資料與工具（可重現）

| 檔案 | 內容 | 產生方式 |
|---|---|---|
| `data/payslip-library.json` | 4 期 foodpanda 報酬明細、816 筆、371 家店、金額帶 P50/P80/P90 | `node tools/payslip-library.mjs --dir "G:\我的雲端硬碟\接單輔助程式\資料庫\明細"` |
| `data/battle-library.json` | App 戰績 CSV 的時段／金額帶統計（目前 38 筆、1 天） | `node tools/battle-library.mjs --dir "…\資料庫"` |
| `src/.../estimate-model.ts` | 金額帶表＋店家係數（貝氏收縮 K=5） | `node tools/emit-estimate-model.mjs` |
| APK 發佈 | 產生日期版＋固定 `熊貓跑單輔助-latest.apk` | `node tools/publish-apk.mjs --tag "說明"` |
| Android Web assets | Next.js 靜態輸出需同步到 WebView 資產；單跑 Gradle 會沿用舊 bundle | `npm.cmd run build` → `node scripts/android-sync.mjs` → Gradle |
| HUD 自動測試 | 7 項端到端（讀 HUD_BOUNDS + 引擎 log） | `node tools/overlay-e2e.mjs` |
| 模型一鍵更新 | 解析新明細 → 重建模型 → 印差異 | `node tools/update-model.mjs` |

模型品質（以 816 筆回測 MAE）：公式 3.76 分 → 金額帶 3.76 分 → **金額帶 × 店家係數 3.29 分**。

---

## 3. 建置與測試（照順序）

```powershell
# 環境（這台機器實測可用）
$env:JAVA_HOME='C:\Program Files\Eclipse Adoptium\jdk-17.0.18.8-hotspot'
$env:ANDROID_HOME='C:\Android\Sdk'; $env:ANDROID_SDK_ROOT='C:\Android\Sdk'
# gradle（勿用 gradlew，會走網路）
C:\Users\fbi10\.gradle\wrapper\dists\gradle-8.11.1-all\2qik7nd48slq1ooc2496ixf4i\gradle-8.11.1\bin\gradle.bat `
  --no-daemon -Dhttps.proxyHost=127.0.0.1 -Dhttps.proxyPort=8877 assembleDebug

npm.cmd run test:hud                                  # 136 項
node node_modules\typescript\bin\tsc --noEmit         # 型別
npm.cmd run build                                     # Next.js 靜態輸出
node scripts\android-sync.mjs                         # 複製到 assets + 注入 bridge
```

Node 執行檔（DSH 內建，勿另裝）：
`C:\Users\fbi10\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe`

---

## 4. 已完成功能與對應 commit

| 功能 | commit | 檔案 |
|---|---|---|
| 原生狀態機 DeliveryEngine＋自我測試 25 項 | `7545b76` 起 | `DeliveryEngine.java`、`DeliveryEngineSelfTest.java` |
| HUD 直連引擎、三張指標卡（平台預估／模型預估／剩餘） | `b1ec39d`、`e911a80` | `HudOverlayService.java`、`page.tsx` |
| 模型改資料驅動（P80） | `e911a80` | `estimate-model.ts`、`page.tsx` |
| 店家係數＋戰績回灌（原生 store_stats） | `344c63d`、`ca35993` | `DeliveryEngine.java` |
| 金額輸入遮罩（末兩位為分） | `9d60fad`、`712e163`、`84cb425`、`1772f98` | `fee-mask.ts`、`HudOverlayService.java` |
| 取消跑單 → 引擎歸零 → HUD 回待命 | `bdcb19e` | `page.tsx`、`MainActivity.java` |
| HUD 可拖出邊界（保留 52dp 可點） | `f0eb407` | `HudOverlayService.java` |
| 加單不預填、打完金額自動帶分鐘 | `80f2988` | `HudOverlayService.java` |
| **P0：HUD 完成 → 補寫戰績 → 才重置** | `6bff4c4` | `page.tsx`（`adoptEngineSnapshot`） |
| 測試可觀測性（`JsEvent` logcat） | `1d7b812` | `MainActivity.java`、`native-plugins.ts`、`page.tsx` |
| APK 發佈工具（latest 別名） | `b24446f` | `tools/publish-apk.mjs` |
| **HUD／算單面／佇列頁三方同步**（V1.2.1.13） | `dfa1831` | `page.tsx`、`leg-progress.ts`、`DeliveryEngine.java`、`HudOverlayService.java`、`RunningPanel.tsx` |

---

## 5. 測試清單現況（T01–T14，對應使用者驗收表）

| 編號 | 項目 | 狀態 |
|---|---|---|
| T01 | 正常完成 → 戰績 +1 | ✅ 模擬器情境 A/D/E（`report11/9/10.json`） |
| T02 | 寫入成功後 HUD 回初始 | ✅ 模擬器情境 A/C（浮層回待機、金額歸零） |
| T03 | 連續三筆不同訂單，數量正確 | ✅ 模擬器情境 C（戰績 1 趟 3 單、明細 3 筆） |
| T04 | 快速連點不重複 | ✅ 模擬器情境 E（復原後再完成兩次仍只記 1 趟；`finishedRunKeyRef`＝`runStartedAt`） |
| T05 | 寫入失敗保留資料 | ⚠️ 未實作失敗注入 |
| T06 | 重啟後戰績仍在 | ✅ 既有持久化；多次 `pm clear` 前的反覆重啟未見掉資料 |
| T07–T11 | 預估時間自動帶入／人工優先／新單恢復 | ❌ **未實作（P1）** |
| T12 | HUD 與主畫面狀態一致 | ✅ 模擬器情境 B/C（引擎快照、主頁、浮層三方比對都一致） |
| T13 | WebView 背景時的完成流程 | ✅ 情境 A/C 即以 `am start` 送 `complete_delivery`（App 不在前景）驗證 |
| T14 | 報酬公式與歷史格式未破壞 | ✅ 147 項單元測試＋未動 `rate-rules`/`calcOrderPayout` |

---

## 6. 上一輪「驗證未完成」後來怎麼解的

上一輪卡在 `Samsung_S25_Plus_API35` 冷開機後 `adb shell` 無回應。**本輪改用 `Pixel_6_API_35` 就正常**，並且不再靠點座標，改成三條可重現的路線：

1. **WebView DevTools 協定**（`adb forward` → `localabstract:webview_devtools_remote_<pid>` → `Runtime.evaluate`）直接讀／點 React 頁面；
2. **`uiautomator dump`** 讀 HUD 浮層文字（判斷「待機／配送中／金額是否歸零」）；
3. **`am start --ez engineDump true`** 讓引擎把快照印到 `logcat -s DeliveryEngineDump`。

腳本放 `%TEMP%`：`hudlib.py`、`runall.py`（一鍵回歸，自動 `pm clear`、模擬器掛掉會自己重開）、`t4/t9/t10/t11/t12.py`。

---

## 7. 已知問題／地雷（踩過，別重踩）

| 類別 | 問題 | 對策 |
|---|---|---|
| 金額輸入 | 遮罩每鍵重算會產生 `0.045`；小數點會被自己格式化結果誤判 | 規則：≤2 位數原樣、≥3 位數才遮罩；小數點由 keypad 的 `.` 明確切 `feeDecimalMode` |
| 原生 EditText | 程式化 `setText`（預填）會觸發 watcher，把 45 變 0.45 | 用 `feeLock` 旗標包住預填 |
| PowerShell | 這台是 **Windows PowerShell 5.1**，無 `pwsh`；執行原則 Restricted | `.ps1` 用 `-ExecutionPolicy Bypass -File`；多行編輯優先用 edit 工具 |
| 編碼 | `Set-Content -Encoding UTF8` 會寫 BOM，DSH 讀 JSON 會壞 | 用 `UTF8Encoding($false)` |
| HUD | 20 秒自動精簡 → adb 點擊打空 | 測試前關閉自動精簡 |
| HUD | 完成需長按（設定 `longPressConfirmEnabled` 預設 true） | 測試用 `input swipe x y x y 1200` 模擬長按 |
| 多代理 | 同 repo 可能有多個代理（Codex/DSH） | 動 `page.tsx`／`HudOverlayService.java` 前先 `git log --oneline -5` 與 `git status` |
| adb | `adb shell` 會吃掉 `\|`：`dispatchAction "start_delivery:60\|2"` 到 App 只剩 `start_delivery:60` | 寫成 `"'start_delivery:60\|2'"`，或用 `execFile`／subprocess 陣列不經 shell |
| 測試重置 | `localStorage.clear()` 不算重置，React 會把記憶體 state 寫回來與引擎狀態疊加 | 一律 `adb shell pm clear com.deliveryassistant.app` |
| 測試時序 | `pm clear` 後立刻 dispatch 會被吃掉（WebView 還沒掛載） | 先輪詢 `document.readyState === 'complete'` |
| DevTools | `/proc/net/unix` 有多個 `webview_devtools_remote_*`（Google App 也會開） | 用 `adb shell pidof <pkg>` 對到自己那個 pid |
| uiautomator | 畫面每秒重畫時 dump 會失敗並回空清單 | 空清單 ≠ 浮層消失；要重試，並用「沒有配送中／沒有舊金額」佐證 |
| 復原 | 復原窗口只有 8 秒，一次 dump 就吃掉 | 驗復原的腳本要先按復原再做其他檢查 |

---

## 8. 下一步建議（依風險排序）

1. **T05 失敗注入**：在 `patchData` 寫入路徑加 debug 開關（`--ez failHistoryWrite true`）驗證「失敗不清資料」。
2. **P1：預估時間自動帶入＋人工鎖定**（使用者已列為 P1）：
   - 自動值來源＝`estimateP80Minutes(fee)`；UI 標「參考」
   - 使用者一改就標「手動」，其他欄位變動不得覆蓋
   - 新訂單恢復自動
3. **`HudOverlayService` 自動測試**：目前浮層只靠模擬器腳本驗（`t12.py` 等），沒有單元／instrumentation 測試；浮層是最常壞的一塊，值得補 Robolectric 或把判斷邏輯抽成純函式。
4. **版控衛生**：`data/payslip-library.json`、`tsconfig.tsbuildinfo` 會被執行期／建置改寫（刻意不提交）；`npm run lint` 缺 ESLint 設定檔。
5. **時段模型**：明細只有日期、沒有接單時間 → 只能靠 `data/battle-library.json`（App 戰績）。判準已寫在工具裡：**跨 5 天、每時段 ≥20 筆**，目前 1 天 38 筆，尚未達標。

---

## 9. 交接檢查清單（接手第一件事）

```powershell
cd D:\code\接單輔助程式
git log --oneline -5
git status --porcelain          # 應該只有 data/payslip-library.json、tsconfig.tsbuildinfo
npm.cmd run test:hud            # 期待 205 / 205
node node_modules\typescript\bin\tsc --noEmit
node scripts\verify-version.mjs # 版本號到處一致
```
四項都對再開始改。改完照 §3 建置，並用 `node tools/publish-apk.mjs --tag "說明"` 發版。

---

## 10. 相關路徑

| 用途 | 路徑 |
|---|---|
| GD 發佈資料夾 | `G:\我的雲端硬碟\接單輔助程式\1.3版\20261122-目標元分版\`（固定抓 `熊貓跑單輔助-latest.apk`） |
| 報酬明細原始 PDF | `G:\我的雲端硬碟\接單輔助程式\資料庫\明細\` |
| 戰績匯出 CSV | `G:\我的雲端硬碟\接單輔助程式\資料庫\*.csv` |
| 區網 APK 分享 | `http://192.168.50.122:8099`（`node "C:\Program Files\nodejs\node.exe" share\server.mjs`，DSH 的 node 會被防火牆擋） |
| AVD | `Pixel_6_API_35`（穩定）、`Samsung_S25_Plus_API35`（1440×3120，曾出現 adb 卡死） |
