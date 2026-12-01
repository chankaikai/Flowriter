// 語法說明與示範：列出所有非程式語言的區塊／語法，附說明與範例，可插入單項或完整示範。
import type { EditorView } from '@milkdown/kit/prose/view'
import type { Node as PMNode } from '@milkdown/kit/prose/model'
import { DEMOS, fullDemoBlocks, type Demo, type DemoBlock } from '@/lib/demos'
import { gridToTable } from './docTables'

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

function nodesOf(view: EditorView, blocks: DemoBlock[]): PMNode[] {
  const { schema } = view.state
  const N = schema.nodes
  const out: PMNode[] = []
  for (const b of blocks) {
    if (b.t === 'h') out.push(N.heading.create({ level: out.length === 0 ? 1 : 2 }, schema.text(b.text)))
    else if (b.t === 'p') out.push(N.paragraph.create(null, b.text ? schema.text(b.text) : undefined))
    else if (b.t === 'code') out.push(N.code_block.create({ language: b.lang }, b.text ? schema.text(b.text) : undefined))
    else {
      const t = gridToTable(schema, b.grid)
      if (t) out.push(t)
    }
  }
  return out
}

export function insertBlocks(view: EditorView, blocks: DemoBlock[]): void {
  const nodes = nodesOf(view, blocks)
  if (!nodes.length) return
  const $to = view.state.selection.$to
  const pos = $to.depth >= 1 ? $to.after(1) : $to.pos
  view.dispatch(view.state.tr.insert(pos, nodes).scrollIntoView())
  view.focus()
}

export function insertDemo(view: EditorView, d: Demo): void {
  const s = d.sample()
  if (d.lang) insertBlocks(view, [{ t: 'code', lang: d.lang, text: s }])
  else insertBlocks(view, s.split('\n\n').map((text) => ({ t: 'p' as const, text })))
}

export function openSyntaxHelp(view: EditorView, focus?: string): void {
  const mask = document.createElement('div')
  mask.className = 'univer-dialog-mask'
  mask.innerHTML = `<div class="univer-dialog" style="height:min(680px,90vh);width:min(900px,95vw)"><div class="univer-dialog-head"><b>語法說明與示範</b><span><button data-k="all">插入完整示範</button><button data-k="close" class="primary">關閉</button></span></div><div class="help-wrap"><nav class="help-nav"></nav><div class="help-main"></div></div></div>`
  document.body.appendChild(mask)
  const nav = mask.querySelector('.help-nav') as HTMLElement
  const main = mask.querySelector('.help-main') as HTMLElement
  const close = () => mask.remove()
  mask.querySelector('[data-k=close]')!.addEventListener('click', close)
  mask.addEventListener('mousedown', (e) => e.target === mask && close())
  mask.querySelector('[data-k=all]')!.addEventListener('click', () => {
    close()
    insertBlocks(view, fullDemoBlocks())
  })
  const show = (d: Demo) => {
    nav.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.id === d.id))
    const sample = d.sample()
    main.innerHTML = `<h3>${esc(d.title)}</h3><ul>${d.intro.map((x) => `<li>${esc(x)}</li>`).join('')}</ul><div class="help-sample-head"><b>範例</b><span><button data-k="ins">插入到文件</button><button data-k="copy">複製</button></span></div><pre class="help-sample">${esc(d.lang === 'univer' ? sample.slice(0, 400) + (sample.length > 400 ? ' …（JSON 較長，插入後即是完整表格）' : '') : sample)}</pre>`
    main.querySelector('[data-k=ins]')!.addEventListener('click', () => {
      close()
      insertDemo(view, d)
    })
    main.querySelector('[data-k=copy]')!.addEventListener('click', () => void navigator.clipboard?.writeText(sample).catch(() => undefined))
  }
  for (const d of DEMOS) {
    const b = document.createElement('button')
    b.dataset.id = d.id
    b.textContent = d.title
    b.addEventListener('click', () => show(d))
    nav.appendChild(b)
  }
  show(DEMOS.find((d) => d.id === focus || d.lang === focus) ?? DEMOS[0])
}
