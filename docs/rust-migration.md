# Rust 遷移（Tauri，與 Electron 並行）

原則：**一點一點來，每一步 Electron 版都照常能用。** 前端程式碼不動，`window.api` 的形狀不變；
Electron 由 preload 注入，Tauri 由 `src/renderer/src/lib/tauriApi.ts` 補上（走 Rust `invoke`）。

## 結構

```
crates/flowriter-core/   純 Rust 邏輯，零第三方依賴，離線也能 `npm run test:rust`
src-tauri/               Tauri 外殼：把 core 包成 command（名稱 file:read → file_read）
src/renderer/src/lib/tauriApi.ts   前端轉接層；未遷移的方法回傳空結果並在主控台提示
vite.web.config.mts       Tauri 用的前端建置（不經 electron-vite）
```

## 進度（對應 `src/main/index.ts` 的 IPC 群組）

| 群組 | 狀態 |
| --- | --- |
| file:open/read/save/saveAs/stat/create/dataUrl、dir:read、path:rename/trash、folder:open/listAll/search、image:save | ✅ core 已實作並有單元測試；Tauri command 已寫（尚未在真機編譯） |
| history:*（11 條：save/delete/clear/dismissed/dismiss/milestone/list/read/readAll/index/readKey） | ✅ core 已實作（含與 Node 相同的 SHA-1 資料夾命名，磁碟格式相容舊快照）並有測試；Tauri command 已寫。想與 Electron 版共用快照：設環境變數 `FLOWRITER_DATA_DIR` 為 Electron 的 userData |
| capsule:*（4）、drawer:read/write、notes・refs・locks:read/write（加密 sidecar） | ✅ core 已實作並有測試（格式與舊版相同：`FWENC1\n`＋base64(iv\|tag\|密文)、`sidecar.key`）；AES-GCM 由 Tauri 外殼用 `aes-gcm` 套件提供（核心只處理格式，加密本身這裡沒法驗證，需在真機用舊版加密檔互讀確認） |
| voice:read/write/save/load/delete（音檔與索引） | ✅ core 已實作並有測試；二進位暫以數字陣列傳輸 |
| ai:rewrite／test／balance、imagehost:upload、voice:transcribe（對外 HTTP） | ✅ 組請求與解析回應（含所有錯誤文字）在 core，用假回應完整測試；真正發請求由外殼的 reqwest 負責（未在真機驗證）。無串流，與 Electron 版一致 |
| cache:size／clear | ✅ core `cache.rs`：改成直接處理 WebView2 資料夾（`%LOCALAPPDATA%\<identifier>\EBWebView\Default`）裡的 Cache、Code Cache、GPUCache 等目錄，只刪快取、保留 localStorage／IndexedDB；被佔用的檔案略過。只有 Windows 有，其他平台回報 0 |
| data:*（備份／還原／搬移資料夾／重新啟動） | ✅ core `backup.rs`（.flowbak 格式與 Electron 相同、防路徑穿越、搬家不覆蓋、開機指標檔）＋ shell 指令；還原後會重載 sidecar 金鑰 |
| git:*（呼叫系統 git） | ✅ core `gitsync.rs`（流程、中文訊息、遠端位址驗證、分批 add，用假 git 測試）＋ shell 以 std::process 執行（有逾時、不提示帳密、Windows 不跳黑窗） |
| music:*、ambient:* | ✅ core `music.rs`（library.json 與 Electron 同格式、只動索引不刪檔、路徑不出庫、同名不覆蓋；氛圍音先找使用者檔再找內附檔）＋ shell 指令（音訊以原始位元組回傳，不經 JSON）；`tauri.conf.json` 已加 `resources/ambient` 打包 |
| inbox:append／path | ✅ core `inbox.rs`（格式與 Electron 相同）；全域快捷鍵與浮動輸入視窗 ⬜（等多視窗） |
| graph:build | ✅ core `linkgraph.rs`（不用 regex 套件，手寫掃描，含 Electron 測試的同一組案例；唯讀掃描、2MB 上限、深度 8、最多 3000 檔） |
| ai:*、voice:*、imagehost:upload（HTTP 請求） | ⬜ 需要 reqwest |
| export:save（另存對話框＋寫檔） | ✅ |
| export:cards 的 ZIP 打包與參數檢查、export:image 寬度限制 | ✅ core `export.rs`（ZIP 以 python `zipfile` 驗證過，中文檔名正確） |
| export:pdf／print／image／cards 的畫面渲染 | ✅ CI 已編譯（待實機驗證）Windows：隱藏 WebView2 視窗＋DevTools Protocol（`Page.printToPDF`／`captureScreenshot`），列印用 `WebviewWindow::print()`（`src-tauri/src/export_render.rs`）；已提交待 CI 編譯與實機驗證，其他平台尚未實作 |
| 自動更新 | ✅ core `update.rs`（版本比較、解析 Release、挑安裝檔、狀態機、SHA-256 校驗，有測試）＋ shell（GitHub Releases API、串流下載、校驗後開啟安裝程式並結束）。與 Electron 版不同：Tauri 內建更新器要簽章金鑰，這裡改成「下載官方 Release 的安裝檔＋比對 GitHub 提供的 sha256」，沒有簽章驗證；Release 需有 Tauri 打出的 NSIS 安裝檔（見 `.github/workflows/tauri.yml`） |
| 原生選單 | ✅ 只有 macOS 有（與 Electron 版相同，Windows／Linux 不設）；cfg 限定 macOS，Windows CI 不會編譯到，需在 Mac 上驗證 |
| 毛玻璃（`window-vibrancy`）、外框底色／明暗主題 | ✅ core 判斷支援度（build ≥ 22621）、解析 Electron 十六進位色（AARRGGBB）；shell 套用 acrylic／mica／vibrancy。Windows 標題列按鈕的顏色改由前端自繪，不再需要 `symbolColor` |

