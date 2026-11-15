# 接單輔助程式 V1.2.1.11 — 本輪變更稽核包（給 Codex 複核）

> 產生時間：2026-11-15（Asia/Taipei）
> 專案主目錄：`C:\dev\panda-helper`（K: 鏡像 `K:\CODE\panda-helper`，只同步原始碼）
> 這個檔案是**稽核用的完整事實包**：所有數字都可自己重跑驗證，請以你跑出來的結果為準，不要採信本文的結論。

---

## 0. 請你做的事（稽核指引）

- 任務：**對抗式複核**本輪 6 個 commit 的正確性，重點在「計價模型是否與 foodpanda 實際明細一致」與「有沒有把不該刪的東西刪掉」。
- 你可以：讀檔、跑測試、跑 build、用模擬器實測、用 `git diff` 比對。
- 請不要：升級依賴、重構、直接修碼（發現問題請**只提出**，附檔案與重現方式）。
- 輸出格式：
  1. 結論摘要（3–6 句）
  2. 逐條判定表（`CONFIRMED` / `REFUTED` / `UNVERIFIABLE` + 證據指令與輸出）
  3. 缺陷清單（P0–P3，含檔案、重現步驟、建議修法）
  4. 「這是錯的」清單（本文若有任何與事實不符之處，請直接列出）
  5. 若明天就要給外送員用，最可能出錯的三個地方

---

## 1. 基準與環境

| 項目 | 值 |
|---|---|
| 版本 | `V1.2.1.11`（versionCode `1202111`，label「接單輔助程式」） |
| 本輪起點 commit | `5242714`（HUD 動作鏈修好、模擬器實測通過） |
| 本輪終點 commit | `1fb7072` |
| 本輪變更量 | 46 檔案、+1673 / −749 行 |
| APK | `android/app/build/outputs/apk/debug/app-debug.apk` |
| APK 大小 / SHA256 | 5,249,615 bytes / `BB65061D2ACB25F646DF2B4304336D6F45C9B828A4EB9E363BEC39104EBB8D81` |
| debug 簽章 | 是（僅供驗收，不可對外發放） |

環境陷阱（照做才不會得到假失敗）：

- 系統 DNS 被導到 `10.0.0.1`，對外需經 `http://127.0.0.1:8877`（腳本：`K:\CODE\panda-run-helper\tools\dnsproxy.mjs`）。
- Windows PowerShell 5.1；`.ps1` 需 `powershell -NoProfile -ExecutionPolicy Bypass -File`。
- 讀 UTF-8 檔用 `[System.IO.File]::ReadAllText($p,[Text.Encoding]::UTF8)`，不要用 `Get-Content`（cp950 會假亂碼）。
- Gradle：`C:\Users\fbi10\.gradle\wrapper\dists\gradle-8.11.1-all\...\bin\gradle.bat`，需 `JAVA_HOME=C:\Program Files\Eclipse Adoptium\jdk-17.0.18.8-hotspot`、`ANDROID_HOME=C:\Android\Sdk`。
- adb：`C:\Android\Sdk\platform-tools\adb.exe`；AVD `Pixel_6_API_35`。
- `adb shell am start ... --es dispatchAction "start_delivery:105|2"` 的 `|` 會被 adb shell 當管線，要跳脫或改用 HUD 編輯器。

---

## 2. 本輪 6 個 commit（做了什麼、為什麼）

| commit | 主題 | 關鍵行為變化 |
|---|---|---|
| `aef40fd` | 平台計價對照 | 新增 `legalPerMinuteRate=4.0833`、`bankFeePerPeriod=10`、`calcOrderPayout()`（`最終發放 = max(預估,實際)`）；多單法定下限改「逐單試算」 |
| `06e2290` | 評估模型標記 | `OfferEvaluation.model: 'platform' \| 'legacy'`、`platformExpectedReward`、`platformRewardGap`；戰績頁新增期間對照卡 |
| `2cafed2` | 快照工時修正 | 還原時把 `startTime` 平移成 `now − 已累計`；快照加 `elapsedSeconds` 並每 15 秒落地；`pagehide`/`visibilitychange` 立即寫入；計時器只在跑單/倒數時啟動 |
| `e27613a` | 取消里程計價 + UI 縮放 | platform 模式 `hiddenDistanceFee/estimatedKm/tripCost` 歸零、`netProfit = 報酬`；新增 `uiScalePercent`（85/100/115/130%） |
| `de94f9f` | 跑單頁時間化 | 「淨利效率/距離」→「時間效益/工時（元/小時）」；HUD 改「每時 $」；無預估里程時不顯示 |
| `1fb7072` | 戰績時間化 + 統計 bug | 今日戰績改「今日工時／平均時薪／平均每單分鐘」；修 `parseRunDate` 使 `run-<epoch>` 紀錄能進入今日/月度統計；新增真機驗收清單 |

---

## 3. 計價模型規格（本輪核心）

### 3.1 專法公式（現行 platform 模式）

