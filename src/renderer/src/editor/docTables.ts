// 文件裡的「資料表」：Markdown 表格與 ```univer 塊。給代碼塊讀取（@data）與寫回（@out）用。
import { PluginKey } from '@milkdown/kit/prose/state'
import type { EditorView } from '@milkdown/kit/prose/view'
import type { Node as PMNode, NodeType, Schema } from '@milkdown/kit/prose/model'
import { gridToUniver, univerToGrid, type Grid, type GridCell } from '@/lib/sheetGrid'
import { parseSheetJson } from '@/lib/univerSheet'

export const univerKey = new PluginKey('inkwell-univer')
export const univerEls = new Map<number, HTMLElement>()
/** 寫入後遞增，讓 widget 以新內容重建 */
export const univerEpoch = new Map<number, number>()

export function tableToGrid(node: PMNode): Grid {
  const rows: (string | number | null)[][] = []
  node.forEach((row) => {
    const cells: (string | number | null)[] = []
    row.forEach((c) => {
      const t = c.textContent
      const n = t.trim() !== '' && /^-?\d+(\.\d+)?$/.test(t.trim()) && !/^0\d/.test(t.trim()) ? Number(t) : t === '' ? null : t
      cells.push(n)
    })
    rows.push(cells)
  })
  return { sheets: [{ name: 'Sheet1', rows }] }
}

export function gridToTable(
  schema: Schema,
  grid: Grid,
  old?: PMNode
): PMNode | null {
  const N = schema.nodes
  const rows = grid.sheets[0]?.rows ?? []
  const cols = Math.max(1, ...rows.map((r) => r.length))
  if (!rows.length || !N.table || !N.table_row || !N.table_cell) return null
  const cell = (type: PMNodeType, v: unknown, align: unknown) => {
    const text = v === null || v === undefined ? '' : String(v).replace(/\n/g, ' ')
    const para = N.paragraph.create(null, text ? schema.text(text) : undefined)
    return type.create(align ? { alignment: align } : null, para)
  }
  const aligns: unknown[] = []
  old?.firstChild?.forEach((c) => aligns.push(c.attrs?.alignment ?? null))
  const mk = (r: (string | number | boolean | null)[], head: boolean) => {
    const type = head && N.table_header ? N.table_header : N.table_cell
    const rowType = head && N.table_header_row ? N.table_header_row : N.table_row
    return rowType.create(null, Array.from({ length: cols }, (_, i) => cell(type, r[i], aligns[i])))
  }
  return N.table.create(null, rows.map((r, i) => mk(r, i === 0)))
}


export interface DocTable {
  kind: 'md' | 'univer'
  pos: number
  node: PMNode
  /** 可被 @data 引用的名稱：univer 第一張工作表名、或表格上方最近的標題文字 */
  names: string[]
  index: number
}

export function listTables(doc: PMNode): DocTable[] {
  const out: DocTable[] = []
  let heading = ''
  doc.descendants((node, pos) => {
    if (node.type.name === 'heading') heading = node.textContent.trim()
    if (node.type.name === 'table') {
      out.push({ kind: 'md', pos, node, names: heading ? [heading] : [], index: out.length + 1 })
      return false
    }
    if (node.type.name === 'code_block' && String(node.attrs.language ?? '').trim().toLowerCase() === 'univer') {
      const g = univerToGrid(parseSheetJson(node.textContent))
      out.push({ kind: 'univer', pos, node, names: [g.sheets[0]?.name, heading].filter(Boolean) as string[], index: out.length + 1 })
      return false
    }
    return undefined
  })
  return out
}

/** ref：`#2`（第 2 張）或名稱（工作表名／標題） */
export function findTable(doc: PMNode, ref: string): DocTable | null {
  const all = listTables(doc)
  const r = ref.trim()
  const m = /^#(\d+)$/.exec(r)
  if (m) return all[Number(m[1]) - 1] ?? null
  return all.find((t) => t.names.includes(r)) ?? null
}

export function tableGridOf(t: DocTable): Grid {
  return t.kind === 'md' ? tableToGrid(t.node) : univerToGrid(parseSheetJson(t.node.textContent))
}

