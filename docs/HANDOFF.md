# Flowriter 交接文件與功能使用說明

> **維護規則（每個版本都要遵守）**：每當新增功能、改變行為、或發佈新版本，必須同步更新本文件——
> ① 在「功能使用說明」補上用法；② 在「更新紀錄」加一行；③ 把還沒在真機驗證的項目記在「已知未驗證」。
> README 是給一般使用者的手冊；本文件是給接手開發者與想快速查「這個功能怎麼用」的人。

目前版本：1.0.0（Rust／Tauri 2）　最後更新：2026-12-09

---

## 一、專案現況

- **架構**：Tauri 2 外殼（`src-tauri/`，Rust）＋ 純邏輯核心（`crates/flowriter-core/`，只用標準庫，可離線 `cargo test`）＋ React 19 前端（`src/renderer/`，Milkdown／CodeMirror）。前端透過 `src/renderer/src/lib/tauriApi.ts` 提供與舊 Electron 版相同形狀的 `window.api`，未遷移的方法回傳安全預設值。
- **分支**：`main` 就是 Rust 版（原 `rust` 分支已併入；Electron 版保留在 git 歷史，最後一個 Electron 提交是 `77b74a8`）。只往 `main` 推送；發佈（tag、Release、安裝檔）由專案擁有者自己處理。
- **提交規範**：訊息結尾附 `Co-Authored-By` 與 `Claude-Session` 兩行（見現有提交）。
- **安裝包**：Tauri NSIS 安裝檔約 32.8 MB（Electron 版約 140 MB）。注意 `npm run dist` 仍是 **Electron** 打包；Tauri 用 `npm run tauri build`。
- **本機沒有 Rust 環境時**：編譯只能靠 CI（`.github/workflows/tauri.yml`，Windows 上實際 `tauri build`，並在日誌印出安裝檔大小）。

## 二、建置與測試

| 目的 | 指令 |
| --- | --- |
| 開發（Tauri） | `npm install` → `npm run tauri dev` |
| 打包（Tauri，NSIS） | `npm run tauri build` |
| 只建前端 | `npm run build:web`（輸出 `out/renderer`） |
| 核心單元測試 | `cargo test --manifest-path crates/flowriter-core/Cargo.toml --offline` |
| 外殼單元測試 | `cargo test --manifest-path src-tauri/Cargo.toml --lib`（如 `native_run`、`sheet_io`、`sql_query`） |
| 前端單元／e2e | `npm test`、`tests/e2e`（Playwright） |

發行版編譯設定（`src-tauri/Cargo.toml` 的 `[profile.release]`）：`opt-level="s"`、LTO、`codegen-units=1`、`panic="abort"`、`strip`。

## 三、功能使用說明

### 1. 可編輯試算表（Univer）
- 在文件裡新增一個語言為 `univer` 的代碼塊，下面會出現可編輯的試算表；內容（JSON）存在代碼塊裡，儲存的 `.md` 就帶著資料。
- 工具列：**匯入 xlsx / csv**（替換這張表）、**匯出 xlsx / csv**（依儲存對話框的副檔名）、**資料來源**（見第 5 點）。
- 限制：匯入只帶值，不含樣式／合併儲存格／公式；csv 匯出只輸出第一張工作表。
- 實作：`editor/extras.ts`（univerPlugin）、`lib/univerSheet.ts`、`src-tauri/src/sheet_io.rs`（calamine 讀、rust_xlsxwriter 寫）。

### 2. Markdown 表格 → 表格編輯器
- 每張 Markdown 表格上方有「表格編輯器」按鈕：以全螢幕 Univer 編輯（支援公式、排序），按「完成」寫回成**純 Markdown 表格**（只存值）。Esc／取消不改動。
- 表頭對齊會保留；合併儲存格與樣式不會。

### 3. 活文件：代碼塊讀寫表格（JS／Python）
- 代碼裡寫 `// @data 名稱`（Python 用 `# @data 名稱`）：執行時注入 `DATA`（二維陣列）與 `TABLE`（以表頭為鍵的物件陣列）；多個 `@data` 依序為 `DATA`、`DATA2`…（`TABLE2`…）。
- 代碼裡寫 `// @out 名稱`：執行成功後，把輸出裡**最後一行**能解析成「二維陣列／物件陣列」的 JSON 寫回那張表。
- 名稱 = `univer` 第一張工作表名，或表格上方最近的標題文字；`#2` = 文件中第 2 張表。C／Rust／Go 等原生語言暫不支援。
- 實作：`editor/docTables.ts`、`editor/runUi.ts`。