```
每單下限(minutes) = max(45, ceil_0.1(floor_分(4.0833 × minutes)))
批次下限          = Σ 每單下限（逐單，不是 45 × 單數）
最終發放(單)      = max(預估報酬, 依實際分鐘重算的報酬)
小費              = 不列入報酬、不列入評級（第2條）
跨行手續費        = 每期 10 元（非每單）
```

- `4.0833` 的來源：以 foodpanda 報酬明細（2026-10-26～11-08，237 筆）反推，等於最低時薪 196 × 1.25 ÷ 60。
- 邊界：`45 ÷ (196×1.25/60) = 11.020 分` → 11 分（含）以內靠地板，12 分起由時間項推動。

### 3.2 與平台明細的對照（可重跑）

| 分鐘 | 平台實付 | 本程式下限 | 差 |
|---:|---:|---:|---:|
| 7 / 11 | 45.00 | 45.00 | 0.00 |
| 12 | 49.01 | 49.00 | −0.01 |
| 15 | 61.26 | 61.30 | +0.04 |
| 17 | 69.42 | 69.50 | +0.08 |
| 20 | 81.67 | 81.70 | +0.03 |
| 25 | 102.09 | 102.10 | +0.01 |
| 29 | 118.42 | 118.50 | +0.08 |
| 48 | 196.01 | 196.00 | −0.01 |

差值來源：本程式依施行細則第 4 條「無條件進位到小數第 1 位」，平台只到分。**這是規格差異，不是計算錯誤**——但請你判斷：拿進位值去和平台金額比較，會不會產生「幽靈差額」（目前 `legalShortfall` 就是這樣算的）。若你認為是問題，請說明應該用哪個精度比。

### 3.3 平台結算規則驗證（真實案例）

| 預估 / 實際 | 平台最終發放 | 本程式 `calcOrderPayout` |
|---|---|---|
| 57.17（14 分）/ 18 分 | 73.51 | 73.50（`max(57.17, 73.5)`） |
| 61.26（15 分）/ 14 分 | 61.26 | 61.26（不扣） |
| 105（20 分）/ 6 分 | 105 | 105（不扣） |

---

## 4. 驗證證據（請自己重跑）

```powershell
cd C:\dev\panda-helper
node node_modules\typescript\bin\tsc --noEmit     # 期望：exit 0
npm.cmd run test:hud                              # 期望：tests 61 / pass 61 / fail 0
npm.cmd run check:version                         # 期望：Version aligned: V1.2.1.11 (1202111)
npm.cmd run check:encoding                        # 期望：通過
npm.cmd run build                                 # 期望：Exporting (2/2)
node scripts\android-sync.mjs                     # 期望：複製 28 個檔案、注入 2 個 HTML
```

新增測試檔（合計 61 條）：

| 檔案 | 新增/修改 | 內容 |
|---|---|---|
| `src/lib/platform-payout.test.ts`（新） | 8 條 | 19 點平台費率表、11.02 分交界、`max(預估,實際)` 兩案例、多單 245.1、legacy 退化、匯費不進單筆、platform 欄位、legacy 無欄位 |
| `src/lib/run-snapshot.test.ts`（新） | 5 條 | 隔 3 小時不計入、`elapsedSeconds`、過期、缺欄位退化、`shiftStartTimeForResume` |
| `src/lib/domain-libs.test.ts`（改） | +1 | 距離模型測試改走 legacy；新增「專法模式距離歸零、淨利＝報酬」 |
| `src/lib/rate-rules.test.ts`、`hud-controller.test.ts` | 改 | 隨 Codex 的法定下限改動同步 |

### 4.1 模擬器實測矩陣（Pixel_6_API_35，截圖在 `reports/`）

| 項目 | 結果 | 證據 |
|---|---|---|
| 45 元 / 11 分 | 下限 45.00、差額 0、4.09 元/分、`consider` | 單元測試 + `tmp` 實跑輸出 |
| HUD 開始/完成 | `start_delivery:105\|1` → 跑單中 → 完成回待機 | `reports/snap-A-running.png`、`ui-after-complete.png` |
| 快照停放 60 秒 | 停前 `00:21` → 重開 `00:23`（不含關閉 60 秒） | `reports/snap-C-before-stop.png`、`snap-D-after-stop.png` |
| 跑單頁時間效益 | `315 元/小時`、HUD「每時 $315」 | `reports/ui-running-hourly2.png` |
| 算單頁無里程 | 不再有距離/成本/淨利卡；顯示「只看服務時間」 | `reports/ui-calc-not-distance.png` |
| 設定頁縮放 | 85/100/115/130% 可切，115% 整頁等比放大 | `reports/ui-settings-scale.png`、`ui-scale-115.png` |
| 戰績今日統計 | 1 單 / $105 / 今日工時 6分4秒 / 平均時薪 $1038/時 | `reports/ui-history-fixed.png` |

---

## 5. 已知限制與風險（請特別查這幾項）

