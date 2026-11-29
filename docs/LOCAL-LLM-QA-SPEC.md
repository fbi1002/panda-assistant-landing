# 本地模型（Qwen3.5-9B）模擬器重複測試與嚴謹驗收規範

> 適用範圍：`D:\code\接單輔助程式` 之本機 Android 模擬器重複回歸測試（`scripts/local-emulator-qa.mjs`）。
> 核心原則：**決定性程式碼做執行與硬斷言、本地 LLM（`http://127.0.0.1:18081`，`Qwen3.5-9B-Q6_K`）做嚴格日誌與跨輪漂移稽核**——不消耗雲端額度、不允許幻覺放行。

---

## 一、職責邊界（為什麼這樣分工）

| 層級 | 執行者 | 職責 | 嚴禁事項 |
|---|---|---|---|
| **執行與硬斷言** | `scripts/local-emulator-qa.mjs`（Node + ADB + WebView CDP + UIAutomator） | 冷啟動、`pm clear`、點擊座標、注入錯誤、讀取 SQLite/localStorage/logcat、逐項比對精確預期值 | 禁止用人工目視或自然語言「感覺像通過」替代數值斷言 |
| **重複測試稽核** | 本地 `llama.cpp`（`Qwen3.5-9B-Q6_K`，`temperature=0`） | 掃描多輪測試 JSON 報告與 `logcat` 錯誤流，偵測：跨輪不穩定（flaky）、異常耗時飆升、未預期例外/ANR/StrictMode、IPC 喚醒超標，輸出嚴格 JSON 結論 | 禁止本地模型自行修改正式原始碼、禁止在有 FAIL 斷言時輸出 PASS |

---

## 二、每輪必測 19 項嚴格驗收標準（零容錯）

每一輪開始前**必須**執行 `adb shell pm clear com.deliveryassistant.app` 與授權 `SYSTEM_ALERT_WINDOW`，確保零殘留狀態：

1. **冷啟動與版本守門**：`document.readyState === 'complete'` 且 `dataset.appVersion` 等於 `package.json` 版本號。
2. **Android 15 安全區邊距檢查**：原生 `MainActivity` 頂部容器已套用系統狀態列 inset（頂部無重疊）。
3. **DeliveryEngine 原生 SQLite 自測**：`engineSelfTest` 必須回報 `DeliveryEngine selftest PASS`（28/28），含 DB v3 `estTimeSource` 與 `completed_runs_outbox`。
4. **估時自動帶入**：輸入 `4500` → 顯示 `45.00`、自動帶入 `11` 分、來源標示「歷史參考」。
5. **人工修改優先**：手改 `35` 分 → 來源變「手動設定」。
6. **平台估時來源切換**：點擊來源膠囊可切換為「平台時間」（`platform`）與切回「手動設定」（`manual`）。
7. **改金額不覆蓋人工值**：改金額為 `8000` → 分鐘維持 `35`、來源仍為人工／平台。
8. **清除恢復自動帶入**：點清除鈕後再輸入 `8000` → 自動帶入 `20` 分（歷史參考），不得鎖死。
9. **P0-1 HUD 寫入失敗保護（注入 `QuotaExceededError`）**：HUD 結算時若 `localStorage.setItem` 失敗，頂部必須出現「戰績儲存失敗」紅條、進行中訂單保留於畫面。
10. **P0-1 寫入失敗重試恢復**：解除注入並點「重試儲存」→ 戰績落地、紅條消失、原生 Outbox 清空。
11. **P0-2 背景連跑兩趟 Outbox 留存**：App 在背景連完第 1 趟（`\$75`，`manual` 25 分）並立即開完第 2 趟（`\$55`，`history` 13 分）→ 原生 Outbox 同時保有 2 筆。
12. **P0-2 回前景自動補帳與來源保留**：切回前景 → 自動寫入兩趟（總計 3 趟 `55/60/75`）、Outbox 歸零、`\$75` 訂單保留 `estimateSource: 'manual'`、首頁「今日 3 單」同步。
13. **HUD 背景低耗電 IPC 節流驗證**：切回桌面顯示跑單中 HUD 並觀察 4 秒，確認 `HUD_UPDATE` 次數 ≤ 3 次（證明 1Hz 頻繁喚醒已消除），且原生時鐘仍正常走動。
14. **P0-3 HUD 長按完成與完整重置**：1200ms 長按「完成配送」→ HUD 立即切回 `idle`（`startButton` 出現、`nextButton` 消失）、金額回 `--`、指標卡隱藏、切回前景戰績累計 4 趟。
15. **P0-5 HUD 兩位數自帶鍵盤測試**：點擊 HUD「開始配送」→ 以真實觸控點擊自帶鍵盤 `4` → `5` → `確認` → 驗證 `DeliveryEngine` 收到 `fee === 45`（嚴禁變成 `0.45`）。
16. **P1-2 跨午夜自動換日與每日自動歸檔**：覆寫 `Date.now` 往後推 1 天並觸發 `visibilitychange` → 首頁與戰績頁今日單數歸零、前一日資料自動寫入 `dailySnapshots` 且原始 4 筆歷史完整保留。
17. **P2-3 JSON 完整備份與匯入還原**：產出備份 JSON → 清空 `history` 與 `dailySnapshots` → 匯入還原 → 驗證筆數與內容 100% 還原且無重複。
18. **戰績頁介面潔淨**：顯示「按日查看」「完整備份 JSON」「匯入還原」，且在 `onlineSeconds === 0` 時隱藏 4 張恆 0 卡片。
19. **設定頁介面正確**：HUD 不透明度按鈕依序為 `60% / 70% / 85% / 100%`，且四張卡片並列無錯層；全程 `AndroidRuntime:E` / `FATAL EXCEPTION` 必須為 0。

---

## 三、執行指令

```powershell
# 執行 2 輪完整回歸 + 本地 Qwen3.5-9B 嚴格稽核（零雲端額度消耗）
node scripts/local-emulator-qa.mjs --rounds 2

# 壓力測試 5 輪（發版前可跑）
node scripts/local-emulator-qa.mjs --rounds 5

# CI 環境無本地模型時（僅跑決定性斷言）
node scripts/local-emulator-qa.mjs --rounds 1 --no-local-llm
```

---

## 四、本地模型稽核退場與安全守則
1. 遵守 `C:\Users\fbi10\.dsh\tools\local-llm-busy.lock`，與 DSH／Hermes 共用本機 GPU 不衝突。
2. 強制 `temperature: 0` 與嚴格 JSON Schema 輸出；若本地模型回傳非 JSON 或連線失敗，腳本明示降級警告但**絕不掩蓋任何硬斷言失敗**。
3. 最終是否放行發版，採取 **雙重 AND 閘門**：`全部輪次硬斷言 100% 通過` **AND** `logcat 零 Crash/ANR` **AND** `本地模型稽核 verdict === "PASS"`。
