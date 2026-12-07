# 設計審查（Apple HIG，依 apple-design 技能）

2026-12-07。**方法與限制**：沒有畫面截圖，只讀了程式碼與樣式（菜單列、功能區、側欄、對話框、設定、命令面板、編輯器、主題），
對比度用實際色值計算。標「待實機」的項目需要在 Windows 上看過才能定論。引用格式 `檔名 › 標題`，沒有對應條文的標為「判斷」。

總評：**Needs work**。視覺與主題做得細，缺口集中在鍵盤操作與對話框語意。

## Critical（無障礙）
- **對話框沒有語意與焦點管理**。`TextPrompt`、`VersionAdmin`、`App` 的日誌視窗用 `.prompt-scrim`，沒有 `role="dialog"`／`aria-modal`，也沒有焦點陷阱；
  全專案只有 `Splash` 有 `role="dialog"`。`accessibility.md`／`modality.md`：模態視圖要有明確出口且讀屏可辨。
  修法：統一一個 `Modal` 包裝（role、aria-modal、aria-labelledby、開啟時聚焦第一個控件、Tab 循環、Esc 關閉、關閉後還焦點）。
- **菜單列、功能區、側欄樹沒有方向鍵導航**（這三個檔案的 `ArrowUp/ArrowDown` 為 0）。`designing-for-macos.md`、`keyboards.md`：桌面端須能純鍵盤使用。
  修法：菜單列 ←→ 切頂層、↑↓ 選項、Enter 執行；功能區 roving tabindex；側欄加 `role="tree"` 與 ↑↓←→。
- **側欄收起時只設 `aria-hidden`**（`Sidebar.tsx:442`），若內部控件仍可 Tab 聚焦，鍵盤焦點會落在讀屏看不到的元素上。待實機確認；修法是收起時加 `inert`。

## Improvements
- **High — 自繪標題列**：`decorations:false`，元件中沒找到視窗控制鈕的實作。`windows.md`：用系統視窗控件。待實機確認最小化／最大化／關閉、拖曳、Win11 貼靠版面是否正常。
- **High — 模板外觀風險**：預設淺色主題是「米色底＋赤陶強調色」，SKILL 列為常見預設配色，需要有產品上的理由；深色是暖炭色，同理。是否保留由產品決定，這屬判斷。
- **Medium — 卡片傾斜與邊緣流光**：`GlassCard` 每張卡片都有 3D 傾斜與流光。`design-principles.md`：別把 Delight 當裝飾；`motion.md`：頻繁互動少用動效。
  已遵守「減少動態效果」，但建議只留一處招牌動效。
- **Medium — 次要文字偏小**：全站約 150 處 11–12.5px。桌面預設 13pt、最小 10pt（`typography.md`），沒有低於下限，但主要標籤建議回到 13px。
- **Medium — 寫死的顏色**：`SettingsPanel`（4）、`ToolchainPanel`（1）、`editor.css` 的 `#b45309` 等沒有走主題變數，在護眼與高對比下可能失效。
- **Low — 名稱**：介面與 About 寫「Flowiter」，倉庫與文件是「Flowriter」，請確認哪個是正式名稱。
- **Low — 菜單文案**：`關於 Flowiter／說明與回饋…` 把兩個動作合在一項，`writing.md`：一個項目一件事。

## What works
- 主題預設「跟隨系統」；三個主題的弱化文字對比度已提到 ≥ 4.5:1（`color.md`、`accessibility.md`）。
- 玻璃與模糊只用在浮動層（提示條、彈出面板、工具列），沒有蓋在正文上（`liquid-glass.md`）。
- 菜單列有 `menubar`／`menuitem`／`aria-expanded`，功能區有 `tablist`／`tab`／`aria-selected`，圖示按鈕都有 `title`／`aria-label`。
- 所有命令可由菜單與命令面板觸達；`Ctrl+,` 開設定；側欄有右鍵菜單與拖放。
- 正文行寬 760px、行高 1.85、17px，閱讀舒適；已支援減少動態效果、降低透明度、增加對比度、強制色彩。

## 建議順序
1. 統一 `Modal` 與焦點陷阱。 2. 菜單列／功能區／側欄方向鍵。 3. 收起側欄加 `inert`。 4. 收斂寫死的顏色。 5. 實機看標題列。

## 修復進度（2026-12-07）
- 正式名稱統一為 Flowriter（舊的收件匣資料夾「Flowiter」仍沿用，避免資料看起來消失）。
- 已完成：對話框語意與焦點（`lib/dialogA11y.ts`）、菜單列方向鍵、功能區分頁與工具列方向鍵、側欄檔案樹 `tree` 語意與方向鍵、收起側欄加 `inert`、語意狀態色 `--danger`／`--warn`。
- 待實機：自繪標題列（最小化／最大化／關閉、拖曳、Win11 貼靠）。
- 未動：模板配色與卡片傾斜動效（屬產品判斷，等你決定）。