## 在 Windows 上試跑

1. 安裝 Rust（rustup）與 WebView2（Windows 11 已內建）、Visual Studio Build Tools（C++ 桌面開發）。
2. `npm i -D @tauri-apps/cli@^2`
3. 核心測試：`npm run test:rust`（不需要網路以外的任何東西）
4. 外殼：`npm run tauri dev`（第一次會下載並編譯 Tauri，約 5–10 分鐘）

## 已知限制 / 風險

- `src-tauri` 這一輪**沒有編譯過**（開發環境連不上 crates.io），第一次 `tauri dev` 可能要修 API 小差異。
- `image:save` 暫時用數字陣列傳二進位，大圖會慢；之後改用 Tauri 的 raw request。
- 視窗目前用系統標題列以外的無邊框（`decorations:false`），自訂標題列拖動區與視窗按鈕還沒接。

## 視窗基本功能（單一視窗）

| 項目 | 狀態 |
| --- | --- |
| 關閉詢問（未儲存／退出）、`setDirty`、`forceClose` | ✅ core `window.rs` 狀態機（有測試）＋ shell `on_window_event`；三選項（儲存／不儲存／取消）因對話框外掛只保證兩顆按鈕，改成兩段式詢問 |
| `confirm`、`appVersion`、`openExternal`（只允許 http(s)/mailto）、`reveal` | ✅ |
| 最小化／最大化／關閉、拖曳、全螢幕、釘住小視窗、歡迎畫面鎖定 | ✅ shell 指令 ＋ 前端 `windowChrome.ts`（沿用既有 `-webkit-app-region` CSS 判斷拖曳區，右上角自繪三顆按鈕） |
| `onMenu`／`onFullscreenState` 事件 | ✅ 前端直接呼叫事件外掛內部指令（未驗證，若收不到事件要改用 `@tauri-apps/api`） |
| 多視窗：新視窗、分頁拖出／拖入（命中測試、位置計算在 core）、同一檔案只在一個視窗開啟、圖譜視窗＋節點點擊轉回開啟它的視窗 | ✅ core `window.rs`（有測試）＋ shell |
| 收件匣浮動窗＋全域快捷鍵（三組備援）、失焦關閉 | ✅ 用 `tauri-plugin-global-shortcut`；快捷鍵字串轉成 `CmdOrCtrl`（未驗證解析） |
| 單一實例、雙擊 .md 開啟（`fileAssociations`）、命令列帶檔案 | ✅ `tauri-plugin-single-instance`；前端未就緒時先排隊 |
| 本機圖片 `inkwell://` 協定（只放行圖片副檔名，不含 ico） | ✅ Windows 網址是 `http://inkwell.localhost/local/…`，前端 `path.ts` 已依平台切換 |
| 剪貼簿：區域截圖（clip:capture／region）、寫入 PNG、剪貼簿收集 | 🟡 CDP 截圖＋clipboard-manager 外掛；待 CI 編譯 |
| native:run／stop（原生語言執行） | 🟡 `src-tauri/src/native_run.rs`（規則表由 TS 產生，`fancy-regex`，規則編譯失敗就拒絕執行）；待 CI 編譯與測試 |
| pathForFile（拖放檔案取路徑） | 🟡 WebView2 拿不到路徑：關掉 Tauri 原生拖放攔截（否則網頁內的拖放、拖入圖片都失效），拖入的 .md 改成以內容開成未命名文件；之後若要保留原路徑可走 WebView2 AdditionalObjects |


