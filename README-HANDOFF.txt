接單輔助程式 — 代理交接包（2026-11-26）
========================================

這一份是「接手入口」。先用 30 秒讀完，再決定要不要細讀 HANDOFF.md。

1) 先看什麼
   - HANDOFF.md   → 完整交接文件（架構、已完成、未完成、地雷、下一步）
   - HANDOFF.json → 機器可讀狀態（HEAD、APK sha、測試數、待辦清單）
   - 同資料夾的 APK → 熊貓跑單輔助-latest.apk（sha256 前16: 請見 SHA256SUMS.txt）

2) 交接前提（四項都對再動手）
   cd C:\dev\panda-helper
   git log --oneline -5
   git status --porcelain
   npm.cmd run test:hud           → 期待 136 / 136
   node node_modules\typescript\bin\tsc --noEmit

3) 目前狀態一句話
   已完成：原生狀態機、HUD 直連、金額遮罩、資料驅動估時（P80）
   程式完成但未端到端驗證：P0「HUD 完成→寫戰績」（commit 6bff4c4）
   未開始：P1 預估時間自動帶入＋人工鎖定

4) 接手第一件事（建議）
   用 Android 模擬器 Pixel_6_API_35 驗 P0：
     adb logcat -s JsEvent DeliveryEngine
     期待看到：adoptSummary → historyCommitted → command complete_delivery committed
   注意：HUD 20 秒會自動精簡，測試前先到設定關閉「自動切精簡」；
        完成鍵預設要長按（adb 用 input swipe 同一點 1200ms 模擬）。

5) 不要做的事
   - 不要手改 src/features/delivery/main/lib/estimate-model.ts（它是由工具產生的）
   - 不要把遮罩規則改回「每鍵重新格式化」（會產生 0.045）
   - 不要在沒有看 git log 的情況下改 page.tsx / HudOverlayService.java（可能有其他代理在改）