### 4. SQL 查詢表格
- ` ```sql ` 代碼塊可直接執行：文件裡每張表以 `t1`、`t2`…（依出現順序）及標題／工作表名為表名（含中文時用雙引號）。表頭第一列全是不重複文字時當欄名，否則欄名為 `c1`、`c2`…
- 唯讀：只允許 `SELECT`／`WITH`；5 秒逾時；結果最多 5000 列。結尾加 `-- @out 名稱` 可把結果寫回表。
- 實作：`src-tauri/src/sql_query.rs`（rusqlite，內建 SQLite，記憶體資料庫）。

### 5. 外部資料來源
- `univer` 塊工具列「資料來源」：填本機路徑（csv／json／xlsx）或 http(s) 網址（csv／json，≤5 MB），確定後以抓到的資料取代表格；之後按「重新整理」重抓。來源記在區塊 JSON 的 `_source` 欄位。
- JSON 可為二維陣列、物件陣列（鍵名成表頭），或「外層物件裡含一個陣列」。
- 限制：只能手動重新整理；不支援帶請求標頭／驗證的網址。實作：`sheet_io.rs`（`sheet_fetch`）。

### 6. 正文綁定單元格
- 正文寫 `{{表名!B3}}`，編輯器裡其後會即時顯示「＝值」，原文不變；區間函式：`{{sum(銷售!B2:B9)}}`（sum／avg／min／max／count）。表名可用 `t1`、`#1`、上方標題或工作表名。
- 匯出（HTML／PDF／長圖／Word）前會先換成數值；找不到表時保留原樣（編輯器顯示「⚠ 找不到」）。代碼塊裡的 `{{…}}` 不處理。實作：`lib/bindings.ts`。

