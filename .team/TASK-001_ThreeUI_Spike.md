# TASK-001｜ThreeUI Spike（Next 15 + React 19）

- 狀態：待派工
- 建立：2026-12-10（由 AionUi 管家建立）
- 建議執行者：軟體工程助手（實作）＋ 品質審查助手（驗收）

## 目的

在**不影響現有正式頁面**的前提下，驗證 `@designcodeio/threeui`（MengTo/threeui，MIT）
能不能在 Next 15.5.9 + React 19.2.1 上正常運作，並產出一個可肉眼檢查的 demo 頁。

## 範圍（只准做這些）

1. 從 `master` 開分支 `feat/threeui-spike`。
2. `npm i three @designcodeio/threeui`（注意：three 版本需 `>=0.149 <1`）。
3. 新增**一條獨立路由** `/threeui-demo`（`src/app/threeui-demo/page.tsx`），
   用 `next/dynamic` + `ssr:false` 載入 client-only 元件。
4. 放 2～3 個 Community 元件（例如 hero 卡片、按鈕、展示卡）即可，不必全上。
5. 跑 `npm run build` 確認成功。

## 禁止

- 不動 `src/app/page.tsx`（DeliveryDashboard）與任何現有頁面／元件。
- 不動 `android/`（ThreeUI 是 web 元件，Android HUD 用不到）。
- 不新增後端 API、不改 `.env`、不裝其他 UI 框架。
- 不合併回 `master`、不 push（等使用者看過 demo 再說）。

## 驗收標準（品質審查助手要逐項確認）

- [ ] `npm run build` 通過，且 build log 沒有新增的 warning/error
- [ ] `git diff master --stat` 只出現：`package.json`、`package-lock.json`、新路由檔、必要樣式
- [ ] demo 頁在瀏覽器可開啟、無 console error、FPS 正常
- [ ] `three` 未被打包進其他既有頁面（檢查 build 產物的 chunk 大小變化）
- [ ] 記錄 bundle 增量（gzip 前後）

## 附註

- 素材授權：ThreeUI 程式碼為 MIT，但 `ASSET-LICENSES.md`、`FONT-LICENSES.md` 另有條款，
  正式採用前需人工確認。
- 本 repo 已建 Graphify 圖譜（`graphify-out/`，已在 `.gitignore`），
  可透過 AionUi 的 `graphify` MCP 查「這個函式被誰呼叫」，改動前先查。
