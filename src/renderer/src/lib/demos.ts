// 語法說明與示範資料：給「語法說明與示範」對話框、語言選單的自動範例、以及「插入完整示範」共用。
import { gridToUniver, type Grid } from './sheetGrid'

export interface Demo {
  id: string
  title: string
  /** 代碼塊語言；null 表示是一般正文語法（綁定、題註） */
  lang: string | null
  intro: string[]
  /** 範例內容（代碼塊內文或正文一段） */
  sample: () => string
}

export const DEMO_GRID: Grid = {
  sheets: [
    {
      name: '銷售',
      rows: [
        ['季度', '銷售額', '成本'],
        ['Q1', 120, 80],
        ['Q2', 150, 95],
        ['Q3', 180, 110],
        ['Q4', 210, 130]
      ]
    }
  ]
}

export const DEMOS: Demo[] = [
  {
    id: 'univer',
    title: '試算表 univer',
    lang: 'univer',
    intro: [
      '寫一個語言為 univer 的代碼塊，下面會出現可編輯的試算表，資料（JSON）存在代碼塊裡。',
      '工具列：匯入／匯出 xlsx、csv，「資料來源」可連結本機檔案或網址並重新整理。',
      '工作表名稱就是表名：其他功能（@data、SQL、{{綁定}}、chart）都用它或 t1、t2… 來引用這張表。',
      '代碼塊內容是 JSON，不建議手寫；用上面的範例改即可。'
    ],
    sample: () => JSON.stringify(gridToUniver(DEMO_GRID))
  },
  {
    id: 'chart',
    title: '圖表 chart',
    lang: 'chart',
    intro: [
      'type：bar（柱狀）、line（折線）、pie（圓餅）。',
      'data：表名!起點:終點，第一列是系列名、第一欄是類別，例如 銷售!A1:C5。',
      'title：標題，可省略。表名可用工作表名、上方標題、t1、#1。',
      '範例需要文件裡有名為「銷售」的表（先插入上面的 univer 範例）。'
    ],
    sample: () => 'type: bar\ndata: 銷售!A1:C5\ntitle: 各季銷售與成本'
  },
  {
    id: 'sql',
    title: 'SQL 查詢表格',
    lang: 'sql',
    intro: [
      '直接查詢文件裡的表：表名用 t1、t2…（出現順序）或工作表名／標題（中文用雙引號）。',
      '表頭第一列全是不重複文字時當欄名；否則欄名是 c1、c2…',
      '只能 SELECT／WITH（唯讀）；5 秒逾時；最多 5000 列。',
      '結尾加一行 -- @out 表名 可把結果寫回那張表。'
    ],
    sample: () => 'SELECT 季度, 銷售額 - 成本 AS 利潤\nFROM "銷售"\nORDER BY 利潤 DESC'
  },
  {
    id: 'js',
    title: 'JS 讀寫表格 @data／@out',
    lang: 'javascript',
    intro: [
      '// @data 表名：執行時多出 DATA（二維陣列）與 TABLE（以表頭為鍵的物件陣列）；多個 @data 依序為 DATA、DATA2…',
      '// @out 表名：執行成功後，把輸出最後一行 JSON（二維陣列或物件陣列）寫回那張表。',
      'Python 同理，註解符號換成 #。原生語言（C、Rust…）暫不支援。'
    ],
    sample: () => '// @data 銷售\nconst total = TABLE.reduce((s, r) => s + r["銷售額"], 0)\nconsole.log("全年銷售額：" + total)'
  },
  {
    id: 'python',
    title: 'Python 讀表格',
    lang: 'python',
    intro: ['# @data 表名 之後可直接用 DATA（二維陣列）與 TABLE（字典列表）。', '輸出最後一行印出 JSON 並加 # @out 表名 可寫回表格。'],
    sample: () => '# @data 銷售\nfor r in TABLE:\n    print(r["季度"], r["銷售額"] - r["成本"])'
  },
  {
    id: 'bind',
    title: '正文綁定單元格',
    lang: null,
    intro: [
      '在正文寫 {{表名!B3}}，編輯器裡其後會顯示「＝值」，匯出時換成數值。',
      '區間函式：{{sum(銷售!B2:B5)}}，可用 sum／avg／min／max／count。',
      '找不到表時顯示「⚠ 找不到」。點「＝值」標籤可查看這個數字的來源（表、資料來源、寫入它的代碼塊）。'
    ],
    sample: () => '全年銷售額合計 {{sum(銷售!B2:B5)}}，Q1 為 {{銷售!B2}}。'
  },
  {
    id: 'caption',
    title: '題註與交叉引用',
    lang: null,
    intro: [
      '題註：單獨一段，以「表：」「圖：」「Table:」「Figure:」開頭，結尾可加 {#tab:標籤} 或 {#fig:標籤}。',
      '引用：正文寫 {@tab:標籤}，顯示成「表 1」；表與圖各自依出現順序編號，增刪後自動重排。'
    ],
    sample: () => '表：各季銷售 {#tab:sales}\n\n如 {@tab:sales} 所示，銷售逐季上升。'
  },
  {
    id: 'mermaid',
    title: '流程圖 mermaid',
    lang: 'mermaid',
    intro: ['graph LR／TD 畫流程圖，也支援時序圖、甘特圖、類別圖等 Mermaid 全部語法。', '節點寫法：A[文字] --> B(圓角) --> C{判斷}。'],
    sample: () => 'graph LR\n  A[資料表] --> B[代碼塊]\n  B --> C[圖表]\n  B --> D[正文數字]'
  },
  {
    id: 'sonify',
    title: '數據旋律 sonify',
    lang: 'sonify',
    intro: [
      '把表格裡的一欄數字變成旋律：數字越大音越高，點「播放」就能聽，也能複製成 abc 譜看五線譜。',
      'data：表名!範圍，如 銷售!B2:B5；scale：pentatonic（預設）、major、minor、blues、chromatic；range：最低-最高音，如 C4-C6；key：主音；tempo：每分鐘幾拍。',
      '空白或不是數字的格子會變成休止。範例需要文件裡有名為「銷售」的表。'
    ],
    sample: () => 'data: 銷售!B2:B5\nscale: pentatonic\nrange: C4-C6\ntempo: 100\ntitle: 全年銷售旋律'
  },
  {
    id: 'abc',
    title: '五線譜 abc',
    lang: 'abc',
    intro: ['X: 編號　T: 標題　M: 拍號　L: 預設音長　K: 調。', '音名 C D E F G A B，小寫 c d… 高八度；數字表示時值倍數；| 是小節線。', '詳見 docs/tab-syntax.md（abc 六線譜）。'],
    sample: () => 'X:1\nT:小星星\nM:4/4\nL:1/4\nK:C\nC C G G | A A G2 | F F E E | D D C2 |'
  },
  {
    id: 'jianpu',
    title: '簡譜 jianpu',
    lang: 'jianpu',
    intro: ['第一行必填：1=調 拍號，例如 1=C 4/4。', '數字 1–7 是音階，0 休止，- 延長，| 小節線，(1 2 3) 連音。', '完整語法見 docs/jianpu-syntax.md。'],
    sample: () => '1=C 4/4\nfunc: T | S | D7 | T\n1 3 5 | 6 1 4 | 5 7 2 | 1 - - |\n(1 2 3) 5 | 6. 5 3 - |'
  },
  {
    id: 'tab',
    title: '吉他六線譜 tab',
    lang: 'tab',
    intro: ['音符寫法是 格.弦，如 5.3 是第 3 弦第 5 格；:4 之後是四分音符，:8 八分。', '(0.3 2.2) 是和弦，r.4 休止，| 小節線。完整語法見 docs/tab-syntax.md。'],
    sample: () => '\\title "Demo"\n.\n:4 0.3 2.2 3.1 (0.3 2.2) | r.4 5.3 7.3 -.3 |'
  },
  {
    id: 'lilypond',
    title: 'LilyPond',
    lang: 'lilypond',
    intro: [
      '簡易寫法（像 abc）：一行一個聲部，「右手:」「左手:」「標題:」「調:」「拍:」「速度:」「詞:」。',
      '音名 C D E F G A B，小寫高八度，\' 再升、, 降八度；2 是兩倍長、/2 是一半；z 休止；[CEG] 和弦；- 連音線。',
      '需下載排版引擎（約 38 MB，首次使用時）。想用完整 LilyPond 語法，含反斜線或大括號就會原樣排版。詳見 docs/lilypond.md。'
    ],
    sample: () => '標題: 小星星\n調: C\n拍: 4/4\n速度: 100\n右手: C C G G | A A G2 | F F E E | D D C2 |\n左手: C,2 E,2 | F,2 C,2 | A,,2 C,2 | G,,2 C,2 |'
  },
  {
    id: 'gongche',
    title: '工尺譜 gongche',
    lang: 'gongche',
    intro: ['頭兩行可選：調:（如 小工調）、板:（如 一板一眼）。', '音寫 上 尺 工 六 五 乙，| 小節線。詳見 docs/gongche-syntax.md。'],
    sample: () => '調: 小工調\n板: 一板一眼\n尺. 工 六 | 五 六 工.尺 | 上 尺 工 |'
  }
]

export const demoFor = (lang: string): Demo | undefined => {
  const l = lang.trim().toLowerCase()
  return DEMOS.find((d) => d.lang === l)
}

/** 「完整示範」依序插入：標題、說明段落、示範內容 */
export type DemoBlock = { t: 'h'; text: string } | { t: 'p'; text: string } | { t: 'code'; lang: string; text: string } | { t: 'table'; grid: Grid }

export function fullDemoBlocks(): DemoBlock[] {
  const out: DemoBlock[] = [
    { t: 'h', text: 'Flowriter 功能示範' },
    { t: 'p', text: '下面每一節都是可直接修改的範例；它們共用同一張「銷售」表。' },
    { t: 'h', text: '資料表（Markdown 表格）' },
    { t: 'table', grid: DEMO_GRID }
  ]
  for (const d of DEMOS) {
    out.push({ t: 'h', text: d.title })
    out.push({ t: 'p', text: d.intro[0] })
    const s = d.sample()
    if (d.lang) out.push({ t: 'code', lang: d.lang, text: s })
    else s.split('\n\n').forEach((x) => out.push({ t: 'p', text: x }))
  }
  return out
}
