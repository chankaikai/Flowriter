# Flowriter 後台管理（獨立應用）

把「連點版本號 7 次」進入的開發者後台做成獨立的桌面程式，功能完全相同（公告、功能開關與灰度、主題市場、連線與密鑰、歷史與回滾、發布）。

- 介面來源：`tools/announce-admin.template.html`，由 `scripts/build-admin.mjs` 產生 `tools/announce-admin.html`（會帶入最新的命令清單）。
- 打包：GitHub Actions 的「Admin app」工作流程（有相關檔案變更時自動跑，也可手動執行），產物在該次執行頁面底部的 Artifacts 下載，**不會建立 release 或 tag**。
- 本機打包：`node scripts/build-admin.mjs && mkdir -p admin/dist && cp tools/announce-admin.html admin/dist/index.html && cd admin && npm install && npx tauri build`
- 資料都在本機：金庫存在這個程式自己的本機儲存裡，與軟體本身互不影響。
