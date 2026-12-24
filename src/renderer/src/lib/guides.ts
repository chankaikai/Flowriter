// 指南手冊：選單列最後一個「指南」選單，把本軟體獨有的功能（試算表、各種樂譜、資料聯動、協作與保護…）
// 逐章寫成說明文件，點選後在新分頁打開；範例都是可以直接修改的活範例。
import { DEMOS } from './demos'
import { UNIVER_GUIDE_DOC } from './welcome'
import jianpuMd from '../../../../docs/jianpu-syntax.md?raw'
import tabMd from '../../../../docs/tab-syntax.md?raw'
import gongcheMd from '../../../../docs/gongche-syntax.md?raw'
import lilypondMd from '../../../../docs/lilypond.md?raw'
import meiMd from '../../../../docs/mei-musicxml.md?raw'
import sonifyMd from '../../../../docs/sonify.md?raw'
import collabMd from '../../../../docs/collab.md?raw'
import askMd from '../../../../docs/ask.md?raw'
import sealMd from '../../../../docs/seal.md?raw'
import replayMd from '../../../../docs/replay.md?raw'
import appMd from '../../../../docs/interactive-export.md?raw'

export interface Guide {
  id: string
  /** 選單與命令面板顯示的標題（繁體原文，會經過翻譯） */
  title: string
  /** 所屬子選單；空字串＝放在選單最上層 */
  group: string
  md: () => string
}

const F = '```'
const demo = (id: string): string => DEMOS.find((d) => d.id === id)?.sample() ?? ''
const intro = (id: string): string => (DEMOS.find((d) => d.id === id)?.intro ?? []).map((x) => `- ${x}`).join('\n')
const block = (id: string, lang: string): string => `### ${DEMOS.find((d) => d.id === id)?.title ?? lang}\n\n${intro(id)}\n\n${F}${lang}\n${demo(id)}\n${F}\n`

const OVERVIEW = `# Flowriter 指南手冊

這份手冊介紹 Flowriter **獨有**的功能。所有功能都寫在普通的 Markdown 檔案裡：一個語言標記的代碼塊，或一小段特殊符號，就會在編輯器裡變成表格、圖表、樂譜、可執行的程式…… 檔案本身永遠是標準 Markdown，換成別的編輯器打開也不會壞。

從選單列最右邊的「指南」可以隨時打開下面任何一章（每章都會在新分頁打開，裡面的範例可以直接修改）。

## 章節

| 章節 | 內容 |
| --- | --- |
| 試算表（univer） | 文件裡的 Excel 風格表格：公式、多工作表、匯入匯出、資料來源，以及圖表、SQL、正文數字綁定 |
| 樂譜總覽 | 五線譜（abc）、簡譜、吉他六線譜、LilyPond、工尺譜一起看，每種都有可聽可改的範例 |
| 簡譜／六線譜／工尺譜語法 | 三種樂譜的完整語法 |
| LilyPond 排版 | 簡易寫法與完整語法，輸出專業五線譜 |
| MEI 與 MusicXML | 匯入其他打譜軟體的譜 |
| 數據旋律 | 把表格裡的數字變成可以聽的旋律 |
| 區域網路協作 | 不經雲端，同一個區域網路內多人一起編輯 |
| 問本機文件 | 對自己的文件資料夾提問，答案附出處 |
| 封存與驗證 | 把文件封存成可信執行的檔案，並驗證沒被改過 |
| 書寫回放 | 把寫作過程像影片一樣回放 |
| 互動網頁匯出 | 文件變成可以操作的網頁程式 |

## 先認識三個通用概念

1. **代碼塊決定功能**：在三個反引號後面寫語言名，例如 \`univer\`、\`chart\`、\`sql\`、\`abc\`、\`jianpu\`、\`mermaid\`，編輯器就把它渲染成對應的東西。選好語言時會自動填入一份範例。
2. **表格互相引用**：文件裡的表格（Markdown 表格與 univer 試算表）可以用「表名」或 \`#1\`、\`#2\` 被圖表、SQL、程式、正文數字引用。表格一改，引用的地方全部跟著變。
3. **渲染／代碼切換**：每個渲染出來的區塊上方都有小工具列，可以複製原始碼、切換成只看代碼或只看成品。

## 常用入口

- **Ctrl/⌘ + Shift + P**：命令面板，輸入功能名稱就能找到。
- 命令面板搜尋「語法說明」：列出所有區塊的簡短說明，可一鍵插入範例，或「插入完整示範」得到一整份互相連動的示範文件。
- **/**：在空白行叫出區塊選單。

## 流程圖（mermaid）

${F}mermaid
graph LR
  想法 --> 草稿 --> 成稿
  草稿 --> 試算表
  試算表 --> 圖表
${F}

mermaid 支援流程圖、時序圖、甘特圖、類別圖等全部語法；圖上的節點可以點擊跳回代碼。
`

