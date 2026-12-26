# GitHub + Gitee 雙倉庫

目標：國內用戶讀公告、檢查更新更快。GitHub 仍是唯一的「主倉庫」（我們的提交、CI、發版都在這裡），Gitee 是自動同步的鏡像。

## 一次性設定（你做）
1. 在 Gitee 建一個**公開**倉庫（建議同名 `Flowriter`），不要初始化 README。
2. Gitee → 設定 → 私人令牌，勾選 `projects`，複製令牌。
3. GitHub 倉庫 → Settings → Secrets and variables → Actions：
   - Secrets 新增 `GITEE_TOKEN` = 上面的令牌
   - Variables 新增 `GITEE_REPO` = `你的Gitee用戶名/倉庫名`
4. 到 Actions → 「Mirror to Gitee」→ Run workflow 先手動跑一次。之後 main 每次有提交、你打標籤、以及每 20 分鐘都會自動同步。

## 後續（等你說要做）
- 軟體端把 Gitee 的 raw 地址加進公告來源並排在前面；
- 更新檢查優先 Gitee Releases（你發版時需要在 Gitee 也傳一份安裝包，或另寫 Action 上傳）；
- 後台發布時可選擇同時寫 Gitee（需要多一個 Gitee 令牌）。
