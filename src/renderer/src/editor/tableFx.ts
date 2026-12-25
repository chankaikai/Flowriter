import { $prose } from '@milkdown/kit/utils'
import { Plugin, PluginKey } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet, type EditorView } from '@milkdown/kit/prose/view'
import type { Node as PMNode } from '@milkdown/kit/prose/model'
import { CF_COLORS, CF_OPS, cfVersion, colorFor, getRules, setRules, tableSig, type CfOp, type CfRule } from '@/lib/tableCf'
import { buildGraph } from './depGraph'
import { listTables } from './docTables'
import { tr, trf } from '@/lib/i18n'

/**
 * 表格兩件事：
 * 1. 條件格式：依規則（大於／小於／包含文字…）替儲存格上色，只加視覺裝飾，不改文件內容。
 * 2. 聯動閃動：改了某格，那一格、依賴這張表的圖表／程式碼塊／正文綁定會短暫閃一下，看得出「牽動了誰」。
 */
const key = new PluginKey('inkwell-table-fx')

const rowsOf = (t: PMNode): string[][] => {
  const out: string[][] = []
  t.forEach((r) => {
    const cells: string[] = []
    r.forEach((c) => cells.push(c.textContent))
    out.push(cells)
  })
  return out
}

function buildDecos(doc: PMNode): DecorationSet {
  const decos: Decoration[] = []
  doc.descendants((node, pos) => {
    if (node.type.name !== 'table') return undefined
    const rows = rowsOf(node)
    const rules = rows.length ? getRules(tableSig(rows[0])) : []
    if (!rules.length) return false
    let rp = pos + 1
    node.forEach((row, _o, ri) => {
      let cp = rp + 1
      row.forEach((cell, _co, ci) => {
        if (ri > 0) {
          const c = colorFor(rules, ci, cell.textContent)
          if (c) decos.push(Decoration.node(cp, cp + cell.nodeSize, { class: 'fw-cf', style: `--cf:${c}` }))
        }
        cp += cell.nodeSize
      })
      rp += row.nodeSize
    })
    return false
  })
  return DecorationSet.create(doc, decos)
}

function flash(el: Element | null | undefined): void {
  if (!(el instanceof HTMLElement)) return
  el.classList.remove('fw-flash')
  void el.offsetWidth // 重新觸發動畫
  el.classList.add('fw-flash')
  window.setTimeout(() => el.classList.remove('fw-flash'), 1000)
}

/** 從有變動的表格往下游走（表格→程式碼塊→表格、表格→圖表／正文） */
function downstream(view: EditorView, tableIdx: Set<number>): number[] {
  const { nodes, edges } = buildGraph(view)
  const start = nodes.filter((n) => n.kind === 'table' && tableIdx.has(+n.id.slice(1))).map((n) => n.id)
  const seen = new Set(start)
  const q = [...start]
  while (q.length) {
    const cur = q.shift()!
    for (const e of edges) if (e.from === cur && !seen.has(e.to)) (seen.add(e.to), q.push(e.to))
  }
  return nodes.filter((n) => seen.has(n.id) && !start.includes(n.id)).map((n) => n.pos)
}

export const tableFxPlugin = $prose(
  () =>
    new Plugin({
      key,
      state: {
        init: (_c, s) => ({ set: buildDecos(s.doc), v: cfVersion() }),
        apply(tr_, old, _o, ns) {
          if (tr_.docChanged || old.v !== cfVersion() || tr_.getMeta(key)) return { set: buildDecos(ns.doc), v: cfVersion() }
          return old
        }
      },
      props: { decorations: (s) => key.getState(s)?.set ?? null },
      view(v) {
        // 以 listTables 的編號（和依賴圖同一套）記每張 Markdown 表的內容
        let prev: Map<number, string[][]> | null = null
        let timer = 0
        const snap = (doc: PMNode) => {
          const m = new Map<number, string[][]>()
          for (const t of listTables(doc)) if (t.kind === 'md') m.set(t.index, rowsOf(t.node))
          return m
        }
        const run = () => {
          if (v.isDestroyed) return
          const cur = snap(v.state.doc)
          const old = prev
          prev = cur
          if (!old || old.size !== cur.size || [...cur.keys()].some((k) => !old.has(k))) return // 第一次、或表格數量變了（開新文件／刪表格）：不閃
          const changed = new Set<number>()
          const cells: [number, number, number][] = []
          cur.forEach((t, idx) => {
            const o = old.get(idx)!
            if (o.length !== t.length || o.some((r, ri) => r.length !== t[ri].length)) return // 加減行列不算
            t.forEach((r, ri) => r.forEach((c, ci) => c !== o[ri][ci] && (changed.add(idx), cells.push([idx, ri, ci]))))
          })
          if (!cells.length || cells.length > 40) return // 貼上或整份重寫時不要滿屏亂閃
          const head = v.state.selection.from
          for (const t of listTables(v.state.doc)) {
            const mine = cells.filter((c) => c[0] === t.index)
            if (t.kind !== 'md' || !mine.length) continue
            let rp = t.pos + 1
            t.node.forEach((row, _o, ri) => {
              let cp = rp + 1
              row.forEach((cell, _co, ci) => {
                if (mine.some((m) => m[1] === ri && m[2] === ci) && !(head >= cp && head <= cp + cell.nodeSize)) flash(v.nodeDOM(cp) as Element)
                cp += cell.nodeSize
              })
              rp += row.nodeSize
            })
          }
          try {
            for (const p of downstream(v, changed)) flash(v.nodeDOM(p) as Element)
          } catch {
            /* 依賴圖算不出來就只閃格子 */
          }
        }
        prev = snap(v.state.doc)
        return {
          update(view, ps) {
            if (view.state.doc.eq(ps.doc)) return
            window.clearTimeout(timer)
            timer = window.setTimeout(run, 450)
          },
          destroy: () => window.clearTimeout(timer)
        }
      }
    })
)