const MUSIC = `# 樂譜總覽

Flowriter 把樂譜當成普通文字來寫：一個語言標記的代碼塊就是一份譜，編輯器裡直接渲染成譜面，還能點「播放」聽出來。譜只存在代碼塊裡，所以可以放進任何 Markdown 檔案。

| 想寫的譜 | 代碼塊語言 | 適合 |
| --- | --- | --- |
| 五線譜（簡單） | abc | 民謠、練習曲、快速記一段旋律 |
| 簡譜 | jianpu | 華語流行歌、教材，支援和弦標記與連音 |
| 吉他六線譜 | tab | 吉他、貝斯指法 |
| 專業五線譜 | lilypond | 鋼琴譜、多聲部，可用像 abc 的簡易寫法 |
| 工尺譜 | gongche | 傳統戲曲與古琴曲目 |
| 其他軟體的譜 | mei／xml | 匯入 MEI 或 MusicXML |

建立方法都一樣：輸入三個反引號加語言名（或先建代碼塊再選語言），會自動填入範例，改掉內容就是你的譜。游標進入譜面時，上方會出現工具列，可以一鍵插入記號、播放、複製。

${block('abc', 'abc')}
${block('jianpu', 'jianpu')}
${block('tab', 'tab')}
${block('lilypond', 'lilypond')}
${block('gongche', 'gongche')}

## 想深入某一種

在選單「指南 ▸ 樂譜」裡有簡譜、六線譜、工尺譜、LilyPond、MEI／MusicXML 各自的完整語法章節。

## 和表格結合

- 「數據旋律」可以把試算表裡的一欄數字變成旋律，見「指南 ▸ 資料與數據 ▸ 數據旋律」。
- 數據旋律可複製成 abc 譜，貼進 abc 代碼塊就能看五線譜。
`

export const GUIDES: Guide[] = [
  { id: 'index', title: '指南手冊總覽', group: '', md: () => OVERVIEW },
  { id: 'univer', title: '試算表（univer）使用指南', group: '資料與數據', md: () => UNIVER_GUIDE_DOC },
  { id: 'sonify', title: '數據旋律', group: '資料與數據', md: () => sonifyMd },
  { id: 'music', title: '樂譜總覽（五線譜、簡譜、六線譜、工尺譜）', group: '樂譜', md: () => MUSIC },
  { id: 'jianpu', title: '簡譜語法', group: '樂譜', md: () => jianpuMd },
  { id: 'tab', title: '六線譜語法', group: '樂譜', md: () => tabMd },
  { id: 'gongche', title: '工尺譜語法', group: '樂譜', md: () => gongcheMd },
  { id: 'lilypond', title: 'LilyPond 排版', group: '樂譜', md: () => lilypondMd },
  { id: 'mei', title: 'MEI 與 MusicXML', group: '樂譜', md: () => meiMd },
  { id: 'collab', title: '區域網路協作', group: '協作與保護', md: () => collabMd },
  { id: 'ask', title: '問本機文件', group: '協作與保護', md: () => askMd },
  { id: 'seal', title: '封存與驗證', group: '協作與保護', md: () => sealMd },
  { id: 'replay', title: '書寫回放', group: '協作與保護', md: () => replayMd },
  { id: 'app', title: '互動網頁匯出', group: '協作與保護', md: () => appMd }
]

export const guideCmdId = (id: string): string => `guide.${id}`
