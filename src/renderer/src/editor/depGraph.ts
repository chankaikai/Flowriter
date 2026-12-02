// 依賴圖：表格 → 代碼塊（@data／SQL）→ 表格（@out）、表格 → 圖表／正文綁定。可視化＋按依賴順序重跑。
import type { EditorView } from '@milkdown/kit/prose/view'
import { TextSelection } from '@milkdown/kit/prose/state'
import { findTable, listTables, parseDirectives, type DocTable } from './docTables'
import { runForAudit } from './runUi'
import { runKind } from '@/lib/runner'
import { parseBindings } from '@/lib/bindings'
import { parseChartSpec } from '@/lib/chart'
import { parseSonifySpec } from '@/lib/sonify'

export interface GNode {
  id: string
  kind: 'table' | 'code' | 'chart' | 'prose'
  label: string
  pos: number
  /** 代碼塊在「所有 code_block」中的序號（重跑時用來重新定位） */
  ordinal?: number
}
export interface GEdge {
  from: string
  to: string
}

export function buildGraph(view: EditorView): { nodes: GNode[]; edges: GEdge[] } {
  const doc = view.state.doc
  const tables = listTables(doc)
  const tid = (t: DocTable) => `t${t.index}`
  const nodes: GNode[] = tables.map((t) => ({ id: tid(t), kind: 'table', label: `t${t.index} ${t.names[0] ?? ''}`.trim(), pos: t.pos }))
  const edges: GEdge[] = []
  const add = (from: string, to: string) => {
    if (!edges.some((e) => e.from === from && e.to === to)) edges.push({ from, to })
  }
  let ord = 0
  doc.descendants((node, pos) => {
    const nm = node.type.name
    if (nm === 'table') return false
    if (nm === 'code_block') {
      const o = ord++
      const lang = String(node.attrs.language ?? '').trim().toLowerCase()
      const code = node.textContent
      if (lang === 'univer') return false
      const id = `c${o}`
      if (lang === 'chart') {
        const ref = parseChartSpec(code).data.split('!')[0]?.trim()
        const t = ref ? findTable(doc, ref) : null
        nodes.push({ id, kind: 'chart', label: `圖表 ${parseChartSpec(code).title || ref || ''}`.trim(), pos })
        if (t) add(tid(t), id)
        return false
      }
      if (lang === 'sonify') {
        const sp = parseSonifySpec(code)
        const ref = sp.data.split('!')[0]?.trim()
        const t = ref ? findTable(doc, ref) : null
        nodes.push({ id, kind: 'chart', label: `旋律 ${sp.title || ref || ''}`.trim(), pos })
        if (t) add(tid(t), id)
        return false
      }
      const kind = runKind(lang)
      if (kind !== 'js' && kind !== 'py' && kind !== 'sql') return false
      const d = parseDirectives(code)
      const reads = new Set<string>()
      d.data.forEach((r) => {
        const t = findTable(doc, r)
        if (t) reads.add(tid(t))
      })
      if (kind === 'sql') for (const t of tables) if ([`t${t.index}`, ...t.names].some((n) => n && new RegExp(`(^|[^\\w])"?${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"?([^\\w]|$)`, 'i').test(code))) reads.add(tid(t))
      const wr = d.out ? findTable(doc, d.out) : null
      if (!reads.size && !wr) return false
      nodes.push({ id, kind: 'code', label: `${lang} #${o + 1}`, pos, ordinal: o })
      reads.forEach((r) => add(r, id))
      if (wr) add(id, tid(wr))
      return false
    }
    if (node.isTextblock && node.textContent.includes('{{')) {
      const used = new Set<string>()
      for (const b of parseBindings(node.textContent)) {
        const t = findTable(doc, b.table)
        if (t) used.add(tid(t))
      }
      if (used.size) {
        const id = `p${pos}`
        nodes.push({ id, kind: 'prose', label: node.textContent.slice(0, 14) + '…', pos })
        used.forEach((u) => add(u, id))
      }
      return false
    }
    return undefined
  })
  return { nodes, edges }
}

