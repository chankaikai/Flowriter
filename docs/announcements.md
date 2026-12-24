# 公告與遠端功能開關（維護者手冊）

不用自己的伺服器：公告與功能開關放在倉庫的一個加密檔案裡，軟體啟動時與每 4 小時拉一次。

## 結構

| 項目 | 位置 |
| --- | --- |
| 已發布的檔案（加密＋簽名） | `.github/.cache/fw-n.dat` |
| 公開參數（公鑰、混淆金鑰、預設來源） | `src/renderer/src/lib/announce/keys.ts` |
| 核心（加密、簽名、校驗、篩選、保險箱） | `src/renderer/src/lib/announce/core.ts` |
| 軟體端（拉取、已讀、功能開關） | `src/renderer/src/lib/announce/store.ts` |
| 後台網頁（獨立檔，也是內置入口的內容） | `tools/announce-admin.html`（由 `announce-admin.template.html` 產生） |
| 草稿＋自動發布 | `.github/.cache/src.json` ＋ `.github/workflows/announce.yml` |

改了 `core.ts`、`keys.ts`、`guides.ts`、`commands.ts` 或範本後，執行 `node scripts/build-admin.mjs` 重新產生後台網頁（測試會檢查它是否最新）。

## 安全模型

- **簽名（ECDSA P-256）**：軟體只接受私鑰簽過的內容。倉庫被改、被人塞假檔案都沒用，所以沒有人能偽造公告或遠端關掉功能。
- **加密（AES-GCM）**：只是不讓人在倉庫裡一眼看到內容（金鑰在軟體裡，屬於混淆，不是保密）。真正需要保密的東西只有私鑰與令牌，它們不在程式碼裡。
- **防回滾**：檔案裡的 `seq` 是發布時的 Unix 秒，軟體不接受比看過的更舊的檔案。
- **後台保險箱**：私鑰、令牌、翻譯金鑰用「帳號＋密碼＋驗證口令」三項一起推導的金鑰加密（PBKDF2 31 萬次）存在本機；任何一項不對都只會「解不開」，不會透露是哪項錯。連續失敗會逐次加長等待。
- 軟體裡的隱藏入口只是不顯眼，別人讀程式碼能找到它；但進去之後沒有私鑰和令牌什麼也做不了。
- 私鑰請另存（密碼管理器、離線備份），不要放進倉庫。遺失私鑰就無法再發布，只能換一把新的並發新版（新公鑰要寫進 `keys.ts`）。

## 三種發布方式

1. **改倉庫草稿**：在 GitHub 網頁編輯 `.github/.cache/src.json`，格式見下。需要先把私鑰 JSON 存成倉庫 Secret `ANNOUNCE_SIGN_KEY`，Action 會簽名、加密並提交 `fw-n.dat`。注意：倉庫公開時草稿是明文，別人看得到；要保密請用方式 2 或 3。
2. **獨立後台網頁**：雙擊 `tools/announce-admin.html`。第一次進去填帳號、密碼、驗證口令，貼上私鑰、GitHub 令牌（Fine-grained，只授權這個倉庫的 Contents 讀寫，記得設過期）。
3. **軟體內隱藏入口**：「設定 → 關於」或「說明 → 關於」裡連點版本號 7 次，在命令提示輸入 `admin`，之後和方式 2 相同（保險箱存在軟體自己的儲存空間，與方式 2 各自獨立，可用「匯出／匯入保險箱」搬移）。

## 草稿格式（方式 1）

```json
{
  "notices": [
    {
      "id": "2026-12-maintenance",
      "level": "red",
      "popup": true,
      "ts": 1798000000000,
      "expires": 1798600000000,
      "minVer": "1.0.5",
      "title": { "zh-TW": "標題", "en": "Title" },
      "body": { "zh-TW": "內容", "en": "Body" },
      "link": { "url": "https://example.com", "label": { "zh-TW": "了解詳情" } }
    }
  ],
  "features": [
    { "id": "univer", "label": "試算表", "off": true, "reason": "P0：…", "cmds": ["doc.univerguide", "guide.univer"] }
  ]
}
```

等級 `red` > `orange` > `blue` > `green`（優先級由高到低）。`popup: true` 會彈窗，必須點叉才能關；全新安裝的第一次啟動不彈，開屏動畫與更新說明顯示時也先不彈。

## 遠端關閉功能

在 `features` 裡加一個 `off: true` 的開關，`cmds` 填要隱藏的命令 id（結尾 `*` 為萬用字元，命令清單在後台網頁裡可搜尋）。軟體會把這些命令從選單、功能區、命令面板與快捷鍵一起拿掉；斷網時使用上次驗證過的快取。以下命令受保護、永遠不會被關掉：`nav.commands`、`app.settings`、`app.about`、`app.checkUpdate`、`file.save`、`file.open`、`file.new`，確保用戶隨時能存檔和更新。

目前只能依「命令」關閉；功能若沒有對應命令（例如只是文件裡的某種代碼塊），需要先給它一個命令 id，或發新版。新功能上線時，記得在後台新增對應的開關。