1. **`RATE_RULES_ACT_20260721.placeholder` 仍為 `true`**：`fixedFee=10 / singleBaseCost=23.03 / addonBaseCost=14.81 / addonRiskFee=33 / addonHiddenDistanceRiskFee=2` 都是舊花蓮模型的過渡值。這輪把它們在 platform 模式的**輸出**歸零了，但**物件裡的數字沒改**。若某段程式沒走 platform 分支（例如 `calcMinExpectedFee`、`highRiskAddon` 的 legacy 分支），仍可能用到這些數字。
2. **`minExpectedFee`（底線總額）與 `runLowFeeWarning` 仍是舊模型**：跑單頁 low-fee 警示文字仍在用 `HUALIEN_FIXED_FEE`。這在專法下是否還有意義？請判斷。
3. **毛收入時薪顯示 $0/時**：因為「上線時間」在單次測試中為 0。閒置/上線計時的累加邏輯（`idleSeconds`/`onlineSeconds`）未被這輪改動，但也未被真機驗證。
4. **真機完全未驗**：授權三條路徑、鎖屏、省電、廠商懸浮窗、背景定位、CSV 第三方讀取。清單見 `docs/real-device-checklist.md`。
5. **HUD 加單 / 自動精簡 / GPS 實跑**：模擬器上仍只做過部分驗證（Codex 上一輪做過加單 78 元、2 筆；本輪未重跑）。
6. **歷史資料相容**：`parseRunDate` 現在接受 ISO / `run-<epoch>` / `HH:mm` 三種；舊資料若 `id` 是其他格式（例如 uuid）會落到 `HH:mm` 分支被視為「今天」——請判斷這是否會把舊紀錄錯誤歸類。
7. **`bankFeePerPeriod=10` 只在期間對照卡顯示，未從任何「實拿」計算扣除**（戰績的「實拿估算」有扣）。

---

## 6. 請你重點回答的 10 個問題

| # | 問題 | 驗收標準 |
|---|---|---|
| 1 | 專法模式下 `hiddenDistanceFee/estimatedKm/tripCost` 歸零，是否會讓任何**仍在使用這些欄位**的元件顯示誤導資訊？ | 列出所有讀取點與結論 |
| 2 | `legalShortfall` 用「進位到 0.1 的下限」減「平台 2 位小數報酬」，是否會產生錯誤警示？ | 給出正確比較精度建議 |
| 3 | `highRiskAddon` 在 platform 模式改成只看 `rewardBase <= addonRiskFee(33)`，這在專法下合理嗎（短單本來就 ≤45）？ | 指出是否會誤判 |
| 4 | `calcOrderPayout` 用「同一套 `minimumBasicRewardForOrder`」算實際報酬，若平台實際是 `max(45, 4.0835×分)` 而我們用 4.0833，累積差異會不會有意義？ | 用 237 筆規模估算誤差 |
| 5 | 快照 `startTime` 平移後，`Run.duration`（= `now − startTime`）是否仍能反映真實工時？跨日跑單時會不會出錯？ | 指出邊界情況 |
| 6 | 「每 15 秒落地」在長跑單（>8 小時）下對 localStorage 與省電的影響？ | 量化（寫入次數/大小） |
| 7 | `parseRunDate` 落在 `HH:mm` 分支時一律視為「今天」，會不會讓**昨天以前**的舊紀錄被算進今日戰績？ | 指出資料風險與修法 |
| 8 | 戰績頁移除「配送距離/騎乘距離」後，CSV 匯出欄位是否仍一致（有沒有 UI 刪了但匯出還在、或反之）？ | 比對 UI 與 CSV 欄位 |
| 9 | `uiScalePercent` 套在 `<html>` font-size：HUD 原生浮窗（Java，用 dp/sp）**不會跟著縮放**，這個不一致可接受嗎？ | 給出建議 |
| 10 | 目前 `placeholder: true` 的費率若被誤用於對外說明（「已支援專法計價」），文案上有沒有需要加註？ | 指出需要加註的位置 |

---

## 7. 附錄

### 7.1 本輪改動檔案清單

```
M src/app/page.tsx                                     # 結算/快照/計時器/縮放/期間對照卡
M src/app/globals.css, src/app/layout.tsx, src/components/ui/button.tsx, tailwind.config.ts
M src/features/delivery/main/lib/rate-rules.ts         # 4.0833 / 匯費 / calcOrderPayout
M src/features/delivery/main/lib/offer-evaluation.ts   # model / 距離歸零 / platformExpectedReward
A src/features/delivery/main/lib/run-snapshot.ts       # 快照時間還原（純函式）
M src/features/delivery/main/lib/settings-utils.ts     # UI_SCALE_OPTIONS / clampUIScalePercent
M src/features/delivery/main/components/views/{IdlePanel,OfferSummary,RunningPanel,SettingsView,HistoryView}.tsx
M src/features/delivery/main/{types.ts, hud/hud-controller.ts, hud/HudDebugPanel.tsx, lib/native-plugins.ts, lib/run-utils.ts}
A src/lib/platform-payout.test.ts, src/lib/run-snapshot.test.ts
M src/lib/{domain-libs,rate-rules,hud-controller}.test.ts
A docs/real-device-checklist.md, scripts/verify-version.mjs
```

### 7.2 關鍵函式位置（用名稱搜尋，行號會漂移）