### 7. 圖表
- ` ```chart ` 代碼塊：`type: bar|line|pie`、`data: 表名!A1:C6`（首列＝系列名、首欄＝類別）、`title:` 可省略。編輯器內即時繪圖，純 SVG，不依賴圖表庫。
- Markdown 表格上方的「插入圖表」按鈕會在表格下方插入已填好範圍的圖表塊。
- 匯出：HTML／PDF／長圖會內嵌 SVG；**Word 尚未支援**。實作：`lib/chart.ts`。

### 7b. 題註與交叉引用（自動編號）
- 題註：單獨一段，以「表：」「圖：」「Table:」「Figure:」開頭，結尾可加 `{#tab:標籤}` 或 `{#fig:標籤}`，例如 `表：各季銷售 {#tab:sales}`。編輯器裡顯示成「表 1　各季銷售」（原文不變，標籤標記變淡）；表與圖各自按出現順序編號，增刪後自動重排。
- 引用：正文寫 `{@tab:sales}`，後面顯示「＝表 1」；找不到標籤顯示「⚠ 找不到」。
- 匯出（HTML／PDF／長圖／Word）前，題註換成「**表 1**　說明」，引用換成「表 1」；代碼區塊內不處理。實作：`lib/captions.ts`（純邏輯）、`editor/extras.ts`（captionsPlugin）。
- 限制：只認單獨成段的純文字題註；目前沒有「圖表／表格自動加題註」按鈕，需手寫一行。

### 8. 文件體檢
- 命令面板（`Ctrl/⌘+Shift+P`）搜尋「文件體檢」。
- ① 數字一致性：正文數字與表格值差 ≤10% 卻不相等時列出（略過年份與個位整數；百分比會換算）；點一條跳到位置。
- ② 重跑檢查：重跑所有 JS／SQL 代碼塊並對照上次輸出（存在 localStorage，鍵為「語言＋程式碼」）；第一次只記基準。Python／原生語言需手動執行，體檢略過。實作：`editor/audit.ts`。

### 8b. 依賴圖與依序重跑
- 命令面板搜尋「依賴圖」：把文件裡的關聯畫成圖——表格（藍）→ 代碼塊（橘，`@data` 或 SQL 讀表、`@out` 寫表）→ 圖表（綠）／正文綁定（紫）；點節點跳到位置。
- 「依序重跑全部」：按依賴順序（先寫入者先跑，成環時退回文件順序）重跑所有 JS／SQL 代碼塊，上游表格改了，下游代碼、圖表、正文數字隨之更新。Python／原生語言不參與（需手動執行）。實作：`editor/depGraph.ts`。

### 8b2. 數字溯源
- 點正文裡綁定數字後面的「＝值」藍色標籤，彈出溯源視窗：這個數字來自哪張表（可跳過去）→ 該表的資料來源（`_source`）→ 寫入它的代碼塊（`@out`）→ 該代碼讀取的上游表，逐層往上（最多 6 層）。每一行可點擊跳到位置。實作：`editor/depGraph.ts` 的 `traceTable`／`showProvenance`。
- 目前只支援 `{{…}}` 綁定的數字；手寫在正文裡的數字沒有來源可查（可用「文件體檢」找出與表格對不上的）。

### 8c. 語法說明與示範（含語言選單）
- 命令面板搜尋「語法說明與示範」（也在選單裡）：左側列出 univer、chart、sql、JS／Python 的 `@data`／`@out`、正文綁定、題註、mermaid、abc、jianpu、tab、lilypond、gongche，右側是說明與範例，可「插入到文件」或「複製」；「插入完整示範」會一次插入含 Markdown 表格與所有範例的示範文件（共用名為「銷售」的表）。
- 代碼塊的語言選單現在有 `univer`、`chart`、`lilypond`、`gongche`（原本只有 SQL 等內建語言）。在**空的**代碼塊把語言改成 univer／chart／sql／mermaid／abc／jianpu／tab／lilypond／gongche 時，會自動填入可直接運作的示範內容（語言沒變、或清空內容後不會再填）。實作：`lib/demos.ts`（資料）、`editor/syntaxHelp.ts`（對話框）、`editor/extras.ts` 的 `demoFillPlugin`。
- 新增功能時請同步在 `lib/demos.ts` 加一筆說明＋範例，這樣說明對話框與完整示範會自動包含它。

### 9. 代碼塊執行與可下載工具鏈
- JS／Python 在沙盒 Worker 內執行；C、C++、Rust、Go、Java、Ruby、PHP、Perl、Lua 由 Rust 端 `native_run` 在暫存資料夾執行（5 秒逾時、輸出上限、黑名單規則 fail-closed）。
- 「設定 → 程式碼執行」可選「使用本機已安裝的編譯器」或「下載便攜工具鏈」（GitHub Release `toolchains`，共 8 個工具，逐檔 SHA-256 校驗，裝在應用資料夾 `toolchains/<id>/`），也可手動把整合包解壓到該資料夾。打包流程見 `scripts/toolchains/build.ps1` 與 `.github/workflows/toolchains.yml`。

### 10. 源碼＋預覽可雙向編輯
- 源碼模式下開「源碼＋預覽」，兩邊都能編輯，以「最後獲得焦點的一側」為準同步（`components/LivePreview.tsx`、`SourceSplit.tsx`）。

### 11. 匯出與剪貼簿
- PDF／列印／長圖／卡片：Windows 用 WebView2 的 DevTools Protocol 渲染（`src-tauri/src/export_render.rs`）。剪貼簿與區域截圖：`src-tauri/src/lib.rs`（clip_*）。macOS／Linux 的匯出渲染尚未實作。

### 12. 視窗縮放與分頁去重
- 功能區（Ribbon）改為自動換行、高度隨內容，不再用固定高度蓋住分頁與編輯區；視窗寬度 <1100px 隱藏文件標題並縮小間距，<860px 隱藏群組標籤，<640px 只顯示圖示。寬度 <820px 會**自動收合**功能區，≥940px 再自動展開（只回復自動收的；使用者手動收合／展開優先）。
- 同一檔案只會有一個分頁：路徑比對統一用 `lib/path.ts` 的 `samePath`（斜線方向、結尾斜線、`\\?\` 前綴、Windows／macOS 不分大小寫都視為同一檔），且在 `await` 之後再檢查一次，避免連點或兩個入口同時開檔造成重複。跨視窗的比對本來就在 Rust 核心做了正規化。

## 四、已知未驗證／未完成

> 沙盒無法在真機執行，以下都「CI 能編譯」但**尚未在 Windows 實機驗證**。

- 歡迎畫面按鈕點擊（使用者回報點任何按鈕無反應，原因待查）、視窗外框、拖放、剪貼簿、各種匯出、原生語言執行、工具鏈下載、`LivePreview` 同步。
- 本文件第三節第 1～8 點的新功能（Univer 相關）全部尚未實機驗證；Univer 套件版本（`@univerjs/presets >=0.24.0`、`@univerjs/preset-sheets-core ^0.24.0`）是否與 CI 相容要看 CI 結果。
- 腳註：渲染模式切到源碼再切回後腳註變成純文字的根因未找到（待使用者提供截圖與步驟）；公式隱藏邏輯、Callout 文案需求待使用者重述。
- `CI` 工作流現在只跑前端單元測試（`npm test`）與型別檢查；舊 Electron 的 e2e（Playwright 啟動 Electron，逾時失敗）已停用。Tauri 的 e2e 尚未建立。
- `flowriter.exe` 約 37.6 MB，比預期大，待分析前端打包內容並把可拆項目改成按需載入。

## 五、路線圖（依序進行）

已完成：xlsx／csv 匯入匯出 → Markdown 表格雙向編輯 → 活文件（@data／@out）→ SQL → 外部資料來源 → 文件體檢 → 正文綁定 → 圖表 → 題註與交叉引用 → 依賴圖 → 數字溯源。
待做：數據轉音樂 → 書寫回放 → 文件打包成程式 → 活的匯出（WASM）→ 可信執行（簽章／沙盒證明）→ 不靠雲的 P2P 協作 → 自然語言查詢本機文件 → 前端體積優化 → Word 匯出支援圖表。

## 六、更新紀錄

| 日期 | 版本 | 變更 |
| --- | --- | --- |
| 2026-12-03 | 0.6.0 | 新增「執行封存」：文件與各代碼塊（含重跑輸出）取 SHA-256，ECDSA 簽名存 `.inkwell/seal.json`；「驗證封存」逐項比對（docs/seal.md）；Rust 新增 seal_read/seal_write |
| 2026-12-03 | 0.6.0 | 新增「問本機文件」：一句白話在資料夾裡找最相關段落（本機 BM25，中文雙字詞，不連網）；Rust `core::ask`＋`folder_ask`（docs/ask.md） |
| 2026-12-03 | 0.6.0 | Word 匯出：`chart` 圖表轉成圖片、`univer` 試算表轉成 Word 表格；流程圖／圖表／試算表遵守「隱藏渲染」（收起渲染＝保留代碼文字） |
| 2026-12-02 | 0.6.0 | 新增「打包成互動網頁」：單一 html，表格可改、綁定數字與圖表即時重算、JS 代碼塊可執行（docs/interactive-export.md） |
| 2026-12-02 | 0.6.0 | 新增書寫回放：自動記錄每次編輯差異，工具選單「書寫回放」可拖時間軸／播放（docs/replay.md）；Rust 新增 replay_read/replay_write |
| 2026-12-02 | 0.6.0 | 新增 ```sonify 數據旋律：表格數字 → 旋律，可播放、可複製成 abc 譜（docs/sonify.md） |
| 2026-12-02 | 0.6.0 | LilyPond 簡易寫法（`右手: C D E`，像 abc，自動轉正式 LilyPond）；語法文件 docs/lilypond.md 重寫；修選單被裁、脚註往返、Univer 版本鎖定、譜子工具 |
| 2026-12-02 | 0.6.0 | 統一區塊工具藥丸：流程圖／圖表／試算表／樂譜／圖片一律 `[複製 \| … \| 隱藏▾]`；隱藏代碼與隱藏渲染互斥（同時只能收起一個）；圖片新增複製／複製 PNG／顯示 Markdown 原文 |
| 2026-12-01 | 0.6.0 | 以 Rust／Tauri 為主線（`main`）；發行版體積最佳化（NSIS 32.8 MB）；Univer 試算表、xlsx／csv 匯入匯出、表格編輯器、@data／@out、SQL、資料來源、正文綁定、圖表、文件體檢；新增本交接文件 |
| 2026-12-02 | 0.6.0 | 修正：窄視窗功能區與分頁重疊（自動換行／自動收合）；同一檔案重複開分頁（路徑正規化＋競態檢查） |
| 2026-12-02 | 0.6.0 | 數字溯源（點綁定數字看來源鏈） |
| 2026-12-02 | 0.6.0 | 語法說明與示範對話框、語言選單加入 univer／chart／lilypond／gongche、空代碼塊選語言自動填示範 |
| 2026-12-01 | 0.6.0 | 依賴圖與依序重跑（命令面板「依賴圖」） |
| 2026-12-01 | 0.6.0 | 題註與交叉引用自動編號（`{#tab:id}`／`{@tab:id}`） |
| 2026-12-03 | 0.6.0 | 前端瘦身：`vite.web.config.mts` 的 slim 插件（僅替換以字串陣列開頭的詞典檔，保留 en-us 等真實模組）把 Univer 的 65 個多語斷字詞典換成空模組（約 4MB）、不輸出 ttf/woff 重複字型（僅留 woff2）；新增 `scripts/bundle-report.mjs` 與手動工作流 bundle-report 做體積分析 |
| 2026-12-03 | 0.6.0 | LilyPond 引擎（約 30MB）改為首次使用時從 jsDelivr 下載並以 Cache Storage 快取、SHA-256 驗證；安裝包預計降至約 18MB（見 docs/lilypond.md「引擎下載」） |
| 2026-12-03 | 0.6.0 | 活的匯出：互動網頁內 Python（Pyodide）與 SQL（sql.js）以 WebAssembly 即時執行，支援 @data／@out 寫回表；引擎首次從 jsDelivr 下載（見 docs/interactive-export.md） |
| 2026-12-03 | 0.6.0 | 區域網路協作（不經雲端）：主持＋位址配對碼加入、段落三方合併、別人正在編輯的段落暫時唯讀；見 docs/collab.md |
| 2026-12-03 | 0.6.0 | 移除全部 Electron：刪除 src/main、src/preload、electron-vite／electron-builder 設定與 Playwright(Electron) e2e；`npm run dev` = tauri dev、`npm run build` = tauri build；發布改走 release.yml（Tauri） |
| 2026-12-03 | 0.6.0 | 效能：核心加 `cargo run --release --example bench` 計時；修掉協作 merge3 在大文件（數萬段）時 O(n²) 記憶體爆掉的問題（先剝頭尾再 LCS）；新增「文件 → 效能自檢」量序列化／統計／大綱／Rust 往返／記憶體／DOM 節點 |
| 2026-12-03 | 0.6.0 | 清掉全部 TypeScript 型別錯誤（22 個）；代碼塊語言下拉在英文名後顯示中文說明（`editor/langZh.ts`，只改畫面、不改寫進檔案的語言名；新增語言要在 LANG_ZH 補一行，有測試把關） |
| 2026-12-03 | 0.6.0 | 加入 package-lock.json（CI 改用 `npm ci`，依賴版本固定；要升級依賴時本機 `npm install` 後一併提交 lock，或手動跑 lockfile 工作流）；型別檢查改為必須通過 |
| 2026-12-07 | 0.6.1 | 介面文字全語言補齊：13 種語言（zh-TW/zh-CN/en/ja/ko/es/fr/de/it/ru/ar/hi/pt）各 1440 條；`tests/unit/i18nComplete.test.ts` 檢查每種語言都有全部鍵且 `{n}` 佔位符一致；代碼塊語言下拉的註解隨介面語言翻譯 |
| 2026-12-07 | 0.6.1 | 依 Apple HIG（dickwu/apple-design-skill）做無障礙審計：三個主題的弱化文字對比度提到 ≥ 4.5:1、字型改系統字型優先、鍵盤焦點環、`prefers-contrast`／`reduced-transparency`／`reduced-motion`／`forced-colors`、最小字級 11px、最小可點 20px（`styles/theme.css` 末段） |
| 2026-12-07 | 0.6.1 | 新增 `docs/design-review.md`：依 Apple HIG 的逐頁審查（菜單列、功能區、側欄、對話框、設定、編輯器）；結論與修法順序在文中 |
| 2026-12-07 | 0.6.1 | 無障礙修復（依 docs/design-review.md）：對話框 role／焦點陷阱、菜單列與功能區與檔案樹方向鍵、側欄收起 `inert`、`--danger`／`--warn` 語意色；正式名稱統一為 Flowriter |
| 2026-12-08 | 右側面板移除重複標籤列；氛圍音／音樂庫改卡片式；新增「匯入歌單」（網易雲／QQ 音樂／酷狗／酷我，只讀歌名並比對本機音樂庫，不下載音訊，網站介面為非官方、可能失效）；渲染模式行號改為固定在編輯區左側欄並高亮目前行 | `playlist_import.rs`、`playlistMatch.ts`、`MusicPanel.tsx`、`Panels.tsx`、`extras.ts` |
| 2026-12-08 | md 檔案圖示改青藍色；設定新增「圖示」：10 色軟體圖示（視窗／工作列，執行時換）與可調色的 .md 檔案圖示（寫入 HKCU 檔案關聯；exe／桌面捷徑圖示安裝時固定，換不了） | `icons.rs`、`iconGen.ts`、`SettingsPanel.tsx`、`build/md.*` |
| 2026-12-08 | 設定新增「個人化」：強調色覆蓋、圓角（直角／標準／大）、介面密度、代碼配色（6 套）、11 種提示框顏色；「工具欄」可隱藏按鈕與調整同群組順序（`ribbonLayout.ts`）；快捷鍵可自訂（`keyMap.ts`，衝突檢查）；氛圍音可存「我的場景」（localStorage） | `settings.ts`、`SettingsPanel.tsx`、`RibbonEditor.tsx`、`Ribbon.tsx`、`keyMap.ts`、`Panels.tsx`、`editor.css`、`ui.css` |
| 2026-12-08 | 個人化進階：設定匯出／匯入（白名單，不含 AI 金鑰）、自訂字型檔與背景圖（IndexedDB）、游標形狀（自訂 CSS 原本就有，在外觀卡片）、打字機游標行位置、毛玻璃模糊、提示框名稱／圖示／單項還原、為任意指令綁快捷鍵 | `settingsIO.ts`、`customFonts.ts`、`background.ts`、`idbStore.ts`、`PersonalizePlus.tsx`、`calloutOverrides.ts` |
| 2026-12-09 | 0.9.1：分頁拖出視窗白屏修復（建立視窗的 Tauri 命令改 async——Windows 上同步命令建窗會卡死）、拖回合併範圍 120→260；啟動變快（匯出管線／源碼＋預覽／匯出對話框改懶載入）；設定卡片一行兩張；渲染行號顯示全部行（空行按比例補號）；列表標記與文字對齊（標記盒高度改用 `--lh-list`）；任務清單按鈕建立真任務；更新日誌不再顯示版本標題 | `lib.rs`、`window.rs`、`App.tsx`、`extras.ts`、`editor.css`、`glass.css`、`changelog.ts` |
| 2026-12-09 | 1.0.0 | 版本升到 1.0.0（package.json／tauri.conf.json／兩個 Cargo.toml／package-lock／core 的 Cargo.lock 一致）；新增 docs/showcase.md 功能全覽（含 univer、chart、sql、樂譜等示範，供截圖與導出長圖）；README 版本與連結更新；更新日誌 0.9.1 條目併入 1.0.0 |
| 2026-12-23 | 1.0.1 | 檔案樹可新建資料夾；新建文件自動建「同名資料夾 + resource」（`core::create_bundle`；圖片存 resource/pic、標注 resource/tag、其他資料 resource/data、語音 resource/audio；沒有 resource 的舊文件維持 .inkwell／assets）；檔案樹隱藏 resource、加資料夾／md 圖示；設定新增 bundleDocs、exportTitle（匯出無一級標題時用檔名，`withTitle`）；圖片 25／50／75／100% 寬度按鈕、圖片工具列不再蓋住圖片；分割線加深；更新提示同版本只彈一次且已是最新不彈（`lib/versionCmp.ts`） |
| 2026-12-24 | 1.0.2 | 檔案樹：Shift／Ctrl 多選、拖放移動、複製／剪下／貼上、永久刪除（先提示不可逆）、右鍵刷新＋焦點／5 秒自動刷新；核心新增 `fsops.rs`（`move_into`／`copy_into`／`remove_forever`／`rename_smart`，資料夾式文件整個資料夾一起動，一般 md 帶走 assets 圖片）；合併：`docs_merge`（src-tauri `merge.rs`，圖片改寫到 resource/pic、notes／locks／refs／voice 合併、語音檔複製）＋ `MergeDialog` 排序、完成後新文件進入重命名狀態；資料夾「分別匯出」`lib/batchExport.ts`（`export_write`、`export_pdf/export_image` 加 `dir` 參數）；`withToc` 改為把目錄放到第一個一級標題下面並拿掉原位 [TOC]；版本 1.0.2 |
| 2026-12-24 | 1.0.3 | 標注錨點加上出現序號 `occ`（便條／語音便籤，省略＝第 1 次）：`findQuoteRange`／`anchorIndex` 依序號解析，建立時由編輯器算出；`docs_merge` 以 `merge::shift_occ` 把來源條目的 occ 加上前面已併入正文中的同引文次數，相同引文合併後各歸其位。合併只讀來源，原文件與資料不動。 |
| 2026-12-24 | 1.0.4 | 圖片寬度：Milkdown 的 `ratio` 只在圖片載入時套用且以「貼合容器高度」為基準，原本只改屬性所以畫面不變；`sizePill`（extras.ts）改為同時直接設定 `img.style.height` 並寫入 `ratio`，新增選中狀態與 5–100 自訂輸入。（Windows 上需實測。） |
| 2026-12-24 | 1.0.5 | `lib/welcome.ts`：歡迎文件後半附上「試算表（univer）使用指南」（活範例：univer 塊、chart、sql、js @data、sonify、{{綁定}}、題註）；只有全新安裝第一次啟動會看到（`INITIAL_DOC`）。 |
| 2026-12-24 | 1.0.6 | 命令 `doc.univerguide`「開啟試算表（univer）使用指南」：以 `openInTab(null, UNIVER_GUIDE_DOC)` 開成新分頁，讓非全新安裝的用戶也能看到。 |
| 2026-12-24 | 1.0.7 | 選單列最後新增「指南」選單：`lib/guides.ts` 的 `GUIDES`（總覽、試算表、數據旋律、樂譜總覽＋簡譜／六線譜／工尺譜／LilyPond／MEI、協作、問答、封存、回放、互動網頁），命令 `guide.<id>` 以 `openInTab(null, tr(md))` 開成新分頁；`docs/*.md` 以 Vite `?raw` 直接引入，改文件即改指南。 |
| 2026-12-25 | 1.0.8 | 公告系統：`lib/announce/{core,keys,store}.ts`（ECDSA 簽名＋AES-GCM 加密的 `.github/.cache/fw-n.dat`，每 4 小時拉取，多來源，防回滾）；狀態列鈴鐺＋角標＋列表（打開即已讀）、紅橙藍綠四級、`popup` 強制彈窗（只能點叉，首次安裝與開屏／更新說明時不彈）；功能開關 `features` 以命令 id（支援 `*`）從 `commands` memo 過濾，受保護命令不可關；後台 `tools/announce-admin.html`（由 `scripts/build-admin.mjs` 產生，獨立使用或在軟體內以 iframe 載入，連點關於頁版本號 7 次→輸入 `admin`）；Action `announce.yml` 簽名草稿。私鑰不在倉庫。詳見 `docs/announcements.md`。（Windows 上需實測。） |


## 區塊工具藥丸（流程圖／圖表／試算表／樂譜／圖片）

- 每個渲染區塊的右上角都是同一款圓角藥丸，按鈕以豎線分隔：`[複製 | 複製 PNG | 隱藏 ▾]`。
- 「複製」複製區塊的 Markdown 文字；「複製 PNG」把渲染結果放進剪貼簿。
- 「隱藏 ▾」展開選單：隱藏代碼、隱藏渲染。兩者互斥：已收起其中一個時，另一個選項灰掉；再按藥丸上的「顯示」即還原。
- 預設：試算表與圖片收起代碼（只看結果）；流程圖、圖表、樂譜代碼與渲染都顯示。
- 隱藏狀態是介面狀態，不寫入 md；匯出 HTML 時以目前看到的為準（收起渲染＝匯出保留代碼）。
- 圖片：滑過圖片出現藥丸；「顯示代碼」會在圖片下方多一行 `![說明](路徑)`；「隱藏渲染」只留這行原文。


## LilyPond 簡易寫法

見 [lilypond.md](lilypond.md)。程式碼不含 `\` 或 `{` 時走簡易寫法：一行一個聲部（右手／左手／詞），音名像 abc。含反斜線或大括號就是正式 LilyPond。


## 數據旋律 sonify

見 [sonify.md](sonify.md)。`data: 表名!B2:B13` 取一欄數字，依大小映射到音階，點「播放」聽；「複製 abc 譜」可轉成五線譜。


## 書寫回放

見 [replay.md](replay.md)。有路徑的文件每次穩定後記一筆差異到 `.inkwell/replay.json`；「書寫回放」視窗可播放、拖時間軸、複製或還原某一版。


## 打包成互動網頁

見 [interactive-export.md](interactive-export.md)。匯出 → 互動網頁：單檔 HTML，內嵌 `fwRuntime`（`export/appRuntime.ts`，自包含、用 toString 序列化）。表格標 `data-fw-names`，綁定留成 `<span data-fw-bind>`，圖表留成 `<figure data-fw-chart>`。


## 問本機文件

見 [ask.md](ask.md)。工具選單「問本機文件」：問句去掉疑問詞 → 關鍵詞 → 對資料夾所有段落 BM25 排名，點結果跳到該段。


## 執行封存／驗證

見 [seal.md](seal.md)。`lib/seal.ts`（WebCrypto：SHA-256＋ECDSA P-256，金鑰在 localStorage）、`audit.ts: sealCollect`（重跑 JS/SQL 取輸出）、`components/SealDialog.ts`。

## 發布流程（Tauri）

推 `v*` 標籤 → `.github/workflows/release.yml` 用 Tauri（Rust）在 Windows 上打包 NSIS 安裝檔（`Flowriter_<版本>_x64-setup.exe`），上傳到該標籤的 Release，並附上 `latest.yml`（舊版 Electron 使用者靠它自動更新到 Rust 版）。舊的 Electron 打包工作流（build.yml）已刪除。新版 Rust 程式自己的更新檢查讀 GitHub Release 的 `-setup.exe`。標籤版本請和 `src-tauri/tauri.conf.json` 的 version 一致。
| 2026-12-25 | 1.0.9 | 本機異常記錄（`lib/diag.ts`，localStorage `fw.errlog` 最多 40 筆，`showFatal` 會寫入）＋關於頁「複製診斷資訊／清除異常紀錄」；公告與功能開關新增灰度 `rollout`（1–99%，以本機隨機裝置碼 `fw.did` 的 FNV-1a 分桶，比例只增不減地擴大，100 或缺省＝全部人）；後台新增「歷史與回滾」分頁（讀 GitHub commits 歷史、摘要、載入舊版本後以新 seq 重新發布）。修正歷史分頁 render 遞迴。 |
| 2026-12-25 | 1.0.10 | 全域替換（`components/ReplaceAll.tsx`＋`lib/replaceAll.ts` 純函式；側欄搜尋分頁頂部「搜尋／替換」切換，範圍＝整個資料夾或僅目前文件，支援區分大小寫與正規式 `$1`；逐檔預覽勾選，有未儲存更改的已開啟文件一律跳過，寫入前呼叫 `historySave` 留版本；指令 `nav.folderReplace` Ctrl+Shift+H）；模板庫（`lib/templates.ts`＋`components/TemplateDialog.tsx`；內建 5 份：週報、會議記錄、讀書筆記、日記、論文／報告框架，文字逐句過 `tr()`；使用者模板存 localStorage `fw.templates`；指令 `file.fromTemplate`、`file.saveAsTemplate` 都在「檔案」選單）。`[[文檔名]]` 雙向連結、反向連結與關係圖早已存在，這批未動。 |
| 2026-12-25 | 1.0.11 | 樂譜匯出：`lib/music/midiFile.ts`（事件→標準 MIDI Format 0）、`lib/music/scorePdf.ts`（SVG 排成 A4 頁，走既有 `exportPdf`），譜工具列加「下載 PDF／MIDI」（PNG 原本就有）。表格：`editor/tableFx.ts`，改儲存格時該格與依賴圖下游節點閃動（`.fw-flash`，用 `listTables` 編號對齊 `buildGraph`）；條件格式規則存 localStorage `fw.tablecf`（以表頭文字認表，`lib/tableCf.ts`），表格工具列「條件格式」開對話框，純 decoration 不改文件。主題市場：公告 payload 新增可選 `themes`（`ThemeEntry`，CSS≤30000 字、橫幅 data URL≤60000，最多 40 個，`normalizePayload` 驗證），`components/ThemeStore.tsx` + `lib/themeStore.ts`（安裝＝`importThemeCss` 進自訂 CSS，可附調色盤；已安裝記在 `fw.themes.inst`）；入口「檢視 → 主題市場」與偏好設定的主題區；後台新增「主題市場」分頁（橫幅自動縮成 640×280 JPEG、星等／精選由作者標、可一鍵建立上架公告），後台讀檔改成 >1MB 時走 raw。沒有伺服器無法收集用戶評分，「精選好評」只是作者標記。Univer 試算表本身未做聯動／條件格式。 |
| 2026-12-26 | 1.0.12 | Univer 加入官方選配預設：條件格式、資料驗證、篩選／排序（`lib/univerSheet.ts` 的 `loadExtraPresets`，每項獨立動態載入，失敗只略過該項；語言包用簡中，因為每個預設都確定有）。package.json 加三個 0.24.0 套件，package-lock.json 需由 workflow「Generate lockfile」重新產生（沙盒無網路）。 |
| 2026-12-26 | 1.0.13 | Univer 儲存格內容變動後，依賴圖下游節點閃動（`tableFx.flashAfterUniverEdit`，extras 的 univerWidget 在存檔回呼裡比對儲存格內容，沒變就不閃）。Univer 的 xlsx／csv 匯入匯出早就有（工具列「匯入／匯出」，走 Rust `sheet_import`／`sheet_export`），只帶值不帶公式與樣式。 |
| 2026-12-26 | 1.0.13（僅後台） | 後台「功能開關」改為按分類選項卡（分類來自命令 `group`，`scripts/build-admin.mjs` 的 `catalog()` 現在輸出 group，沒有 group 的歸「格式」）：每個命令一個開關，停用即產生 `cmd:<id>` 開關，可選 10/25/50/100% 灰度，支援整類停用/恢復，受保護命令鎖定；原手動編輯器移到「進階：自訂開關」。公告列表每則加 ✕ 刪除與「清除所有已過期」，發布後用戶端即移除。新增命令後需重跑 `node scripts/build-admin.mjs`（測試會檢查）。 |
| 2026-12-26 | 1.0.13（後台＋store） | 取消受保護命令：後台所有命令（含設定、存檔、開啟、檢查更新）都可停用，機制與其他命令一致；`store.ts` 的 PROTECTED 改為空集合。 |
| 2026-12-26 | 1.0.14 | 更新改為背景靜默下載：App.tsx 偵測到 `available` 後自動 `updateDownload`（每個版本只觸發一次），`downloaded` 時彈出 `components/UpdatePrompt.ts`「儲存並重新啟動／稍後再說」；選重啟會先 `saveAllForUpdate()`（存目前與其他已命名分頁，未命名的提示先另存並中止）再 `updateInstall`。選稍後則右下角 `UpdateBanner`（現只在 downloaded 顯示）保留「重啟並安裝」，同樣先存檔。沿用整包覆蓋安裝，資料在使用者資料夾不受影響。 |
| 2026-12-26 | 1.0.15 | 新圖標（設計稿「文件 M」）：`build/icon.*`、`md.*`、安裝程式圖片、`assets/logo.png` 全換；`iconGen.ts` 的 `drawAppIcon` 改畫向量化的白色字形（`APP_GLYPH`）＋可換色底；`windowChrome.ts` 雙擊最大化改用自己計時（不用 `e.detail`）、浮層開啟時不處理拖曳、視窗按鈕不留焦點；主題卡片 `.theme-card .swatch` 還原成長方塊；側邊欄右鍵「關閉資料夾」；代碼執行頁排版（`.tc-*`）；Rust `device_id`（SMBIOS UUID＋主板／BIOS 序號 SHA-256，重灌不變）顯示於「更新與關於」可複製；關閉視窗未儲存改為單一「是／否／取消」（`YesNoCancelCustom`，`tauri-plugin-dialog` 提高到 2.4）；移除「匯出 → 互動網頁」（`appRuntime.ts`、guide、批次匯出）；後台停用的功能在函式層攔截（`featureOff`：新建/開啟/開資料夾/匯出/新視窗與分頁「＋」、側邊欄新建），並保留 Ctrl+Alt+Shift+D 直接開開發者模式（仍需金庫密碼）。 |
| 2026-12-26 | 1.0.16 | 關閉分頁的未儲存提示改為單一「是／否／取消」：新增 Rust `dialog_ask3`（YesNoCancelCustom）、前端 `askSave`；是＝存完再關（另存被取消則不關；背景未命名分頁會切過去讓使用者另存）。 |
| 2026-12-26 | 1.0.17 | 移除軟體內開發者模式（`AdminConsole.tsx`、連點版本號、`fw-admin` 事件、Ctrl+Alt+Shift+D 直達）；後台只剩獨立應用 `admin/`。後台 HTML 不再打包進軟體。 |
| 2026-12-26 | 1.0.18 | 命令面板搜尋用介面語言（`Palette.tsx` 的 `alt`）；區域協作預設埠 7878、`normalize_addr`、更清楚的連線錯誤；功能區加「區域協作」「主題市場」；選單列右側 `TopSearch`（開命令面板／檔案面板並帶起始字），移除中間標題；效能：`body.fw-idle` 暫停動畫、gbeam 僅懸停、移除 sidebar backdrop-filter、降輪詢；常用分頁圖示下方標籤（設定 `ribbonLabels`）；指南改為 `GuideBook.tsx` 電子書（依 `##` 分頁、翻頁動畫、目錄）；NSIS 安裝後 `SHChangeNotify` 刷新圖示快取 |