/** 代碼塊的執行順序：先寫入者先跑（拓撲排序，成環時退回文件順序） */
export function codeOrder(g: { nodes: GNode[]; edges: GEdge[] }): number[] {
  const codes = g.nodes.filter((n) => n.kind === 'code')
  const deps = new Map<string, Set<string>>()
  for (const c of codes) {
    const s = new Set<string>()
    for (const e of g.edges.filter((x) => x.to === c.id)) for (const w of g.edges.filter((x) => x.to === e.from)) if (codes.some((k) => k.id === w.from) && w.from !== c.id) s.add(w.from)
    deps.set(c.id, s)
  }
  const out: string[] = []
  const left = new Set(codes.map((c) => c.id))
  while (left.size) {
    const ready = [...left].filter((id) => [...(deps.get(id) ?? [])].every((d) => !left.has(d)))
    const pick = ready.length ? ready : [[...left][0]]
    pick.forEach((id) => {
      out.push(id)
      left.delete(id)
    })
  }
  return out.map((id) => codes.find((c) => c.id === id)!.ordinal!)
}

export async function rerunInOrder(view: EditorView, onStep?: (done: number, total: number) => void): Promise<void> {
  const order = codeOrder(buildGraph(view))
  for (let i = 0; i < order.length; i++) {
    if (view.isDestroyed) return
    let pos = -1
    let k = 0
    view.state.doc.descendants((n, p) => {
      if (n.type.name === 'code_block') {
        if (k++ === order[i]) pos = p
        return false
      }
      return undefined
    })
    if (pos >= 0) await runForAudit(view, pos)
    onStep?.(i + 1, order.length)
  }
}

const COLS: Record<GNode['kind'], number> = { table: 0, code: 1, chart: 2, prose: 2 }
const COLOR: Record<GNode['kind'], string> = { table: '#4c78a8', code: '#f58518', chart: '#54a24b', prose: '#b279a2' }
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

export function graphSvg(g: { nodes: GNode[]; edges: GEdge[] }): string {
  const rowOf: Record<number, number> = { 0: 0, 1: 0, 2: 0 }
  const at = new Map<string, { x: number; y: number }>()
  for (const n of g.nodes) {
    const c = COLS[n.kind]
    at.set(n.id, { x: 40 + c * 250, y: 30 + rowOf[c]++ * 44 })
  }
  const h = 40 + Math.max(...Object.values(rowOf), 1) * 44
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 700 ${h}" width="100%" font-size="12">`, '<defs><marker id="ar" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="currentColor" opacity=".5"/></marker></defs>']
  for (const e of g.edges) {
    const a = at.get(e.from)
    const b = at.get(e.to)
    if (!a || !b) continue
    const back = b.x < a.x + 10
    const [x1, y1, x2, y2] = back ? [a.x + 90, a.y + 14, b.x + 90, b.y + 28] : [a.x + 180, a.y + 14, b.x, b.y + 14]
    parts.push(`<path d="M${x1},${y1} C${x1 + (back ? 0 : 50)},${y1 + (back ? 40 : 0)} ${x2 - (back ? 0 : 50)},${y2 + (back ? 20 : 0)} ${x2},${y2}" fill="none" stroke="currentColor" stroke-opacity=".45" marker-end="url(#ar)"/>`)
  }
  for (const n of g.nodes) {
    const p = at.get(n.id)!
    parts.push(`<g class="dg-node" data-pos="${n.pos}" style="cursor:pointer"><rect x="${p.x}" y="${p.y}" width="180" height="28" rx="6" fill="${COLOR[n.kind]}" fill-opacity=".18" stroke="${COLOR[n.kind]}"/><text x="${p.x + 8}" y="${p.y + 18}" fill="currentColor">${esc(n.label.slice(0, 22))}</text></g>`)
  }
  parts.push('</svg>')
  return parts.join('')
}

export function openDepGraph(view: EditorView): void {
  const g = buildGraph(view)
  const mask = document.createElement('div')
  mask.className = 'univer-dialog-mask'
  mask.innerHTML = `<div class="univer-dialog" style="height:min(640px,88vh);width:min(780px,94vw)"><div class="univer-dialog-head"><b>依賴圖</b><span><button data-k="run">依序重跑全部</button><button data-k="close" class="primary">關閉</button></span></div><div class="audit-body"></div></div>`
  document.body.appendChild(mask)
  const body = mask.querySelector('.audit-body') as HTMLElement
  const close = () => mask.remove()
  mask.querySelector('[data-k=close]')!.addEventListener('click', close)
  mask.addEventListener('mousedown', (e) => e.target === mask && close())
  body.innerHTML = g.nodes.length
    ? `<p style="opacity:.7;font-size:12px">藍＝表格　橘＝代碼塊（@data／SQL／@out）　綠＝圖表　紫＝正文綁定。點節點跳到位置。</p>${graphSvg(g)}`
    : '<p class="audit-ok">文件裡還沒有表格與代碼塊之間的關聯。用 <code>// @data 表名</code>、<code>// @out 表名</code>、SQL、<code>{{表!B3}}</code> 或 chart 區塊建立關聯後再看。</p>'
  body.querySelectorAll<SVGGElement>('.dg-node').forEach((el) =>
    el.addEventListener('click', () => {
      close()
      const pos = Number(el.dataset.pos)
      if (view.isDestroyed) return
      view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(Math.min(pos + 1, view.state.doc.content.size)))).scrollIntoView())
      view.focus()
    })
  )
  const run = mask.querySelector('[data-k=run]') as HTMLButtonElement
  run.addEventListener('click', async () => {
    run.disabled = true
    await rerunInOrder(view, (d, t) => (run.textContent = `重跑中 ${d}/${t}`)).catch(() => undefined)
    run.textContent = '已完成，可再按重跑'
    run.disabled = false
  })
}