| 功能 | 檔案 | 符號 |
|---|---|---|
| 每單法定下限 | `lib/rate-rules.ts` | `minimumBasicRewardForOrder` |
| 平台結算 | `lib/rate-rules.ts` | `calcOrderPayout` |
| 評估模型 | `lib/offer-evaluation.ts` | `evaluateOffer`（`model` / `platformExpectedReward` / `platformRewardGap`） |
| 快照時間還原 | `lib/run-snapshot.ts` | `resolveRestoredRunTiming` / `shiftStartTimeForResume` |
| 介面縮放 | `lib/settings-utils.ts` | `UI_SCALE_OPTIONS` / `clampUIScalePercent` |
| 戰績日期解析 | `components/views/HistoryView.tsx` | `parseRunDate` |
| 跑單結算入帳 | `app/page.tsx` | `commitRunToHistory` |

### 7.3 原始資料

- foodpanda 報酬明細（2026-10-26～11-08，237 筆）由使用者提供，已用於反推費率；本文只引用彙總數字（預估 14,384.47 / 調整 958.89 / 最終 15,343.36 / 首頁 14,385・959・15,469 / 小費 135 / 手續費 10）。
- 法律依據：《外送員權益保障及外送平臺管理法》施行細則（2026-07-21 施行）第 2、3、4、7、9、14 條。

---

## 8. 第二輪（同日追加）：P0 資料遺失修正與入帳分離

### 8.1 修的 P0：按「編輯紀錄」會刪掉該筆

`src/app/page.tsx` 原實作（已刪除）：

```ts
const handleEditRun = useCallback((runId: string) => {
  setData((prev) => ({
    ...prev,
    history: prev.history.filter((run) => run.id !== runId),  // ← 按編輯＝刪除
  }));
}, []);
```

- 影響：戰績頁任一筆紀錄按「編輯紀錄」→ **該筆直接消失**，無確認、無提示。
- 修法：
  - 新增純函式 `applyRunEdit(run, patch)`（`lib/run-utils.ts`）：只更新收入／工時／平台實付，重算 `cpm`、`netProfit`、`payoutAdjustment`。
  - `page.tsx` 改為 `handleUpdateRun`（就地更新，不動筆數）。
  - 戰績頁改成行內編輯表單（收入／工時（分）／平台實付 → 儲存／取消）。
  - 刪除鈕加上 `window.confirm` 二次確認。
- 測試：`src/lib/run-edit.test.ts`（5 條），第一條明寫「編輯不會刪掉紀錄，只改指定欄位」。

### 8.2 新增：平台實付入帳（收入與補差分開）

- `Run` 新增 `platformPaid?: number`（手動登錄平台報表金額）。
- 補差 = `max(0, platformPaid − estimatedReward)`，與「收入」分開顯示。
- 實機驗證：收入 150、預估 105、平台實付 180 → 顯示「平台實付 $180.00 / 補差 $75.00」。

### 8.3 順手修的兩個顯示 bug

| 問題 | 原因 | 修法 |
|---|---|---|
| 紀錄列顯示 `Invalid Date` | 日期標籤用 `new Date(run.id)`，而 id 是 `run-<epoch>` | 改用 `parseRunDate(run)` |
| 編輯輸入可打出 `150.135` | 清理只濾掉非數字與點，允許多個小數點 | 新增 `normalizeEditAmount()`：單一小數點、整數 6 位、小數 2 位 |

### 8.4 本輪驗證

| 項目 | 結果 |
|---|---|
| `tsc --noEmit` | 0 錯誤 |
| 測試 | **66/66**（原 61 + 新增 5） |
| build / APK | 成功，SHA256（見最新 commit） |
| 模擬器實測 | 編輯 105→150 成功且紀錄保留；`$25.0/分`、`$1500/時` 重算正確；平台實付 180 → 補差 75 |
| 截圖 | `reports/edit-9-saved.png`、`reports/edit-12-saved.png`、`reports/edit-13-paid.png` |

### 8.5 仍未處理（留給下一輪）

- Codex 提到的「按期扣費（結算期）」與「MIG9 月租自動計入淨利」尚未實作；目前月租 498 只在設定頁存在，未從任何淨利扣除。
- 費率生效日（`legalRatesThrough` 2026-12-31）已存在，但**沒有 UI 提示「超出期間」以外的說明**。
- 「編輯紀錄」與鍵盤同時出現時，表單會被鍵盤遮住（可用，但體驗待改善）。
- 真機（S25 Plus）尚未驗收；ADB 目前只有 Pixel 6 模擬器。
---

## 9. 第三輪（同日追加）：HUD 操作正確性與便利性

### 9.1 修正的 4 個正確性問題