/* ------------------------------ 條件格式對話框 ------------------------------ */
export function openCfDialog(view: EditorView, tablePos: number): void {
  const table = view.state.doc.nodeAt(tablePos)
  if (!table || table.type.name !== 'table') return
  const header = rowsOf(table)[0] ?? []
  const sig = tableSig(header)
  let rules: CfRule[] = getRules(sig).map((r) => ({ ...r }))
  const scrim = document.createElement('div')
  scrim.className = 'prompt-scrim'
  const box = document.createElement('div')
  box.className = 'prompt-box cf-box'
  box.setAttribute('role', 'dialog')
  box.setAttribute('aria-modal', 'true')
  scrim.appendChild(box)

  const close = () => {
    document.removeEventListener('keydown', onKey, true)
    scrim.remove()
    if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(key, 1).setMeta('addToHistory', false))
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      close()
    }
  }
  document.addEventListener('keydown', onKey, true)
  scrim.addEventListener('mousedown', (e) => e.target === scrim && close())

  const colName = (c: number) => (c === -1 ? tr('所有列') : header[c]?.trim() || trf('第 {0} 列', c + 1))
  const opName = (o: CfOp) => tr(CF_OPS.find(([k]) => k === o)?.[1] ?? '')
  let color = CF_COLORS[0]

  const paint = () => {
    box.textContent = ''
    const h = document.createElement('h3')
    h.textContent = tr('條件格式')
    box.appendChild(h)
    const hint = document.createElement('div')
    hint.className = 'cf-hint'
    hint.textContent = tr('符合條件的儲存格會自動上色。規則記在這台電腦上，表頭相同的表格共用。')
    box.appendChild(hint)

    const list = document.createElement('div')
    list.className = 'cf-list'
    if (!rules.length) {
      const e = document.createElement('div')
      e.className = 'cf-empty'
      e.textContent = tr('還沒有規則')
      list.appendChild(e)
    }
    rules.forEach((r, i) => {
      const row = document.createElement('div')
      row.className = 'cf-rule'
      const dot = document.createElement('i')
      dot.style.background = r.color
      const txt = document.createElement('span')
      txt.textContent = `${colName(r.col)} ${opName(r.op)}${r.op === 'empty' ? '' : ' ' + r.v}`
      const del = document.createElement('button')
      del.textContent = '×'
      del.title = tr('刪除')
      del.addEventListener('click', () => {
        rules.splice(i, 1)
        setRules(sig, rules)
        paint()
      })
      row.append(dot, txt, del)
      list.appendChild(row)
    })
    box.appendChild(list)

    const form = document.createElement('div')
    form.className = 'cf-form'
    const colSel = document.createElement('select')
    ;[-1, ...header.map((_, i) => i)].forEach((c) => colSel.add(new Option(colName(c), String(c))))
    const opSel = document.createElement('select')
    CF_OPS.forEach(([o, l]) => opSel.add(new Option(tr(l), o)))
    const val = document.createElement('input')
    val.placeholder = tr('值')
    val.spellcheck = false
    opSel.addEventListener('change', () => (val.style.display = opSel.value === 'empty' ? 'none' : ''))
    const sw = document.createElement('div')
    sw.className = 'cf-sw'
    CF_COLORS.forEach((c) => {
      const b = document.createElement('button')
      b.style.background = c
      b.className = c === color ? 'on' : ''
      b.setAttribute('aria-label', c)
      b.addEventListener('click', () => {
        color = c
        sw.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b))
      })
      sw.appendChild(b)
    })
    const add = document.createElement('button')
    add.className = 'btn'
    add.textContent = tr('加入規則')
    add.addEventListener('click', () => {
      const op = opSel.value as CfOp
      if (op !== 'empty' && !val.value.trim()) return val.focus()
      rules.push({ col: +colSel.value, op, v: op === 'empty' ? '' : val.value.trim(), color })
      setRules(sig, rules)
      paint()
    })
    form.append(colSel, opSel, val, sw, add)
    box.appendChild(form)

    const act = document.createElement('div')
    act.className = 'pop-actions'
    const ok = document.createElement('button')
    ok.className = 'btn'
    ok.textContent = tr('完成')
    ok.addEventListener('click', close)
    act.appendChild(ok)
    box.appendChild(act)
  }
  paint()
  document.body.appendChild(scrim)
}

/** Univer 試算表被改了：把依賴它的圖表、程式碼塊、正文綁定閃一下（和 Markdown 表格的聯動閃動同一套）。end＝代碼塊結尾位置 */
export function flashAfterUniverEdit(view: EditorView, end: number): void {
  if (view.isDestroyed) return
  try {
    const t = listTables(view.state.doc).find((x) => x.kind === 'univer' && x.pos + x.node.nodeSize === end)
    if (!t) return
    for (const p of downstream(view, new Set([t.index]))) flash(view.nodeDOM(p) as Element)
  } catch {
    /* 依賴圖算不出來就不閃 */
  }
}