/* ------------------------------ 數字溯源 ------------------------------ */

interface Step {
  depth: number
  text: string
  pos: number
}

function sourceOf(t: DocTable): string {
  if (t.kind !== 'univer') return ''
  try {
    return String(JSON.parse(t.node.textContent)?._source ?? '')
  } catch {
    return ''
  }
}

/** 這個數字從哪來：綁定的表 → 寫入該表的代碼塊 → 這些代碼讀的表 →（遞迴）… 以及資料來源 */
export function traceTable(view: EditorView, ref: string): Step[] {
  const doc = view.state.doc
  const g = buildGraph(view)
  const start = findTable(doc, ref)
  if (!start) return []
  const tables = listTables(doc)
  const byId = new Map(tables.map((t) => [`t${t.index}`, t]))
  const steps: Step[] = []
  const seen = new Set<string>()
  const walk = (t: DocTable, depth: number) => {
    const id = `t${t.index}`
    if (seen.has(id) || depth > 6) return
    seen.add(id)
    steps.push({ depth, text: `${t.kind === 'univer' ? '試算表' : 'Markdown 表格'} ${id}${t.names[0] ? '「' + t.names[0] + '」' : ''}`, pos: t.pos })
    const src = sourceOf(t)
    if (src) steps.push({ depth: depth + 1, text: `資料來源：${src}`, pos: t.pos })
    for (const e of g.edges.filter((x) => x.to === id)) {
      const code = g.nodes.find((n) => n.id === e.from && n.kind === 'code')
      if (!code) continue
      steps.push({ depth: depth + 1, text: `由代碼塊 ${code.label} 寫入（@out）`, pos: code.pos })
      for (const r of g.edges.filter((x) => x.to === code.id)) {
        const up = byId.get(r.from)
        if (up) walk(up, depth + 2)
      }
    }
  }
  walk(start, 0)
  return steps
}

export function showProvenance(view: EditorView, ref: string, expr: string, value: string): void {
  const steps = traceTable(view, ref)
  const mask = document.createElement('div')
  mask.className = 'univer-dialog-mask'
  mask.innerHTML = `<div class="univer-dialog" style="height:auto;max-height:80vh;width:min(560px,94vw)"><div class="univer-dialog-head"><b>數字溯源</b><span><button data-k="close" class="primary">關閉</button></span></div><div class="audit-body"></div></div>`
  document.body.appendChild(mask)
  const body = mask.querySelector('.audit-body') as HTMLElement
  const close = () => mask.remove()
  mask.querySelector('[data-k=close]')!.addEventListener('click', close)
  mask.addEventListener('mousedown', (e) => e.target === mask && close())
  body.innerHTML =
    `<p><b>${esc(value || '（空）')}</b>　<code>${esc(expr)}</code></p>` +
    (steps.length
      ? steps.map((s, i) => `<div class="audit-row" data-i="${i}" style="margin-left:${s.depth * 18}px">${s.depth ? '↳ ' : '來自 '}${esc(s.text)}</div>`).join('')
      : '<p class="audit-ok">找不到這張表（可能被刪除或改名）。</p>')
  body.querySelectorAll<HTMLElement>('[data-i]').forEach((el) =>
    el.addEventListener('click', () => {
      close()
      const pos = steps[Number(el.dataset.i)].pos
      if (view.isDestroyed) return
      view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(Math.min(pos + 1, view.state.doc.content.size)))).scrollIntoView())
      view.focus()
    })
  )
}