| # | 問題（修正前） | 影響 | 修法 |
|---|---|---|---|
| 1 | HUD 編輯器金額留空時送出 `start_delivery:0\|1` | 前端因金額 ≤ 0 直接 return → **使用者以為「按了確認沒反應」** | 確認前驗證 `> 0`，不足時標題轉紅字「請先輸入大於 0 的金額」並保持編輯器開啟 |
| 2 | 設定頁「長按確認（取消／完成）」對 HUD **完全無效** | 騎車時單擊就把單完成（誤觸即不可逆） | payload 新增 `confirmLongPress`；HUD「完成配送」單擊只跳 Toast，需長按 900ms 才送出 `complete_delivery` |
| 3 | HUD 可被拖出螢幕外 | 拖出去就再也點不到（只能關掉重開） | 拖曳即時 clamp 在螢幕內（`clampToScreen`） |
| 4 | HUD 位置每次重啟都回預設 (12dp,120dp) | 每次都要重新擺放 | 拖曳放開時寫入 SharedPreferences，重建時還原 |

### 9.2 便利性改善

- 動作按鈕高度 44dp → **48dp**、字級 12sp → **14sp**（戴手套、騎車中點擊）。
- 按鈕送出動作時加 **haptic 回饋**（`HapticFeedbackConstants.CONFIRM`），長按提示用 `LONG_PRESS`。
- HUD 編輯器**預填上一次的金額與單數**（payload `editorAmount` / `editorCount`）。

### 9.3 實機（模擬器）驗證矩陣

| 項目 | 結果 | 證據 |
|---|---|---|
| 金額留空按確認 | 紅字提示、編輯器不關、logcat 無 `editor confirm` | `reports/hud-3-empty-blocked.png` |
| 輸入 105 → 確認 | `start_delivery:105\|2` → 跑單中、HUD `1/2` | `reports/hud-4-running.png` |
| 最後一單單擊「完成配送」 | Toast「長按『完成配送』才會完成」、狀態仍 running | `reports/hud-6-single-tap.png` |
| 長按「完成配送」 | `complete_delivery` → 回待機、今日 2 單 $105 | `reports/hud-7-longpress-done.png` |
| 拖曳後重啟 | HUD 停在新位置（非預設位置） | `reports/hud-9-position-restored.png` |

### 9.4 尚未處理（HUD 相關，下一輪候選）

- 精簡版（72dp 圓）沒有長按／雙擊手勢；目前點擊＝展開（自動精簡時）或回主程式。
- 自動精簡（10/20/30 秒）只在狀態變更時評估，靜止時不會自己觸發（待確認）。
- 編輯器的數字鍵盤是系統 IME，蓋住 HUD 下半部；可考慮內建數字鍵盤。
- 沒有「撤銷上一動作」（誤按下一站只能靠主程式補救）。
---

## 10. 第四輪（同日追加）：服務期間改從「接單」起算

### 10.1 問題

專法的服務期間是 **接單 → 完成**（前往店家＋候餐＋配送都算），但本程式原本的 `acceptedAt = Date.now()`
是「按下開始配送的那一刻」。實務上外送員是先在 foodpanda 接單，之後才打開本 App / HUD，
這段時間就被漏掉 → **服務分鐘低估 → 法定下限算少 → 補差被低估**。

### 10.2 修法

| 位置 | 修改 |
|---|---|
| `page.tsx` | `startDeliveryWith({ ..., acceptOffsetMinutes })`；`acceptedAt = Date.now() − offset×60s` |
| 算單頁 | 新增「接單時間」快捷列：**剛剛 / 1 分前 / 2 分前 / 5 分前**（IdlePanel `acceptOffsetMinutes` + `onAcceptOffsetChange`） |
| HUD 編輯器 | 新增同四段快捷列；動作字串改為 `start_delivery:金額\|單數\|接單偏移` |
| `hud-controller.ts` | 新增 `clampAcceptOffset`（0–30 分）、`HudAction.acceptOffsetMinutes`、intent 透傳 |
| 下游 | 不用改：`actualDuration = 完成 − acceptedAt`、`calcOrderPayout(fee, actualDuration)` 本來就吃這個值 |

### 10.3 實機驗證

| 項目 | 結果 | 證據 |
|---|---|---|
| HUD 編輯器顯示接單時間列 | 剛剛／1 分前／2 分前／5 分前 | `reports/accept-1-editor.png` |
| 選「2 分前」→ 確認 | 動作 `start_delivery:105\|1\|2`，一開跑「本單計時」即 **02:03** | `reports/accept-2-running.png` |
| 完成後戰績 | 今日工時 **2分16秒**、平均時薪 $2779/時 | `reports/accept-4-history.png` |

### 10.4 測試

`src/lib/hud-controller.test.ts` 新增「parseHudAction 支援接單偏移」：
`start_delivery:105|1|2` → 2 分；`|99` → 夾到 30；`|-3` → 0；`add_on` 不帶偏移。

### 10.5 待確認（產品問題，請 Codex 或使用者決定）

1. 接單時間目前只有「剛剛／1／2／5 分前」快捷，沒有精確時間輸入（例如「9:58 接單」）。
2. 疊單（2–3 單）目前只回填一個偏移給「整批」；實務上第二、三單可能是不同時間接的。
   若要精確，`Order.acceptedAt` 需要逐單可填。
3. 若使用者忘記按「開始配送」就直接送到，服務時間會偏短——是否要加「事後補登接單時間」的入口？
---