/** 把網格寫回該表（Markdown 表格或 univer 塊）。成功回傳 true。 */
export function writeTableGrid(view: EditorView, t: DocTable, grid: Grid): boolean {
  const cur = view.state.doc.nodeAt(t.pos)
  if (!cur || view.isDestroyed) return false
  if (t.kind === 'md') {
    if (cur.type.name !== 'table') return false
    const next = gridToTable(view.state.schema, grid, cur)
    if (!next) return false
    view.dispatch(view.state.tr.replaceWith(t.pos, t.pos + cur.nodeSize, next))
    return true
  }
  if (cur.type.name !== 'code_block') return false
  const n = listTables(view.state.doc).filter((x) => x.kind === 'univer').findIndex((x) => x.pos === t.pos)
  const json = JSON.stringify(gridToUniver(grid))
  univerEpoch.set(n, (univerEpoch.get(n) ?? 0) + 1)
  univerEls.delete(n)
  const from = t.pos + 1
  view.dispatch(view.state.tr.replaceWith(from, t.pos + cur.nodeSize - 1, view.state.schema.text(json)))
  return true
}

export type { GridCell }

/** ---- 代碼塊指令：`// @data 名稱`、`# @out #2` ---- */
export interface Directives {
  data: string[]
  out: string | null
}
export function parseDirectives(code: string): Directives {
  const d: Directives = { data: [], out: null }
  const re = /^\s*(?:\/\/|#|--|\/\*|;|%)\s*@(data|out)\s+(.+?)\s*(?:\*\/)?\s*$/gm
  for (let m = re.exec(code); m; m = re.exec(code)) {
    if (m[1] === 'data') d.data.push(m[2])
    else d.out = m[2]
  }
  return d
}

function toObjects(g: Grid): Record<string, GridCell>[] | null {
  const rows = g.sheets[0]?.rows ?? []
  const head = rows[0]
  if (!head || !head.length || head.some((h) => typeof h !== 'string' || !h)) return null
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h as string, r[i] ?? null])))
}

/** 在代碼前面加上 DATA（二維陣列）與 TABLE（以表頭為鍵的物件陣列）；多個 @data 用 DATA1、DATA2…。只支援 JS／Python。 */
export function withData(lang: string, code: string, grids: Grid[]): string {
  if (!grids.length) return code
  const py = /^(py|python|python3)$/i.test(lang.trim())
  const lines: string[] = []
  if (py) lines.push('import json as _json')
  grids.forEach((g, i) => {
    const sfx = i === 0 ? '' : String(i + 1)
    const data = JSON.stringify(g.sheets[0]?.rows ?? [])
    const objs = JSON.stringify(toObjects(g) ?? [])
    if (py) {
      lines.push(`DATA${sfx} = _json.loads(${JSON.stringify(data)})`, `TABLE${sfx} = _json.loads(${JSON.stringify(objs)})`)
    } else {
      lines.push(`const DATA${sfx} = ${data}; const TABLE${sfx} = ${objs};`)
    }
  })
  return lines.join('\n') + '\n' + code
}

/** 從輸出裡找最後一行能解析成 二維陣列／物件陣列 的 JSON，轉成網格（給 @out 用） */
export function gridFromOutput(texts: string[]): Grid | null {
  for (let i = texts.length - 1; i >= 0; i--) {
    const t = texts[i].trim()
    if (!t.startsWith('[')) continue
    try {
      const v = JSON.parse(t)
      if (!Array.isArray(v) || !v.length) continue
      const cell = (x: unknown): GridCell => (x === null || x === undefined ? null : typeof x === 'number' || typeof x === 'boolean' ? x : String(x))
      if (v.every(Array.isArray)) return { sheets: [{ name: 'Sheet1', rows: v.map((r: unknown[]) => r.map(cell)) }] }
      if (v.every((o) => o && typeof o === 'object' && !Array.isArray(o))) {
        const keys = Array.from(new Set(v.flatMap((o: object) => Object.keys(o))))
        return { sheets: [{ name: 'Sheet1', rows: [keys, ...v.map((o: Record<string, unknown>) => keys.map((k) => cell(o[k])))] }] }
      }
    } catch {
      /* 不是 JSON → 繼續找上一行 */
    }
  }
  return null
}