## Univer 活文件（詳細用法見 HANDOFF.md）

- ` ```univer ` 代碼塊 → 可編輯試算表（JSON 存在塊內）；工具列可匯入／匯出 xlsx、csv（Rust：calamine / rust_xlsxwriter）。
- Markdown 表格上方「表格編輯器」：Univer 對話框編輯，寫回純 Markdown 表格。
- 代碼塊指令（JS／Python）：
  - `// @data 名稱` 或 `# @data #2`：注入 `DATA`（二維陣列）與 `TABLE`（以表頭為鍵的物件陣列）；多個 @data 依序為 `DATA`、`DATA2`…
  - `// @out 名稱`：執行成功後，把輸出中最後一行 JSON 陣列（二維陣列或物件陣列）寫回該表。
  - 名稱 = univer 第一張工作表名，或表格上方最近的標題文字；`#n` = 文件中第 n 張表。
- ` ```sql ` 代碼塊可執行：文件內每張表（univer 塊與 Markdown 表格）以 `t1`、`t2`…（依出現順序）及標題／工作表名為表名，在 Rust 端記憶體 SQLite（rusqlite bundled）唯讀查詢；只允許 SELECT／WITH，5 秒逾時、5000 列上限；可用 `-- @out 名稱` 把結果寫回表。
- `univer` 塊工具列「資料來源」：連結本機 csv／json／xlsx 或 http(s) 網址（csv／json，≤5 MB，Rust `sheet_fetch`）；來源記在區塊 JSON 的 `_source`，「重新整理」重新抓取並覆蓋表內容。
- 命令面板「文件體檢」：① 數字一致性——正文數字與表格值差 ≤10% 卻不相等時標出（略過年份與個位整數序號，百分比會換算）；② 重跑所有 JS／SQL 代碼塊，對照上次記下的輸出（以「語言＋程式碼」為鍵，存 localStorage），標出結果變了的塊；Python／原生語言需手動執行（會跳確認），體檢略過。
- 正文綁定單元格：`{{表名!B3}}`、`{{sum(表名!B2:B9)}}`（sum／avg／min／max／count）。編輯器內原文不變、後面即時顯示「＝值」；匯出（HTML／PDF／長圖／Word）前換成數值（`lib/bindings.ts`，純邏輯）。表名可用 `t1`、`#1`、上方標題或工作表名。
- ` ```chart ` 圖表塊：`type: bar|line|pie`、`data: 表名!A1:C6`（首列＝系列名、首欄＝類別）、`title:`；編輯器內即時繪圖（純 SVG，`lib/chart.ts`），HTML／PDF／長圖匯出時內嵌 SVG（Word 匯出尚未支援）。Markdown 表格上方有「插入圖表」按鈕。