## 11. 第五輪（同日追加）：HUD 輸入便利性、寫入確認、置頂與對比

### 11.1 30 秒內輸入完成：內建數字鍵盤 + 常用金額

| 改動 | 內容 |
|---|---|
| 免系統輸入法 | `fee.setShowSoftInputOnFocus(false)`，編輯器自帶鍵盤，不會被 IME 蓋住 |
| 常用金額 | 一鍵 **45 / 60 / 80 / 105** |
| 數字鍵盤 | 1–9、`.`、0、⌫，每鍵 42dp |
| 預填 | 沿用上一次金額與單數（加單時直接改金額即可） |
| 接單時間 | 剛剛 / 1 分前 / 2 分前 / 5 分前（同一層） |

### 11.2 「填了卻沒寫入」的防線

`pushAction()` 送出後：

1. 立即 Toast「已送出：開始配送／加單／下一站／完成配送」
2. 記錄 `pendingActionSeq = uiAppliedSeq`
3. 4 秒後若 `uiAppliedSeq` 沒有增加 → Toast「主程式尚未回應，請確認 App 在前景」

（前端每次套用動作都會送新的 `hudPayloadSeq`，所以「有沒有真的寫入」是可觀測的。）

### 11.3 置頂：能與不能

實測（模擬器，Pixel 6 API 35）：

| 前景 App | HUD 是否在最上層 | 證據 |
|---|---|---|
| 桌面（Launcher） | ✅ 是 | `reports/top-3-home.png` |
| Chrome | ✅ 是 | `reports/top-4-chrome.png` |
| 系統設定 | ❌ 被隱藏 | `reports/top-2-settings.png` |

**根因（已用 dumpsys 證實）**：Settings 視窗帶有私有旗標
`HIDE_NON_SYSTEM_OVERLAY_WINDOWS`（Android 11+ 的防點擊劫持機制），
任何第三方懸浮窗都無法覆蓋它，**這是 OS 設計，App 端無法對抗**。

已做的補強：
- `SCREEN_ON` / `USER_PRESENT` / `CONFIGURATION_CHANGED` 廣播 → 重新掛載視窗回到最上層
- 每 3 秒看門狗：`overlayView.isShown()` 為 false 就重新掛載（10 秒冷卻）
- 設定頁明示：「少數 App（系統設定、銀行、權限畫面）會主動隱藏懸浮窗，回到桌面或原 App 就會恢復」

### 11.4 顏色對比（實測計算）

| 配對 | 對比 |
|---|---|
| 白字 on 主要動作 `#D70F64` | **5.07:1**（AA） |
| 白字 on 次要按鈕 `#57374E` | 10.19:1 |
| 次要按鈕邊框 `#B98CA8` vs 面板 `#241B23` | **5.88:1**（原本無邊框，1.64:1 糊在一起） |
| 內文 `#D7C2CF` vs 面板 | 9.96:1 |
| 強調色 `#FF90B9` vs 面板 | 7.92:1 |

### 11.5 實機驗證（截圖）

| 項目 | 結果 | 證據 |
|---|---|---|
| 編輯器自帶鍵盤 + 常用金額 | 無系統 IME，45/60/80/105 一鍵 | `reports/hud-keypad.png` |
| 一鍵 105 → 確認 | Toast「已送出：開始配送」＋立即 1/1 $105 | `reports/hud-toast-sent.png` |
| 加單（夾單 60 / 2 單） | `add_on:60\|2` → 主程式 modal 正確帶入 → 確認後 HUD 變 **1/3、$165** | `reports/addon-2-editor.png`、`addon-4-applied.png`、`addon-5-final.png` |

### 11.6 仍未解的限制

1. 系統設定／權限畫面／部分銀行 App 會隱藏 HUD（OS 機制，無解）。
2 . 疊單的「每單接單時間」仍只有單一偏移（見 §10.5 第 2 點）。
3. 精簡版（72dp）仍無手勢。
---

## 12. 第六輪（同日追加）：依使用者回饋回頭修正 HUD 設計

使用者對第五輪的三點直接否定，這裡記錄「為什麼錯、怎麼改」：

| 回饋 | 我的問題 | 修正 |
|---|---|---|
| 「常用金額 45/60/80/105 哪來的？」 | 是從我自己測試用的 105 元與法定下限 45 元硬湊，**沒有真實依據**；而且平台金額常到小數兩位（53.09、61.26），一鍵整數反而沒用 | **移除整個常用金額列** |
| 「自動預填不用」 | 多數情況金額不同，預填反而要先清空 | **移除** `editorAmount` / `editorCount` 與 Java 預填 |
| 「接單時間我不是默認 30 秒嗎？」 | 使用者指的是「我通常 30 秒內填完」，不是要我提供選項 | **移除四個選項**，改成常數 `DEFAULT_ACCEPT_OFFSET_SECONDS = 30`（服務起點自動往前 30 秒） |
| 「HUB 就是要好輸入，你還一堆按鍵」 | 常用金額 + 12 鍵 + 單數 + 接單時間 = 4 排按鈕，太雜 | 只留 **金額 + 1/2/3 單 + 3×4 數字鍵 + 取消/確認** |

