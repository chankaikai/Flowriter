// 正文綁定單元格：`{{表名!B3}}`、`{{sum(表名!B2:B9)}}`（sum／avg／min／max／count）。
// 純邏輯：給編輯器（即時顯示）與匯出（先換成數值）共用。表名可用 t1、#1、標題或工作表名。
import type { Grid, GridCell } from './sheetGrid'
import { parseSheetJson } from './univerSheet'
import { univerToGrid } from './sheetGrid'

export interface TableRef {
  index: number
  names: string[]
  grid: Grid
}

export interface Binding {
  from: number
  to: number
  fn: string | null
  table: string
  a: string
  b: string | null
}

const RE = /\{\{\s*(?:(sum|avg|min|max|count)\(\s*)?([^!{}()]+?)\s*!\s*([A-Za-z]{1,3}\d{1,6})(?:\s*:\s*([A-Za-z]{1,3}\d{1,6}))?\s*\)?\s*\}\}/g

export function parseBindings(text: string): Binding[] {
  const out: Binding[] = []
  for (const m of text.matchAll(RE)) {
    out.push({ from: m.index!, to: m.index! + m[0].length, fn: m[1] ?? null, table: m[2].trim(), a: m[3].toUpperCase(), b: m[4]?.toUpperCase() ?? null })
  }
  return out
}

function addr(a: string): [number, number] {
  const m = /^([A-Z]+)(\d+)$/.exec(a)!
  let c = 0
  for (const ch of m[1]) c = c * 26 + (ch.charCodeAt(0) - 64)
  return [Number(m[2]) - 1, c - 1]
}

export function findRef(tables: TableRef[], ref: string): TableRef | null {
  const r = ref.trim()
  const n = /^(?:#|t)(\d+)$/i.exec(r)
  if (n) return tables.find((t) => t.index === Number(n[1])) ?? null
  return tables.find((t) => t.names.includes(r)) ?? null
}

export function fmt(v: GridCell | undefined): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'number') return Number.isInteger(v) ? v.toLocaleString('en-US') : String(Math.round(v * 1e6) / 1e6)
  return String(v)
}

/** 算出綁定的顯示值；找不到表回傳 null（呼叫端顯示錯誤標記） */
export function evalBinding(b: Binding, tables: TableRef[]): string | null {
  const t = findRef(tables, b.table)
  const rows = t?.grid.sheets[0]?.rows
  if (!t || !rows) return null
  const [r1, c1] = addr(b.a)
  if (!b.b) return fmt(rows[r1]?.[c1])
  const [r2, c2] = addr(b.b)
  const vals: GridCell[] = []
  for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++) for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) vals.push(rows[r]?.[c] ?? null)
  const nums = vals.filter((v): v is number => typeof v === 'number')
  switch (b.fn) {
    case 'sum':
      return fmt(nums.reduce((s, x) => s + x, 0))
    case 'avg':
      return nums.length ? fmt(nums.reduce((s, x) => s + x, 0) / nums.length) : null
    case 'min':
      return nums.length ? fmt(Math.min(...nums)) : null
    case 'max':
      return nums.length ? fmt(Math.max(...nums)) : null
    case 'count':
      return String(nums.length)
    default:
      return fmt(rows[r1]?.[c1])
  }
}

/* ---- Markdown 文字層級：從 md 抽出表格（GFM 表格與 ```univer 塊），匯出前用 ---- */

function splitRow(line: string): string[] {
  const s = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'))
}
const cellOf = (t: string): GridCell => (t === '' ? null : /^-?\d+(\.\d+)?$/.test(t) && !/^0\d/.test(t) ? Number(t) : t)

export function tablesFromMarkdown(md: string): TableRef[] {
  const lines = md.split(/\r?\n/)
  const out: TableRef[] = []
  let heading = ''
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    const h = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(l)
    if (h) heading = h[1]
    const fence = /^\s*(`{3,}|~{3,})\s*(\w*)/.exec(l)
    if (fence) {
      let j = i + 1
      while (j < lines.length && !lines[j].trimStart().startsWith(fence[1])) j++
      if (fence[2].toLowerCase() === 'univer') {
        const g = univerToGrid(parseSheetJson(lines.slice(i + 1, j).join('\n')))
        out.push({ index: out.length + 1, names: [g.sheets[0]?.name, heading].filter(Boolean) as string[], grid: g })
      }
      i = j
      continue
    }
    if (l.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      const rows: GridCell[][] = [splitRow(l).map(cellOf)]
      let j = i + 2
      while (j < lines.length && lines[j].includes('|') && lines[j].trim()) rows.push(splitRow(lines[j++]).map(cellOf))
      out.push({ index: out.length + 1, names: heading ? [heading] : [], grid: { sheets: [{ name: 'Sheet1', rows }] } })
      i = j - 1
    }
  }
  return out
}

/** 匯出前把正文裡的 `{{…}}` 換成數值（代碼區塊內不處理）；找不到的保留原樣。 */
export function resolveBindingsInMarkdown(md: string, live = false): string {
  if (!md.includes('{{')) return md
  const tables = tablesFromMarkdown(md)
  const parts = md.split(/(^\s*(?:`{3,}|~{3,})[\s\S]*?^\s*(?:`{3,}|~{3,})\s*$)/m)
  return parts
    .map((p, i) => {
      if (i % 2 === 1) return p
      const bs = parseBindings(p)
      if (!bs.length) return p
      let o = ''
      let at = 0
      for (const b of bs) {
        const v = evalBinding(b, tables)
        const shown = v ?? p.slice(b.from, b.to)
        // live：留成 <span>，匯出的互動網頁裡改了表格就能重算
        const wrap = live && v !== null ? `<span data-fw-bind="${encodeURIComponent(JSON.stringify({ fn: b.fn, table: b.table, a: b.a, b: b.b }))}">${shown}</span>` : shown
        o += p.slice(at, b.from) + wrap
        at = b.to
      }
      return o + p.slice(at)
    })
    .join('')
}
