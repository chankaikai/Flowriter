// 文件體檢：① 數字一致性（正文數字與表格差一點點＝疑似手誤）② 一鍵重跑代碼塊並對照上次結果。
import type { EditorView } from '@milkdown/kit/prose/view'
import { TextSelection } from '@milkdown/kit/prose/state'
import { listTables, tableGridOf } from './docTables'
import { runForAudit } from './runUi'
import { runKind } from '@/lib/runner'

export interface NumberFinding {
  pos: number
  text: string
  prose: string
  table: string
  cell: string
}
export interface RerunFinding {
  pos: number
  lang: string
  status: 'same' | 'changed' | 'new' | 'skipped' | 'error'
  before?: string
  after?: string
}

const NUM = /-?\d[\d,]*(?:\.\d+)?%?/g
const colName = (i: number) => {
  let s = ''
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

interface Cell {
  v: number
  table: string
  addr: string
}

function tableNumbers(view: EditorView): Cell[] {
  const out: Cell[] = []
  for (const t of listTables(view.state.doc)) {
    const g = tableGridOf(t).sheets[0]
    g?.rows.forEach((row, r) =>
      row.forEach((v, c) => {
        if (typeof v === 'number' && Number.isFinite(v)) out.push({ v, table: `t${t.index}`, addr: `${colName(c)}${r + 1}` })
      })
    )
  }
  return out
}

const decimals = (s: string) => (s.split('.')[1] ?? '').length
const same = (x: number, y: number, d: number) => Math.abs(x - y) <= 0.5 * Math.pow(10, -d) + 1e-9

/** 正文裡的數字：沒有任何表格值與它相等，但有一個值只差 ≤10%（含百分比換算）→ 疑似不一致 */
export function findNumberMismatches(view: EditorView): NumberFinding[] {
  const cells = tableNumbers(view)
  if (!cells.length) return []
  const out: NumberFinding[] = []
  const seen = new Set<string>()
  view.state.doc.descendants((node, pos) => {
    const nm = node.type.name
    if (nm === 'table' || nm === 'code_block') return false
    if (!node.isTextblock) return undefined
    const text = node.textContent
    for (const m of text.matchAll(NUM)) {
      const raw = m[0]
      const pct = raw.endsWith('%')
      const body = raw.replace(/[%,]/g, '')
      const x = Number(body)
      if (!Number.isFinite(x)) continue
      const d = decimals(body)
      if (!pct && Number.isInteger(x) && (Math.abs(x) < 10 || (x >= 1900 && x <= 2100))) continue // 序號、年份
      if (cells.some((c) => same(x, c.v, d) || (pct && same(x / 100, c.v, d + 2)) || (!pct && same(x, c.v * 100, d)))) continue
      let best: Cell | null = null
      for (const c of cells) {
        const ref = pct && Math.abs(c.v) <= 1.5 ? c.v * 100 : c.v
        if (ref === 0) continue
        const rel = Math.abs(x - ref) / Math.abs(ref)
        if (rel > 0 && rel <= 0.1 && (!best || rel < Math.abs(x - (pct && Math.abs(best.v) <= 1.5 ? best.v * 100 : best.v)) / Math.abs(best.v))) best = c
      }
      if (!best) continue
      const key = `${raw}|${best.table}${best.addr}`
      if (seen.has(key)) continue
      seen.add(key)
      const from = Math.max(0, m.index! - 12)
      out.push({ pos, text: raw, prose: text.slice(from, m.index! + raw.length + 12), table: best.table, cell: `${best.addr} = ${best.v}` })
    }
    return false
  })
  return out
}

const BASE_KEY = 'flowriter.audit.baseline'
const hash = (s: string) => {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return String(h >>> 0)
}

/** 重跑所有 JS／SQL 代碼塊，與上次記下的輸出比較（以「語言＋程式碼」為鍵）。 */
export async function rerunAll(view: EditorView): Promise<RerunFinding[]> {
  let base: Record<string, string> = {}
  try {
    base = JSON.parse(localStorage.getItem(BASE_KEY) ?? '{}')
  } catch {
    /* 沒有基準 */
  }
  const blocks: { pos: number; lang: string; code: string }[] = []
  view.state.doc.descendants((node, pos) => {
    if (node.type.name === 'code_block') blocks.push({ pos, lang: String(node.attrs.language ?? ''), code: node.textContent })
    return false
  })
  const out: RerunFinding[] = []
  for (const b of blocks) {
    const kind = runKind(b.lang)
    if (!kind) continue
    if (kind !== 'js' && kind !== 'sql') {
      out.push({ pos: b.pos, lang: b.lang, status: 'skipped' })
      continue
    }
    const r = await runForAudit(view, b.pos)
    if (!r) {
      out.push({ pos: b.pos, lang: b.lang, status: 'skipped' })
      continue
    }
    if (r.status !== 'ok') {
      out.push({ pos: b.pos, lang: b.lang, status: 'error', after: r.text || r.status })
      continue
    }
    const key = hash(`${b.lang}|${b.code}`)
    const before = base[key]
    base[key] = r.text
    out.push({ pos: b.pos, lang: b.lang, status: before === undefined ? 'new' : before === r.text ? 'same' : 'changed', before, after: r.text })
  }
  try {
    localStorage.setItem(BASE_KEY, JSON.stringify(base))
  } catch {
    /* 略 */
  }
  return out
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

export async function openAudit(view: EditorView): Promise<void> {
  const mask = document.createElement('div')
  mask.className = 'univer-dialog-mask'
  mask.innerHTML = `<div class="univer-dialog" style="height:min(620px,86vh);width:min(760px,94vw)"><div class="univer-dialog-head"><b>文件體檢</b><span><button data-k="close" class="primary">關閉</button></span></div><div class="audit-body">檢查中…</div></div>`
  document.body.appendChild(mask)
  const body = mask.querySelector('.audit-body') as HTMLElement
  const close = () => mask.remove()
  mask.querySelector('[data-k=close]')!.addEventListener('click', close)
  mask.addEventListener('mousedown', (e) => e.target === mask && close())
  const jump = (pos: number) => {
    close()
    if (view.isDestroyed) return
    view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(Math.min(pos + 1, view.state.doc.content.size)))).scrollIntoView())
    view.focus()
  }
  const nums = findNumberMismatches(view)
  const render = (re: RerunFinding[] | null) => {
    const icon = { same: '✓', changed: '✗', new: '＋', skipped: '–', error: '⚠' }
    const label = { same: '與上次相同', changed: '結果變了', new: '已記下基準（下次比對）', skipped: '略過（Python／原生語言需手動執行）', error: '執行失敗' }
    body.innerHTML =
      `<h4>數字一致性 <small>（${nums.length}）</small></h4>` +
      (nums.length
        ? nums.map((n, i) => `<div class="audit-row" data-n="${i}"><b>${esc(n.text)}</b> <span>…${esc(n.prose)}…</span><br><small>表格 ${n.table} ${esc(n.cell)}，數字相近但不相等</small></div>`).join('')
        : '<p class="audit-ok">沒有發現正文與表格數字對不上的地方。</p>') +
      `<h4>重跑檢查 <small>${re ? `（${re.length}）` : ''}</small></h4>` +
      (re === null
        ? '<p>重跑中…</p>'
        : re.length
          ? re.map((r, i) => `<div class="audit-row ${r.status}" data-r="${i}">${icon[r.status]} <b>${esc(r.lang || '?')}</b> ${label[r.status]}${r.status === 'changed' ? `<br><small>之前：${esc((r.before ?? '').slice(0, 120))}<br>現在：${esc((r.after ?? '').slice(0, 120))}</small>` : r.status === 'error' ? `<br><small>${esc((r.after ?? '').slice(0, 160))}</small>` : ''}</div>`).join('')
          : '<p class="audit-ok">文件裡沒有可重跑的代碼塊。</p>')
    body.querySelectorAll<HTMLElement>('[data-n]').forEach((el) => el.addEventListener('click', () => jump(nums[Number(el.dataset.n)].pos)))
    body.querySelectorAll<HTMLElement>('[data-r]').forEach((el) => el.addEventListener('click', () => re && jump(re[Number(el.dataset.r)].pos)))
  }
  render(null)
  try {
    render(await rerunAll(view))
  } catch (e) {
    body.insertAdjacentHTML('beforeend', `<p>重跑失敗：${esc(String((e as Error)?.message ?? e))}</p>`)
  }
}

/** 封存／驗證用：依序收集所有代碼塊，JS／SQL 會真的重跑取得輸出，其他語言 out 為 null。 */
export async function sealCollect(view: EditorView): Promise<{ lang: string; code: string; out: string | null }[]> {
  const blocks: { pos: number; lang: string; code: string }[] = []
  view.state.doc.descendants((node, pos) => {
    if (node.type.name === 'code_block') blocks.push({ pos, lang: String(node.attrs.language ?? ''), code: node.textContent })
    return false
  })
  const out: { lang: string; code: string; out: string | null }[] = []
  for (const b of blocks) {
    const kind = runKind(b.lang)
    let text: string | null = null
    if (kind === 'js' || kind === 'sql') {
      const r = await runForAudit(view, b.pos)
      text = r && r.status === 'ok' ? r.text : null
    }
    out.push({ lang: b.lang, code: b.code, out: text })
  }
  return out
}