### 12.1 為什麼不能乾脆用系統鍵盤

實測（`dumpsys input_method`）：HUD 編輯器是 `TYPE_APPLICATION_OVERLAY` 視窗，
即使 EditText 取得焦點（`mServedView=EditText`），**`mInputShown=false`** ——
Android 不會對懸浮窗顯示輸入法。所以內建數字鍵不是裝飾，是唯一能輸入的方法。

### 12.2 驗證

| 項目 | 結果 | 證據 |
|---|---|---|
| 編輯器只剩必要按鍵 | 金額 / 1·2·3 單 / 數字鍵 / 取消·確認 | `reports/hud-min-keypad.png` |
| 小數兩位 | 點 5·3·.·0·9 → `start_delivery:53.09\|1`，總預估收入 $53.09 | `reports/hud-decimal-applied.png` |
| 接單時間預設 30 秒 | 確認後立刻顯示「本單計時 **00:32**」 | 同上 |
| 測試 | 67/67 通過 | — |
---

## 13. 第七輪：HUD 以「夾單／疊單輸入」為核心（逐單金額）

### 13.1 問題

原本 HUD 只能輸入「總額 + 單數」，主程式再用 `splitFeeAcrossOrders()` 平均拆分。
但實務上疊單／夾單**每單金額不同**（例：53.09 與 61.26），平均拆分会讓
「本單資訊」與後續法定下限計算都對不上平台明細。

### 13.2 做法

| 層 | 改動 |
|---|---|
| HUD 編輯器 | 單數 1/2/3 → 出現「第1單／第2單／第3單」金額晶片；點晶片切換輸入目標，`正在輸入：第 N 單` 提示目前編輯哪一單 |
| 送出格式 | `start_delivery:53.09+61.26\|2`（`+` 分隔逐單金額；單筆時就是 `45\|1`） |
| 前端解析 | `parseHudAction` → `feeTexts: string[]`；`HudIntent.start_delivery` / `open_add_on` 新增 `fees: number[]` |
| 建單 | `startDeliveryWith` 與 `handleAddOnConfirm` 收到 `fees` 且長度等於單數時**直接使用逐單金額**，否則才退回總額平均拆分 |
| 驗證防線 | 任何一單金額為空或 ≤0 → 標題轉紅字「請輸入第 N 單的金額」，**不送出** |

### 13.3 驗證（模擬器）

| 項目 | 結果 | 證據 |
|---|---|---|
| 2 單兩筆不同金額 | 輸入 53.09 → 切第2單 → 61.26 → 確認 | `reports/multi-2-twoorders.png` |
| 送出字串 | `start_delivery:53.09+61.26\|2` | logcat `editor confirm ... amounts=53.09+61.26` |
| 總額 | **$114.35**（= 53.09 + 61.26，非平均） | `reports/multi-4-applied.png` |
| 第一單金額保留 | 本單資訊顯示 **$53.09** | 同上 |
| 測試 | 68/68（新增逐單金額解析測試） | — |

### 13.4 待確認

1. 目前逐單金額輸入時，**預估時間仍是整批一個值**（`minutes/count` 平均）。若平台逐單時間差異大，法定下限會不準；是否要比照金額做成逐單時間？（HUD 按鈕會再多一層，需取捨）
2. 加單（夾單）也支援逐單金額，但主程式「夾單」視窗目前仍只顯示總額欄位，逐單金額是從 HUD 帶進去的；若要手動改，需要在該視窗加逐單欄位。
---

## 14. 第八輪：修正「夾單／疊單」的資料模型（使用者定義）

### 14.1 使用者的定義（以此為準）

| 名詞 | 定義 | 接單當下看到的金額 |
|---|---|---|
| **夾單**（add-on） | 接了 A 單、取餐後平台又派一張 → 追加到同一趟 | 新單自己的金額 |
| **疊單**（stacked） | **一個金額內含兩單**（例：$114.35 其實是 2 單） | **只有一個總額**，看不到逐單金額 |

### 14.2 第七輪做錯的地方

第七輪把 HUD 改成「逐單金額輸入」（`53.09+61.26`），但**使用者在平台上只看得到一個金額**，
逐單輸入等於要求他輸入他根本看不到的數字 → 已**全部還原**。

### 14.3 正確模型

- 輸入：**一個總金額 + 單數**（單數 1/2/3）
- 記錄：沿用 `splitFeeAcrossOrders()` 平均拆分（僅為內部記帳與顯示，不代表平台逐單金額）
- 計算：**法定下限逐單計算後加總**（每單 `max(45, 4.0833×每單分鐘)`），與「一個總額」分開呈現
- 說明：算單頁在單數 > 1 時明示「平台只給一個總額；法定下限逐單分開計算（每單至少 45 元）」

### 14.4 驗證（模擬器）

