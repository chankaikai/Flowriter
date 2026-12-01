// 題註與交叉引用自動編號（純邏輯）。
//   題註：單獨一段，以「表：」「圖：」「Table:」「Figure:」開頭，可在結尾加 {#tab:標籤} 或 {#fig:標籤}
//         例：表：各季銷售 {#tab:sales}
//   引用：正文寫 {@tab:sales} → 顯示成「表 1」。編號依出現順序，表與圖各自獨立計數。
export type CapKind = 'tab' | 'fig'

export interface Caption {
  kind: CapKind
  word: string
  id: string | null
  body: string
  /** 開頭「表：」這幾個字的長度（編輯器裡用來隱藏） */
  prefixLen: number
  /** 結尾 {#…} 標記在文字裡的起點（沒有則為 -1） */
  tagFrom: number
  /** 該標記（含前面空白）的長度 */
  tagLen: number
}

const CAP_RE = /^(表|圖|图|Table|Figure|Fig\.?)(\s*[:：]\s*)(.*?)(\s*\{#(?:tab|fig):([\w-]+)\})?\s*$/i
export const XREF_RE = /\{@(tab|fig):([\w-]+)\}/g

export function parseCaption(text: string): Caption | null {
  const m = CAP_RE.exec(text.trim() === text ? text : text.trim())
  if (!m || !m[3].trim()) return null
  const lead = m[1].toLowerCase()
  const kind: CapKind = lead === '表' || lead === 'table' ? 'tab' : 'fig'
  const word = lead === '表' ? '表' : lead === 'table' ? 'Table' : lead === 'figure' || lead.startsWith('fig') ? 'Figure' : '圖'
  const prefixLen = m[1].length + m[2].length
  return { kind, word, id: m[5] ?? null, body: m[3].trim(), prefixLen, tagFrom: m[4] ? prefixLen + m[3].length : -1, tagLen: m[4]?.length ?? 0 }
}

export interface Numbered extends Caption {
  n: number
}

/** 依出現順序編號（表／圖各自從 1 開始） */
export function numberCaptions(caps: Caption[]): Numbered[] {
  const cnt: Record<CapKind, number> = { tab: 0, fig: 0 }
  return caps.map((c) => ({ ...c, n: ++cnt[c.kind] }))
}

export function labelMap(caps: Numbered[]): Map<string, string> {
  const m = new Map<string, string>()
  for (const c of caps) if (c.id) m.set(`${c.kind}:${c.id}`, `${c.word} ${c.n}`)
  return m
}

/** 匯出前：題註行 → 「**表 1** 說明」，正文的 {@tab:id} → 「表 1」；代碼區塊內不處理。找不到的引用保留原樣。 */
export function resolveCaptionsInMarkdown(md: string): string {
  if (!/\{@(tab|fig):/.test(md) && !/^(表|圖|图|Table|Figure|Fig\.?)\s*[:：]/im.test(md)) return md
  const lines = md.split(/\r?\n/)
  let fence = ''
  const caps: { i: number; c: Caption }[] = []
  lines.forEach((l, i) => {
    const f = /^\s*(`{3,}|~{3,})/.exec(l)
    if (f) fence = fence ? (l.trimStart().startsWith(fence) ? '' : fence) : f[1]
    else if (!fence) {
      const c = parseCaption(l)
      if (c) caps.push({ i, c })
    }
  })
  const numbered = numberCaptions(caps.map((x) => x.c))
  const labels = labelMap(numbered)
  const byLine = new Map(caps.map((x, k) => [x.i, numbered[k]]))
  fence = ''
  return lines
    .map((l, i) => {
      const f = /^\s*(`{3,}|~{3,})/.exec(l)
      if (f) {
        fence = fence ? (l.trimStart().startsWith(fence) ? '' : fence) : f[1]
        return l
      }
      if (fence) return l
      const cap = byLine.get(i)
      const line = cap ? `**${cap.word} ${cap.n}**　${cap.body}` : l
      return line.replace(XREF_RE, (all, k: string, id: string) => labels.get(`${k}:${id}`) ?? all)
    })
    .join('\n')
}