| 項目 | 結果 | 證據 |
|---|---|---|
| 編輯器 | 金額 + 1/2/3 單 + 數字鍵 + 取消/確認（無逐單晶片） | `reports/stack-3-editor.png` |
| 疊單 2 單輸入 114.35 | `start_delivery:114.35\|2`、總預估 **$114.35**、本單 $57.18（均分僅供顯示） | `reports/stack-5-applied.png` |
| 單數按鈕 | 已修回（前一次清理誤刪，已補並重新驗證） | 同上 |
| 測試 | 68/68 | — |

### 14.5 這輪的教訓（記錄給後續稽核）

「一個金額內含多單」是平台的顯示慣例；App 不應把自己的內部拆分當成使用者輸入。
未來若要做逐單，只能**事後**（平台明細出來後）補登，而不是接單當下要求輸入。
---

## 15. 第九輪：逐單分開計算並落帳，供日後對帳

### 15.1 需求

「每一個夾單跟疊單的時間都要依據公式分開計算，在結算及記錄時都要清楚，方便之後對帳。」

### 15.2 做法

| 層 | 改動 |
|---|---|
| 型別 | `RunBreakdownItem` 新增 `serviceMinutes` / `legalMinimum` / `payout` / `shortfall` / `acceptedAt` / `completedAt` |
| 計算 | 新增純函式 `buildRunBreakdown(orders, rules)`（`lib/run-utils.ts`）：**每一單各自**算 30 秒規則分鐘、`max(45, 4.0833×分鐘)` 下限（進位 0.1）、`max(報價, 下限)` 實付、差額 |
| 結算 | `commitRunToHistory` 改用 `buildRunBreakdown`，逐單寫入紀錄 |
| 紀錄 UI | 戰績「訂單拆分」每單多一行 **對帳**：服務 X 分 · 下限 $Y · 已達標／少 $Z |
| CSV | 表頭新增 4 欄：`服務分鐘`、`法定下限`、`平台報價`、`下限差額`（16 → 20 欄） |

### 15.3 驗證

| 項目 | 結果 | 證據 |
|---|---|---|
| 戰績逐單對帳 | 2 單各自顯示「服務 1 分 · 下限 $45.00 · 已達標」 | `reports/recon-5-breakdown.png` |
| CSV 欄位 | 20 欄，值為 21.00 / 85.80 / 85.80 / 25.80 | 終端輸出（見 commit） |
| 測試 | **74/74**（新增 `run-breakdown.test.ts` 6 條：45 元/11 分、疊單各 12.5 分→13 分、實際超時差額 67.5、30 秒規則、逐單不同時間、時間戳保留） | — |

### 15.4 對帳時可以怎麼查

1. 戰績 → 展開任一趟 → 「訂單拆分」逐單看 **服務分鐘 / 法定下限 / 差額**。
2. 匯出 CSV → 用 Excel 篩選「下限差額 > 0」的列，就是平台可能少給的單。
3. 若已在編輯紀錄填入「平台實付」，會另外顯示 `平台實付 / 補差`。

### 15.5 注意

- 疊單的「平台報價」是**本程式依總額平均拆分**的結果（平台上你只看到一個總額）；
  真正要對帳時請以 CSV 的「行程總收入」對平台明細，逐單金額欄位僅供差異比對參考。
- `serviceMinutes` 依第 3 條規則：未滿 30 秒不計、滿 30 秒進 1 分鐘（測試已鎖住）。
---

## 16. 第十輪：把時間標清楚（對帳用時間戳）

使用者結論：「不用事後補登，把時間標好，我再請 AI 核對也一樣。」

### 16.1 做法

| 層 | 改動 |
|---|---|
| 型別 | `Run` 新增 `startedAt` / `endedAt`（趟次起訖） |
| 寫入 | `commitRunToHistory` 寫入 `startedAt = runStartTime`、`endedAt = 結算當下` |
| 逐單 | `RunBreakdownItem.acceptedAt / completedAt` 已在第九輪寫入，這輪**顯示出來** |
| 紀錄 UI | 每單「對帳」列下多一行：`接單 13:57:08 / 完成 13:58:02` |
| CSV | 新增 `接單時間`、`完成時間`（`YYYY-MM-DD HH:mm:ss`），20 → **22 欄** |
| 格式 | 新增 `formatReconTimestamp(epochMs)` |

### 16.2 驗證

| 項目 | 結果 | 證據 |
|---|---|---|
| 戰績逐單時間 | 兩單各自顯示「接單 13:57:08 / 完成 13:58:00（02）」 | `reports/recon-8-timestamps.png` |
| CSV | 22 欄，含 `"2025-11-13 10:13:30","2025-11-13 10:34:30"` | 終端輸出 |
| 測試 | 74/74、`tsc` 0 | — |

### 16.3 給 AI 對帳的建議欄位組合

1. `趟次總收入` + `趟次總時間(秒)` → 對平台「報酬明細」該筆的總額與時間。
2. 每單的 `接單時間` / `完成時間` → 對平台上該單的服務期間。
3. `服務分鐘` / `法定下限` / `下限差額` → 判斷是否有少給，以及少多少。

> 疊單的逐單 `平台報價` 仍是本程式平均拆分（平台只給總額），對帳時請以「趟次總收入」為準；
> 逐單的時間與下限則是逐單獨立計算，可直接採信。