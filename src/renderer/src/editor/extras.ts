/**
 * 編輯器內的 YAML front matter、腳註與 [TOC]。
 * 三者在 mdast 裡都不是 Milkdown 預設認得的節點：
 *   - front matter 若不處理，`---` 會被當成分隔線 / setext 標題，存檔時內容會被改壞
 *   - 腳註 remark-gfm 會解析成 footnoteReference / footnoteDefinition，預設沒有對應的 schema
 *   - `[TOC]` 預設是普通文字，序列化時還會被跳脫成 `\[TOC]`
 * 這裡用自訂節點讓它們可以原樣往返（Markdown → 編輯器 → Markdown）。
 * 節點名稱都加上 inkwell 前綴，避免與未來預設 preset 的同名節點衝突。
 */
import { serializerCtx } from '@milkdown/kit/core'
import { $inputRule, $node, $prose, $remark, $view } from '@milkdown/kit/utils'
import { InputRule } from '@milkdown/kit/prose/inputrules'
import { Plugin, PluginKey, TextSelection } from '@milkdown/kit/prose/state'
import { Mapping } from '@milkdown/kit/prose/transform'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import type { EditorView } from '@milkdown/kit/prose/view'
import { calcTransform, calloutTransform, bilingualTransform, CALLOUT_TYPES } from '@/lib/mdTransforms'
import { sortOrder } from '@/lib/tableSort'
import { parseFrontMatter, toggleBool } from '@/lib/frontMatter'
import { collectVars, evaluate, formatNumber } from '@/lib/calc'
import { inlineExtTransform, extKind, EMOJI } from '@/lib/inlineExt'
import remarkFrontmatter from 'remark-frontmatter'
import { renderMermaid } from '@/lib/mermaid'
import { mountUniver, type UniverHandle } from '@/lib/univerSheet'
import { gridToUniver, univerToGrid, type Grid } from '@/lib/sheetGrid'
import { editGridDialog } from '@/lib/univerDialog'
import { sourceBox } from '@/lib/inputBox'
import { parseBindings, evalBinding, type TableRef } from '@/lib/bindings'
import { parseChartSpec, buildChartSvg } from '@/lib/chart'
import { demoFor } from '@/lib/demos'
import { buildSonify, midiToAbc, parseSonifySpec } from '@/lib/sonify'
import { blockTools, getHide, setHide, type HideState } from './blockTools'
import { showProvenance } from './depGraph'
import { parseCaption, numberCaptions, labelMap, XREF_RE, type Caption } from '@/lib/captions'
import { tableToGrid, gridToTable, univerKey, univerEls, univerEpoch, listTables, tableGridOf } from './docTables'
import { findLineForLabel } from '@/lib/mermaidJump'
import { mathHoverPlugin } from './mathUi'
import { firstUnexplained, jumpyBlocks, type BlockInfo } from '@/lib/readerLens'
import { runUiPlugin } from './runUi'
import { tableUiPlugin } from './tableUi'
import { tableFxPlugin, flashAfterUniverEdit } from './tableFx'
import { musicPlugin } from './musicUi'
import { copyElementPng } from '@/lib/copyPng'
import { tr, trf } from '@/lib/i18n'
import { calloutOverrides } from '@/lib/calloutOverrides'
import { voicePlugin } from './voiceUi'
import { notesMarksPlugin } from './notesUi'
import { normLock, touchesLocked, type Range } from '@/lib/locks'

/* eslint-disable @typescript-eslint/no-explicit-any */

/* ------------------------------ YAML front matter ------------------------------ */

export const frontMatterRemark = $remark('inkwellFrontmatter', () => remarkFrontmatter as any, ['yaml'] as never)

export const frontMatterNode = $node('inkwell_front_matter', () => ({
  group: 'block',
  content: 'text*',
  marks: '',
  code: true,
  defining: true,
  isolating: true,
  parseDOM: [{ tag: 'pre[data-front-matter]', preserveWhitespace: 'full' as const }],
  toDOM: () => ['pre', { 'data-front-matter': '', class: 'front-matter', spellcheck: 'false' }, ['code', 0]] as any,
  parseMarkdown: {
    match: (n: any) => n.type === 'yaml',
    runner: (state: any, node: any, type: any) => {
      state.openNode(type)
      if (node.value) state.addText(node.value)
      state.closeNode()
    }
  },
  toMarkdown: {
    match: (n: any) => n.type.name === 'inkwell_front_matter',
    runner: (state: any, node: any) => {
      state.addNode('yaml', undefined, node.textContent)
    }
  }
}))

/* ------------------------------ 腳註 ------------------------------ */

export const footnoteRefNode = $node('inkwell_fnref', () => ({
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  attrs: { label: { default: '' } },
  parseDOM: [
    { tag: 'sup[data-fn-ref]', getAttrs: (d: any) => ({ label: (d as HTMLElement).dataset.label || '' }) }
  ],
  toDOM: (n: any) =>
    ['sup', { class: 'fn-ref', 'data-fn-ref': '', 'data-label': n.attrs.label }, String(n.attrs.label)] as any,
  parseMarkdown: {
    match: (n: any) => n.type === 'inkwellFnRef',
    runner: (state: any, node: any, type: any) => {
      state.addNode(type, { label: String(node.label ?? node.identifier ?? '') })
    }
  },
  toMarkdown: {
    match: (n: any) => n.type.name === 'inkwell_fnref',
    runner: (state: any, node: any) => {
      state.addNode('footnoteReference', undefined, undefined, {
        identifier: node.attrs.label,
        label: node.attrs.label
      })
    }
  }
}))

export const footnoteDefNode = $node('inkwell_fndef', () => ({
  group: 'block',
  content: 'block+',
  defining: true,
  isolating: true,
  attrs: { label: { default: '' } },
  parseDOM: [
    { tag: 'div[data-fn-def]', getAttrs: (d: any) => ({ label: (d as HTMLElement).dataset.label || '' }) }
  ],
  toDOM: (n: any) =>
    [
      'div',
      { class: 'fn-def', 'data-fn-def': '', 'data-label': n.attrs.label },
      ['span', { class: 'fn-label', contenteditable: 'false' }, String(n.attrs.label)],
      ['div', { class: 'fn-body' }, 0]
    ] as any,
  parseMarkdown: {
    match: (n: any) => n.type === 'inkwellFnDef',
    runner: (state: any, node: any, type: any) => {
      state.openNode(type, { label: String(node.label ?? node.identifier ?? '') })
      // 空的定義在 .md 裡以零寬空格佔位（見 toMarkdown）；讀回來時還原成空段落
      const kids: any[] = node.children ?? []
      const placeholder = kids.length === 1 && kids[0].type === 'paragraph' && kids[0].children?.length === 1 && kids[0].children[0].type === 'text' && kids[0].children[0].value === '\u200b'
      if (placeholder || kids.length === 0) {
        state.openNode(type.schema.nodes.paragraph)
        state.closeNode()
      } else state.next(kids)
      state.closeNode()
    }
  },
  toMarkdown: {
    match: (n: any) => n.type.name === 'inkwell_fndef',
    runner: (state: any, node: any) => {
      state.openNode('footnoteDefinition', undefined, { identifier: node.attrs.label, label: node.attrs.label })
      // 空定義寫成 `[^1]:` 時 remark 不認得它，連帶引用也會被當成純文字；用零寬空格佔位讓它切到源碼再切回來仍是腳註
      const first = node.childCount === 1 ? node.firstChild : null
      if (first && first.type.name === 'paragraph' && first.childCount === 0) {
        state.openNode('paragraph')
        state.addNode('text', undefined, '\u200b')
        state.closeNode()
      } else state.next(node.content)
      state.closeNode()
    }
  }
}))

/** 輸入 [^名稱] 時自動變成腳註引用 */
export const footnoteInputRule = $inputRule(
  (ctx) =>
    new InputRule(/\[\^([^\]\s]{1,30})\]$/, (state, match, start, end) => {
      const type = footnoteRefNode.type(ctx)
      return state.tr.replaceWith(start, end, type.create({ label: match[1] }))
    })
)

/**
 * 沒有對應定義的 `[^名稱]` 會被 remark 當成普通文字，切到源碼再切回來就「變回文字」。
 * 這裡在解析後把它們補回腳註引用節點，所以不論有沒有定義都能來回切換。
 */
export const footnoteTextRemark = $remark('inkwellFootnoteText', () => () => (tree: any) => {
  const RE = /\[\^([^\]\s]{1,30})\]/g
  const walk = (node: any) => {
    if (!node || !Array.isArray(node.children)) return
    if (node.type === 'code' || node.type === 'inlineCode') return
    const out: any[] = []
    for (const ch of node.children) {
      if (ch.type === 'text' && typeof ch.value === 'string' && ch.value.includes('[^')) {
        let last = 0
        let m: RegExpExecArray | null
        RE.lastIndex = 0
        while ((m = RE.exec(ch.value))) {
          if (m.index > last) out.push({ type: 'text', value: ch.value.slice(last, m.index) })
          out.push({ type: 'inkwellFnRef', identifier: m[1], label: m[1] })
          last = m.index + m[0].length
        }
        if (last === 0) out.push(ch)
        else if (last < ch.value.length) out.push({ type: 'text', value: ch.value.slice(last) })
      } else {
        walk(ch)
        out.push(ch)
      }
    }
    node.children = out
  }
  // 先把「段落開頭是 [^名稱]:」的文字補回腳註定義：空定義（[^1]:）或內容被零寬空格撐在下一行時，
  // remark 不會把它當定義，整段就變成普通文字；這裡不管 remark 認不認得都救回來。
  const DEF = /^\[\^([^\]\s]{1,30})\]:[ \t\u200b]*/
  const blank = (n: any) =>
    n?.type === 'paragraph' && (n.children ?? []).every((c: any) => c.type === 'text' && /^[\s\u200b]*$/.test(String(c.value ?? '')))
  if (Array.isArray(tree.children)) {
    const out: any[] = []
    const kids: any[] = tree.children
    for (let i = 0; i < kids.length; i++) {
      const n = kids[i]
      const first = n?.type === 'paragraph' ? n.children?.[0] : null
      const m = first && first.type === 'text' && typeof first.value === 'string' ? DEF.exec(first.value) : null
      if (!m) {
        out.push(n)
        continue
      }
      const rest = first.value.slice(m[0].length)
      const body = [...(rest ? [{ type: 'text', value: rest }] : []), ...n.children.slice(1)]
      const content = body.length ? [{ type: 'paragraph', children: body }] : []
      if (!body.length && blank(kids[i + 1])) i++ // 零寬空格落在下一段：一起吃掉
      out.push({ type: 'inkwellFnDef', identifier: m[1], label: m[1], children: content })
    }
    tree.children = out
  }
  walk(tree)
  // Milkdown 的 gfm 預設自帶 footnote_reference／footnote_definition 節點（沒有我們的樣式與編輯行為），
  // 而且比自訂節點先被匹配，切回渲染模式時腳註就變成那種「純文字的 1」。
  // 這裡把剩下的標準腳註節點改成專屬類型名，確保一律由 inkwell_fnref／inkwell_fndef 接手。
  const rename = (node: any) => {
    if (!node || typeof node !== 'object') return
    if (node.type === 'footnoteReference') node.type = 'inkwellFnRef'
    else if (node.type === 'footnoteDefinition') node.type = 'inkwellFnDef'
    if (Array.isArray(node.children)) node.children.forEach(rename)
  }
  rename(tree)
})

export interface FootnoteInfo {
  label: string
  /** 定義內容的純文字（可能是空的） */
  text: string
  /** 全文有幾處引用 */
  refs: number
}

/** 列出全文的腳註（依定義出現順序），含被引用次數；只有引用沒有定義的也列出 */
export function listFootnotes(view: EditorView): FootnoteInfo[] {
  const map = new Map<string, FootnoteInfo>()
  view.state.doc.descendants((n: any) => {
    if (n.type.name === 'inkwell_fndef') {
      const k = String(n.attrs.label)
      const cur = map.get(k)
      if (cur) cur.text = n.textContent
      else map.set(k, { label: k, text: n.textContent, refs: 0 })
      return false
    }
    if (n.type.name === 'inkwell_fnref') {
      const k = String(n.attrs.label)
      const cur = map.get(k)
      if (cur) cur.refs++
      else map.set(k, { label: k, text: '', refs: 1 })
    }
    return true
  })
  return [...map.values()]
}

export const validFootnoteLabel = (s: string): boolean => /^[^\]\s[]{1,30}$/.test(s) && !s.includes('^')

/** 下一個沒被用過的數字編號 */
export function nextFootnoteLabel(view: EditorView): string {
  const used = new Set(listFootnotes(view).map((f) => f.label))
  let i = 1
  while (used.has(String(i))) i++
  return String(i)
}

/**
 * 在游標處插入腳註引用。
 * - 標籤已經有定義：只插入引用（同一個腳註可以被多處引用，像 Word 的交叉引用）。
 * - 標籤沒有定義：同時在文末補上定義並把游標移進去。
 * 不給標籤就用下一個空的數字。
 */
export function insertFootnote(view: EditorView, wanted?: string): boolean {
  const { state } = view
  const ref = state.schema.nodes.inkwell_fnref
  const def = state.schema.nodes.inkwell_fndef
  const para = state.schema.nodes.paragraph
  if (!ref || !def || !para) return false
  const label = wanted && wanted.trim() ? wanted.trim() : nextFootnoteLabel(view)
  if (!validFootnoteLabel(label)) return false
  let hasDef = false
  state.doc.descendants((n) => {
    if (n.type === def && String(n.attrs.label) === label) hasDef = true
    return !hasDef
  })
  let tr = state.tr.replaceSelectionWith(ref.create({ label }), false)
  if (!hasDef) {
    const end = tr.doc.content.size
    tr = tr.insert(end, def.create({ label }, para.create()))
    // 定義內第一個段落的起點：文末 - 定義結尾(1) - 段落結尾(1)
    const $pos = tr.doc.resolve(tr.doc.content.size - 2)
    tr = tr.setSelection((state.selection.constructor as any).near($pos))
  }
  view.dispatch(tr.scrollIntoView())
  view.focus()
  return true
}

/** 把腳註改名（所有引用與定義一起改）；新名稱已存在或不合法回傳 false。一般 transaction，可復原。 */
export function renameFootnote(view: EditorView, from: string, to: string): boolean {
  const next = to.trim()
  if (!validFootnoteLabel(next) || next === from) return false
  if (listFootnotes(view).some((f) => f.label === next)) return false
  let tr = view.state.tr
  let hit = false
  view.state.doc.descendants((n: any, pos: number) => {
    if ((n.type.name === 'inkwell_fnref' || n.type.name === 'inkwell_fndef') && String(n.attrs.label) === from) {
      tr = tr.setNodeMarkup(pos, undefined, { ...n.attrs, label: next })
      hit = true
    }
    return n.type.name !== 'inkwell_fnref'
  })
  if (!hit) return false
  view.dispatch(tr)
  return true
}

/** 點引用跳到定義，點定義的編號跳回第一個引用；找不到回傳 false。 */
export function jumpFootnote(view: EditorView, from: HTMLElement): boolean {
  const root = view.dom as HTMLElement
  const refEl = from.closest('.fn-ref') as HTMLElement | null
  const defEl = from.closest('.fn-label') as HTMLElement | null
  let target: HTMLElement | null = null
  if (refEl) {
    target = Array.from(root.querySelectorAll<HTMLElement>('.fn-def')).find((d) => d.dataset.label === refEl.dataset.label) ?? null
  } else if (defEl) {
    const label = (defEl.closest('.fn-def') as HTMLElement | null)?.dataset.label
    target = Array.from(root.querySelectorAll<HTMLElement>('.fn-ref')).find((d) => d.dataset.label === label) ?? null
  }
  if (!target) return false
  target.scrollIntoView({ block: 'center', behavior: 'smooth' })
  target.classList.remove('fn-flash')
  void target.offsetWidth
  target.classList.add('fn-flash')
  return true
}

/* ------------------------------ [TOC] ------------------------------ */

/** 把整段只有 [TOC] 的段落換成 tocMarker，序列化時再以原始 HTML 節點輸出 `[TOC]`（避免被跳脫）。 */
export const tocRemark = $remark('inkwellToc', () => () => (tree: any) => {
  if (!tree || !Array.isArray(tree.children)) return
  tree.children = tree.children.map((n: any) =>
    n.type === 'paragraph' &&
    n.children?.length === 1 &&
    n.children[0].type === 'text' &&
    /^\[(toc|TOC)\]$/.test(String(n.children[0].value).trim())
      ? { type: 'tocMarker' }
      : n
  )
})

export const tocNode = $node('inkwell_toc', () => ({
  group: 'block',
  atom: true,
  selectable: true,
  parseDOM: [{ tag: 'div[data-toc]' }],
  toDOM: () => ['div', { 'data-toc': '', class: 'md-toc' }] as any,
  parseMarkdown: {
    match: (n: any) => n.type === 'tocMarker',
    runner: (state: any, _node: any, type: any) => {
      state.addNode(type)
    }
  },
  toMarkdown: {
    match: (n: any) => n.type.name === 'inkwell_toc',
    runner: (state: any) => {
      state.addNode('html', undefined, '[TOC]')
    }
  }
}))

const TOC_MAX_DOC = 400_000
interface TocEntry {
  dom: HTMLElement
  render(): void
}
const tocViews = new Set<TocEntry>()

function renderToc(dom: HTMLElement, view: EditorView): void {
  dom.textContent = ''
  const title = document.createElement('div')
  title.className = 'md-toc-title'
  title.textContent = '目錄'
  dom.appendChild(title)
  if (view.state.doc.content.size > TOC_MAX_DOC) {
    const p = document.createElement('div')
    p.className = 'md-toc-empty'
    p.textContent = '文件過大，目錄已停用'
    dom.appendChild(p)
    return
  }
  const items: { level: number; text: string; pos: number }[] = []
  view.state.doc.descendants((n, pos) => {
    if (n.type.name === 'heading') {
      const text = n.textContent.trim()
      if (text) items.push({ level: n.attrs.level as number, text, pos })
      return false
    }
    return true
  })
  if (!items.length) {
    const p = document.createElement('div')
    p.className = 'md-toc-empty'
    p.textContent = '尚無標題'
    dom.appendChild(p)
    return
  }
  const min = Math.min(...items.map((i) => i.level))
  for (const it of items) {
    const a = document.createElement('a')
    a.className = 'md-toc-item'
    a.style.paddingLeft = `${(it.level - min) * 16}px`
    a.dataset.pos = String(it.pos)
    a.textContent = it.text
    dom.appendChild(a)
  }
}

export const tocView = $view(tocNode, () => (_node: any, view: EditorView) => {
  const dom = document.createElement('div')
  dom.className = 'md-toc'
  dom.contentEditable = 'false'
  const entry: TocEntry = { dom, render: () => renderToc(dom, view) }
  dom.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest('a.md-toc-item') as HTMLElement | null
    if (!a) return
    e.preventDefault()
    const el = view.nodeDOM(Number(a.dataset.pos)) as HTMLElement | null
    el?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  })
  tocViews.add(entry)
  entry.render()
  return {
    dom,
    ignoreMutation: () => true,
    stopEvent: (e: Event) => e.type === 'mousedown' && !!(e.target as HTMLElement).closest('a.md-toc-item'),
    destroy: () => {
      tocViews.delete(entry)
    }
  }
})

/** 文件變動後（防抖）重畫所有目錄 */
export const tocRefreshPlugin = $prose(() => {
  let timer = 0
  return new Plugin({
    key: new PluginKey('inkwell-toc-refresh'),
    view: () => ({
      update(view, prev) {
        if (prev.doc === view.state.doc || tocViews.size === 0) return
        window.clearTimeout(timer)
        timer = window.setTimeout(() => tocViews.forEach((t) => t.render()), 250)
      },
      destroy() {
        window.clearTimeout(timer)
      }
    })
  })
})

/** 插入 YAML front matter（已存在則回傳 false）；游標放進去。 */
export function insertFrontMatter(view: EditorView): boolean {
  const { state } = view
  const type = state.schema.nodes.inkwell_front_matter
  if (!type) return false
  if (state.doc.firstChild?.type === type) return false
  const node = type.create(null, state.schema.text('title: \ntags: []'))
  let tr = state.tr.insert(0, node)
  tr = tr.setSelection((state.selection.constructor as any).near(tr.doc.resolve(1 + 'title: '.length))).scrollIntoView()
  view.dispatch(tr)
  view.focus()
  return true
}


/* ------------------------------ 提示框 / 算式 / 雙語（mdast 轉換） ------------------------------ */

export const calloutRemark = $remark('inkwellCallout', () => () => (tree: any) => void calloutTransform(tree))
export const inlineExtRemark = $remark('inkwellInlineExt', () => () => (tree: any) => void inlineExtTransform(tree))

/** 螢光標記／上標／下標／表情：只加裝飾（上樣式、表情後面補圖示），文件內容不變。 */
export const inlineExtPlugin = $prose(() => {
  const key = new PluginKey('inkwell-inline-ext')
  let timer = 0
  const compute = (doc: any): DecorationSet => {
    if (doc.content.size > CALC_MAX_DOC) return DecorationSet.empty
    const decos: Decoration[] = []
    doc.descendants((n: any, pos: number) => {
      if (n.type.name !== 'html') return true
      const v = String(n.attrs.value)
      const k = extKind(v)
      if (!k) return false
      decos.push(Decoration.node(pos, pos + n.nodeSize, { class: `md-ext md-${k}` }))
      if (k === 'emoji') {
        const ch = EMOJI[v.slice(1, -1)]
        decos.push(Decoration.widget(pos + n.nodeSize, () => {
          const el = document.createElement('span')
          el.className = 'md-emoji'
          el.textContent = ch
          return el
        }, { side: 1, key: `emoji-${pos}-${ch}` }))
      }
      return false
    })
    return DecorationSet.create(doc, decos)
  }
  return new Plugin({
    key,
    state: {
      init: (_c, state) => compute(state.doc),
      apply(tr, old) {
        const meta = tr.getMeta(key)
        if (meta) return meta as DecorationSet
        return tr.docChanged ? old.map(tr.mapping, tr.doc) : old
      }
    },
    props: { decorations: (state) => key.getState(state) },
    view: () => ({
      update(view, prev) {
        if (prev.doc === view.state.doc) return
        window.clearTimeout(timer)
        timer = window.setTimeout(() => {
          try { view.dispatch(view.state.tr.setMeta(key, compute(view.state.doc)).setMeta('addToHistory', false)) } catch { /* 視圖已銷毀 */ }
        }, 400)
      },
      destroy: () => window.clearTimeout(timer)
    })
  })
})

export const calcRemark = $remark('inkwellCalc', () => () => (tree: any) => void calcTransform(tree))
export const bilingualRemark = $remark('inkwellBilingual', () => () => (tree: any) => void bilingualTransform(tree))

/* ------------------------------ 雙語對照 ------------------------------ */

export const biColNode = $node('inkwell_bi_col', () => ({
  group: 'inkwell_bi',
  content: 'block+',
  isolating: true,
  defining: true,
  parseDOM: [{ tag: 'div.bi-col' }],
  toDOM: () => ['div', { class: 'bi-col' }, 0] as any,
  parseMarkdown: {
    match: (n: any) => n.type === 'bilingualCol',
    runner: (state: any, node: any, type: any) => {
      state.openNode(type).next(node.children).closeNode()
    }
  },
  toMarkdown: {
    match: (n: any) => n.type.name === 'inkwell_bi_col',
    runner: (state: any, node: any) => {
      state.next(node.content)
    }
  }
}))

export const biBlockNode = $node('inkwell_bilingual', () => ({
  group: 'block',
  content: 'inkwell_bi_col inkwell_bi_col',
  isolating: true,
  defining: true,
  parseDOM: [{ tag: 'div.bilingual' }],
  toDOM: () => ['div', { class: 'bilingual' }, 0] as any,
  parseMarkdown: {
    match: (n: any) => n.type === 'bilingualBlock',
    runner: (state: any, node: any, type: any) => {
      state.openNode(type).next(node.children).closeNode()
    }
  },
  toMarkdown: {
    match: (n: any) => n.type.name === 'inkwell_bilingual',
    runner: (state: any, node: any) => {
      state.addNode('html', undefined, ':::bilingual')
      node.forEach((col: any, _o: number, i: number) => {
        if (i === 1) state.addNode('thematicBreak')
        state.next(col.content)
      })
      state.addNode('html', undefined, ':::')
    }
  }
}))

export const BILINGUAL_SNIPPET = ':::bilingual\n\n原文\n\n---\n\n譯文\n\n:::'

/* ------------------------------ 提示框裝飾（只加 class，不動文件） ------------------------------ */

const CALLOUT_LABEL: Record<string, string> = {
  note: '備註', tip: '提醒', important: '重點', warning: '警告', caution: '注意',
  info: '資訊', danger: '危險', success: '成功', question: '疑問', summary: '總結', quote: '引言'
}
const CALLOUT_ICON: Record<string, string> = {
  note: '📝', tip: '💡', important: '📌', warning: '⚠️', caution: '⚠️', info: 'ℹ️', danger: '⛔', success: '✅', question: '❓', summary: '📋', quote: '❝'
}

/**
 * 插入提示框，或（游標已在提示框內時）改變它的類型。
 * 結構固定為：引用塊 ＞ 〔標籤段落（只含 [!TYPE]）〕＋〔內文段落〕，游標落在內文段落。
 * 這樣輸入的文字不會跑到 [!TYPE] 前面，也不會被黏在標籤後面，存成 Markdown 是
 * `> [!TYPE]` / `>` / `> 內文`，切到源碼再切回來不會變形。
 */
export function insertCallout(view: EditorView, type: string): boolean {
  const { state } = view
  const { schema, selection } = state
  const bq = schema.nodes.blockquote
  const para = schema.nodes.paragraph
  const html = schema.nodes.html
  if (!bq || !para || !html) return false
  const value = `[!${type.toUpperCase()}]`
  const $from = selection.$from

  // 已在提示框內：只換類型
  for (let d = $from.depth; d > 0; d--) {
    const n = $from.node(d)
    if (n.type !== bq) continue
    const label = n.firstChild
    const atom = label?.firstChild
    if (label?.type === para && atom?.type === html && CALLOUT_RE.test(String(atom.attrs.value))) {
      const pos = $from.start(d) + 1 // 標籤段落內第一個節點
      view.dispatch(state.tr.setNodeMarkup(pos, undefined, { ...atom.attrs, value }))
      view.focus()
      return true
    }
    break
  }

  // 有選取內容：把選取涉及的最外層區塊整個包進提示框
  if (!selection.empty && $from.depth >= 1) {
    const start = $from.before(1)
    const end = selection.$to.after(1)
    const blocks: any[] = []
    state.doc.nodesBetween(start, end, (n, pos) => {
      if (pos >= start && pos < end && n.isBlock) { blocks.push(n); return false }
      return false
    })
    const inner = blocks.filter((b) => b.type.name !== 'inkwell_front_matter')
    if (inner.length && inner.length === blocks.length) {
      const wrapped = bq.create(null, [para.create(null, html.create({ value })), ...inner])
      const tr2 = state.tr.replaceWith(start, end, wrapped)
      tr2.setSelection(TextSelection.near(tr2.doc.resolve(start + 1 + wrapped.firstChild!.nodeSize + 1))).scrollIntoView()
      view.dispatch(tr2)
      view.focus()
      return true
    }
  }

  const callout = bq.create(null, [para.create(null, html.create({ value })), para.create()])
  const parent = $from.parent
  let tr = state.tr
  let at: number
  if (parent.type === para && parent.content.size === 0 && $from.depth >= 1) {
    // 目前是空段落：直接換成提示框
    const from = $from.before()
    tr = tr.replaceWith(from, $from.after(), callout)
    at = from
  } else {
    // 否則插在目前最外層區塊的後面（不切開正在編輯的段落）
    const after = $from.after(1)
    tr = tr.insert(after, callout)
    at = after
  }
  // 內文段落的起點 = 引用塊起點 + 1（進入引用塊）+ 標籤段落大小 + 1（進入內文段落）
  const labelSize = callout.firstChild!.nodeSize
  const inner = at + 1 + labelSize + 1
  tr = tr.setSelection(TextSelection.near(tr.doc.resolve(inner))).scrollIntoView()
  view.dispatch(tr)
  view.focus()
  return true
}

/** 移除最前面的 YAML 前置資料；沒有就回傳 false。可用復原找回。 */
export function removeFrontMatter(view: EditorView): boolean {
  const first = view.state.doc.firstChild
  if (!first || first.type.name !== 'inkwell_front_matter') return false
  view.dispatch(view.state.tr.delete(0, first.nodeSize).scrollIntoView())
  view.focus()
  return true
}
const CALLOUT_RE = new RegExp(`^\\[!(${CALLOUT_TYPES.join('|')})\\]$`, 'i')

export const calloutPlugin = $prose(() => {
  const key = new PluginKey('inkwell-callout')
  return new Plugin({
    key,
    state: {
      init: (_c, state) => build(state.doc),
      apply: (t, old) => (t.docChanged || t.getMeta('fw-callout-refresh') ? build(t.doc) : old)
    },
    props: { decorations: (state) => key.getState(state) },
    view(v) {
      const f = () => { if (!v.isDestroyed) v.dispatch(v.state.tr.setMeta('fw-callout-refresh', true)) }
      window.addEventListener('fw-callout-refresh', f)
      return { destroy: () => window.removeEventListener('fw-callout-refresh', f) }
    }
  })
  function build(doc: any): DecorationSet {
    const decos: Decoration[] = []
    doc.descendants((node: any, pos: number) => {
      if (node.type.name !== 'blockquote') return true
      const para = node.firstChild
      const atom = para?.firstChild
      if (para?.type.name === 'paragraph' && atom?.type.name === 'html' && CALLOUT_RE.test(String(atom.attrs.value))) {
        const type = String(atom.attrs.value).slice(2, -1).toLowerCase()
        decos.push(
          Decoration.node(pos, pos + node.nodeSize, {
            class: `glass-callout callout-${type}`,
            'data-callout-label': calloutOverrides.names[type] || tr(CALLOUT_LABEL[type] || type),
            'data-callout-icon': calloutOverrides.icons[type] || CALLOUT_ICON[type] || '💬'
          })
        )
        decos.push(Decoration.node(pos + 1 + 1, pos + 1 + 1 + atom.nodeSize, { class: 'callout-tag' }))
        // 類型標題用真正的 DOM 元素畫在框內最上面（偽元素會被別的 blockquote 規則影響，之前因此縮成一條線）
        const icon = calloutOverrides.icons[type] || CALLOUT_ICON[type] || '💬'
        const label = calloutOverrides.names[type] || tr(CALLOUT_LABEL[type] || type)
        decos.push(
          Decoration.widget(
            pos + 1,
            () => {
              const h = document.createElement('div')
              h.className = 'callout-head'
              h.contentEditable = 'false'
              const i = document.createElement('span')
              i.className = 'callout-icon'
              i.textContent = icon
              const t = document.createElement('span')
              t.className = 'callout-label'
              t.textContent = label
              h.append(i, t)
              return h
            },
            { side: -1, key: `callout-head-${type}-${icon}-${label}`, ignoreSelection: true }
          )
        )
      }
      return false
    })
    return DecorationSet.create(doc, decos)
  }
})

/* ------------------------------ 行內算式 {{a * b}}（只顯示結果，不寫進檔案） ------------------------------ */

const CALC_MAX_DOC = 300_000

export const calcPlugin = $prose(() => {
  const key = new PluginKey('inkwell-calc')
  let timer = 0
  const compute = (doc: any): DecorationSet => {
    if (doc.content.size > CALC_MAX_DOC) return DecorationSet.empty
    const lines: string[] = []
    doc.descendants((n: any) => {
      if (n.type.name === 'paragraph') lines.push(n.textContent)
      return true
    })
    const vars = collectVars(lines)
    const decos: Decoration[] = []
    doc.descendants((n: any, pos: number) => {
      const expr =
        n.type.name === 'html' && /^\{\{[^{}]+\}\}$/.test(String(n.attrs.value))
          ? String(n.attrs.value).slice(2, -2)
          : null
      if (expr == null) return true
      const v = evaluate(expr, vars)
      if (v == null) return false
      decos.push(
        Decoration.widget(
          pos + n.nodeSize,
          () => {
            const el = document.createElement('span')
            el.className = 'calc-result'
            el.textContent = `= ${formatNumber(v)}`
            return el
          },
          { side: 1, key: `calc-${pos}-${v}` }
        )
      )
      return false
    })
    return DecorationSet.create(doc, decos)
  }
  return new Plugin({
    key,
    state: {
      init: (_c, state) => compute(state.doc),
      apply(tr, old) {
        const meta = tr.getMeta(key)
        if (meta) return meta as DecorationSet
        return tr.docChanged ? old.map(tr.mapping, tr.doc) : old
      }
    },
    props: { decorations: (state) => key.getState(state) },
    view: () => ({
      update(view, prev) {
        if (prev.doc === view.state.doc) return
        window.clearTimeout(timer)
        timer = window.setTimeout(() => {
          if (view.isDestroyed) return
          try {
            view.dispatch(view.state.tr.setMeta(key, compute(view.state.doc)).setMeta('addToHistory', false))
          } catch {
            /* 編輯器正在銷毀（上下文已釋放） */
          }
        }, 400)
      },
      destroy: () => window.clearTimeout(timer)
    })
  })
})

/* ------------------------------ 腳註懸浮預覽 ------------------------------ */

export const footnoteTipPlugin = $prose(() => {
  let tip: HTMLElement | null = null
  const hide = () => {
    tip?.remove()
    tip = null
  }
  return new Plugin({
    key: new PluginKey('inkwell-fn-tip'),
    props: {
      handleDOMEvents: {
        mouseover(view, e) {
          const el = (e.target as HTMLElement)?.closest?.('.fn-ref') as HTMLElement | null
          if (!el) return false
          const label = el.dataset.label
          let text = ''
          view.state.doc.descendants((n: any) => {
            if (n.type.name === 'inkwell_fndef' && String(n.attrs.label) === label) {
              text = n.textContent
              return false
            }
            return true
          })
          if (!text) return false
          hide()
          tip = document.createElement('div')
          tip.className = 'fn-tip'
          tip.textContent = text.length > 240 ? text.slice(0, 240) + '…' : text
          document.body.appendChild(tip)
          const r = el.getBoundingClientRect()
          tip.style.left = `${Math.min(r.left, window.innerWidth - 320)}px`
          tip.style.top = `${r.bottom + 6}px`
          return false
        },
        mouseout(_v, e) {
          if ((e.target as HTMLElement)?.closest?.('.fn-ref')) hide()
          return false
        }
      }
    },
    view: () => ({ destroy: hide })
  })
})

/* ------------------------------ 任務跳轉 / 表格排序（都是一般 transaction，可復原） ------------------------------ */

export function gotoTask(view: EditorView, text: string): boolean {
  let found = -1
  view.state.doc.descendants((n: any, pos: number) => {
    if (found >= 0) return false
    if (n.type.name === 'list_item' && n.attrs.checked != null && n.textContent.trim() === text.trim()) {
      found = pos
      return false
    }
    return true
  })
  if (found < 0) return false
  const sel = (view.state.selection.constructor as any).near(view.state.doc.resolve(found + 2))
  view.dispatch(view.state.tr.setSelection(sel).scrollIntoView())
  view.focus()
  return true
}

/** 依游標所在欄排序表格資料列（表頭不動）。 */
export function sortTable(view: EditorView, dir: 'asc' | 'desc'): boolean {
  const { $from } = view.state.selection
  let tableDepth = -1
  let col = 0
  for (let d = $from.depth; d > 0; d--) {
    const n = $from.node(d)
    if (/^table_(cell|header)$/.test(n.type.name)) col = $from.index(d - 1)
    if (n.type.name === 'table') {
      tableDepth = d
      break
    }
  }
  if (tableDepth < 0) return false
  const table = $from.node(tableDepth)
  const pos = $from.before(tableDepth)
  if (table.childCount < 3) return false
  const rows: any[] = []
  for (let i = 1; i < table.childCount; i++) rows.push(table.child(i))
  const keys = rows.map((r) => (r.maybeChild(col)?.textContent ?? '').trim())
  const order = sortOrder(keys, dir)
  if (order.every((v, i) => v === i)) return true
  const next = table.type.create(table.attrs, [table.child(0), ...order.map((i) => rows[i])], table.marks)
  view.dispatch(view.state.tr.replaceWith(pos, pos + table.nodeSize, next).scrollIntoView())
  view.focus()
  return true
}

/** 在文件裡找第一處包含 text 的文字並選取（用來從診斷結果、朗讀跳到對應位置）。 */
export function gotoText(view: EditorView, text: string, from = 0): boolean {
  const needle = text.trim()
  if (!needle) return false
  const key = needle.length > 80 ? needle.slice(0, 80) : needle
  const hits: { from: number; to: number }[] = []
  view.state.doc.descendants((node: any, pos: number) => {
    if (!node.isTextblock) return true
    let str = ''
    const map: number[] = []
    node.forEach((child: any, offset: number) => {
      if (child.isText) {
        for (let i = 0; i < child.text.length; i++) map.push(pos + 1 + offset + i)
        str += child.text
      } else {
        map.push(pos + 1 + offset)
        str += '\ufffc'
      }
    })
    let at = str.indexOf(key)
    while (at >= 0) {
      if (pos + 1 + at >= from) hits.push({ from: map[at], to: (map[at + key.length - 1] ?? map[at]) + 1 })
      at = str.indexOf(key, at + 1)
    }
    return false
  })
  if (!hits.length) return false
  // 重複點同一項時，若目前選取正好是某一處，就換到下一處（循環），避免「點了沒反應」
  const cur = view.state.selection
  const k = hits.findIndex((x) => x.from === cur.from && x.to === cur.to)
  const h = hits[k >= 0 ? (k + 1) % hits.length : 0]
  const TS = (view.state.selection.constructor as any)
  const sel = (TS as any).create ? TS.create(view.state.doc, h.from, h.to) : TS.near(view.state.doc.resolve(h.from))
  view.dispatch(view.state.tr.setSelection(sel).scrollIntoView())
  flashRange(view, h.from, h.to)
  return true
}

/** 把第 index 個任務（文件順序，與 scanTodos 的 index 一致）設為已完成／未完成；用交易修改，可復原。 */
export function setTaskChecked(view: EditorView, index: number, checked: boolean): boolean {
  let i = 0
  let at = -1
  view.state.doc.descendants((node: any, pos: number) => {
    if (at >= 0) return false
    if (node.type.name === 'list_item' && node.attrs.checked != null) {
      if (i++ === index) at = pos
    }
    return true
  })
  if (at < 0) return false
  const node = view.state.doc.nodeAt(at)!
  view.dispatch(view.state.tr.setNodeMarkup(at, undefined, { ...node.attrs, checked }))
  return true
}

/* ------------------------- 跳轉後的短暫高亮 ------------------------- */

const flashKey = new PluginKey<{ from: number; to: number; n?: number } | null>('inkwell-flash')
let flashSeq = 0
export const flashPlugin = $prose(
  () =>
    new Plugin({
      key: flashKey,
      state: {
        init: (): { from: number; to: number; n?: number } | null => null,
        apply(tr, old) {
          const m = tr.getMeta(flashKey)
          if (m !== undefined) return m
          return old && tr.docChanged ? { from: tr.mapping.map(old.from), to: tr.mapping.map(old.to), n: old.n } : old
        }
      },
      props: {
        decorations(st) {
          const f = flashKey.getState(st)
          if (!f || f.to <= f.from || f.to > st.doc.content.size) return null
          return DecorationSet.create(st.doc, [Decoration.inline(f.from, f.to, { class: (f.n ?? 0) % 2 ? 'flash-hit flash-b' : 'flash-hit', 'data-fl': String(f.n ?? 0) })])
        }
      }
    })
)

let flashTimer = 0
/** 高亮一段範圍約 2.5 秒；範圍落在區塊（如代碼塊）時也一樣用行內高亮。 */
export function flashRange(view: EditorView, from: number, to: number): void {
  const size = view.state.doc.content.size
  from = Math.max(0, Math.min(from, size))
  to = Math.max(from, Math.min(to, size))
  if (to === from) to = Math.min(size, from + 1)
  view.dispatch(view.state.tr.setMeta(flashKey, { from, to, n: ++flashSeq }))
  window.clearTimeout(flashTimer)
  flashTimer = window.setTimeout(() => {
    try {
      if (!(view as any).isDestroyed) view.dispatch(view.state.tr.setMeta(flashKey, null))
    } catch {
      /* 編輯器已關閉 */
    }
  }, 2500)
}

/** 依 gotoBlockOffset 的計數方式列出所有文字區塊（含程式碼區塊與 front matter，標成 skip）。 */
export function blockTexts(view: EditorView): { index: number; text: string; skip: boolean }[] {
  const out: { index: number; text: string; skip: boolean }[] = []
  view.state.doc.descendants((node: any) => {
    if (!node.isTextblock) return true
    out.push({ index: out.length, text: node.textContent, skip: !!node.type.spec.code || node.type.name === 'inkwell_front_matter' })
    return false
  })
  return out
}

/** 跳到第 n 個文字區塊（從 0 起算）內的指定字元偏移並高亮，找不到回傳 false。 */
export function gotoBlockOffset(view: EditorView, blockIndex: number, offset = 0, len = 0): boolean {
  let i = 0
  let found: { pos: number; size: number } | null = null
  view.state.doc.descendants((node: any, pos: number) => {
    if (found) return false
    if (!node.isTextblock) return true
    if (i++ === blockIndex) found = { pos, size: node.content.size }
    return false
  })
  if (!found) return false
  const f = found as { pos: number; size: number }
  const a = f.pos + 1 + Math.min(offset, f.size)
  const b = len > 0 ? Math.min(f.pos + 1 + f.size, a + len) : f.pos + 1 + f.size
  view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(a))).scrollIntoView())
  flashRange(view, a, b)
  view.focus()
  return true
}

/** 從游標所在的段落開始到文末的純文字（每個區塊一行）。 */
export function textFromCaret(view: EditorView): string {
  const { doc, selection } = view.state
  const start = selection.$from.start(Math.min(1, selection.$from.depth)) - (selection.$from.depth ? 1 : 0)
  const parts: string[] = []
  doc.nodesBetween(Math.max(0, start), doc.content.size, (node: any) => {
    if (node.isTextblock) {
      if (node.type.name !== 'inkwell_front_matter' && !node.type.spec.code) parts.push(node.textContent)
      return false
    }
    return true
  })
  return parts.join('\n')
}

/* ------------------------------ 段落權重（只加 class，由 CSS 決定要不要顯示） ------------------------------ */

export const weightPlugin = $prose(() => {
  const key = new PluginKey('inkwell-weight')
  const build = (doc: any): DecorationSet => {
    const lens: number[] = []
    doc.forEach((n: any) => lens.push(n.type.name === 'paragraph' ? n.textContent.length : 0))
    const sorted = lens.filter((n) => n > 0).sort((a, b) => a - b)
    if (sorted.length < 4) return DecorationSet.empty
    const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]
    const cuts = [q(0.2), q(0.4), q(0.6), q(0.8)]
    const decos: Decoration[] = []
    let pos = 0
    doc.forEach((n: any, _o: number, i: number) => {
      const len = lens[i]
      if (len > 0) {
        const w = 1 + cuts.filter((c) => len > c).length // 1..5
        decos.push(Decoration.node(pos, pos + n.nodeSize, { class: `pw pw-${w}` }))
      }
      pos += n.nodeSize
    })
    return DecorationSet.create(doc, decos)
  }
  let timer = 0
  return new Plugin({
    key,
    state: {
      init: (_c, st) => build(st.doc),
      apply(tr, old) {
        const meta = tr.getMeta(key)
        if (meta) return meta as DecorationSet
        return tr.docChanged ? old.map(tr.mapping, tr.doc) : old
      }
    },
    props: { decorations: (st) => key.getState(st) },
    view: () => ({
      update(view, prev) {
        if (prev.doc === view.state.doc || !document.body.classList.contains('show-weight')) return
        window.clearTimeout(timer)
        timer = window.setTimeout(() => {
          if (view.isDestroyed) return
          try {
            view.dispatch(view.state.tr.setMeta(key, build(view.state.doc)).setMeta('addToHistory', false))
          } catch {
            /* 編輯器正在銷毀（上下文已釋放） */
          }
        }, 600)
      },
      destroy: () => window.clearTimeout(timer)
    })
  })
})

/* ------------------------------ 讀者視角（body.show-lens 時才標記；只是裝飾） ------------------------------ */

const lensKey = new PluginKey('inkwell-lens')
function buildLens(doc: any): DecorationSet {
  if (!document.body.classList.contains('show-lens')) return DecorationSet.empty
  // 文字區塊（不含代碼塊），記下每塊的起點，才能把縮寫位置換算回文件位置
  const blocks: { text: string; pos: number }[] = []
  doc.descendants((n: any, pos: number) => {
    if (n.type.name === 'code_block') return false
    if (n.isTextblock) blocks.push({ text: n.textContent, pos: pos + 1 })
    return true
  })
  const decos: Decoration[] = []
  for (const { block, hit } of firstUnexplained(blocks.map((b) => b.text))) {
    const b = blocks[block]
    // 文字區塊內有行內節點時 textContent 偏移與位置可能不同；只在一致時標記，寧可少標不要標錯
    const from = b.pos + hit.start
    const to = b.pos + hit.end
    if (doc.textBetween(from, to) !== hit.term) continue
    decos.push(Decoration.inline(from, to, { class: 'lens-abbr', title: `「${hit.term}」第一次出現，文中沒有解釋（可寫成 ${hit.term}（全稱）或建立 [[${hit.term}]] 連結）` }))
  }
  const top: BlockInfo[] = []
  const starts: number[] = []
  let off = 0
  doc.forEach((n: any) => {
    top.push({ type: n.type.name === 'paragraph' ? 'paragraph' : 'other', text: n.textContent })
    starts.push(off)
    off += n.nodeSize
  })
  for (const i of jumpyBlocks(top)) {
    const n = doc.child(i)
    decos.push(Decoration.node(starts[i], starts[i] + n.nodeSize, { class: 'lens-jump', title: '轉折缺少鋪墊：前面沒有可以承接的正文' }))
  }
  return DecorationSet.create(doc, decos)
}

export const lensPlugin = $prose(
  () =>
    new Plugin({
      key: lensKey,
      state: {
        init: (_c, st) => buildLens(st.doc),
        apply: (tr, old) => (tr.docChanged || tr.getMeta(lensKey) === 'refresh' ? buildLens(tr.doc) : old)
      },
      props: { decorations: (st) => lensKey.getState(st) }
    })
)
export function refreshLens(view: EditorView): void {
  if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(lensKey, 'refresh').setMeta('addToHistory', false))
}

/* ------------------------------ front matter 徽章（畫面裝飾；布林可點擊切換） ------------------------------ */

export const frontMatterBadgePlugin = $prose(() => {
  const key = new PluginKey('inkwell-fm-badges')
  return new Plugin({
    key,
    props: {
      decorations(state) {
        const first = state.doc.firstChild
        if (!first || first.type.name !== 'inkwell_front_matter') return null
        const fields = parseFrontMatter(first.textContent)
        return DecorationSet.create(state.doc, [
          Decoration.widget(
            first.nodeSize,
            (view) => {
              const box = document.createElement('div')
              box.className = 'fm-badges'
              box.contentEditable = 'false'
              for (const f of fields) {
                const chip = document.createElement('span')
                chip.className = `fm-chip fm-${f.kind}`
                if (f.kind === 'bool') {
                  chip.textContent = `${f.key}: ${f.value ? '是' : '否'}`
                  chip.classList.toggle('on', f.value === true)
                  chip.title = '點擊切換'
                  chip.addEventListener('mousedown', (e) => {
                    e.preventDefault()
                    const cur = view.state.doc.firstChild
                    if (!cur || cur.type.name !== 'inkwell_front_matter') return
                    const next = toggleBool(cur.textContent, f.key)
                    if (next == null) return
                    const tr = view.state.tr.replaceWith(1, 1 + cur.content.size, view.state.schema.text(next))
                    view.dispatch(tr)
                  })
                } else if (f.kind === 'list') {
                  chip.textContent = `${f.key}: ${(f.items || []).map((t) => '#' + t).join(' ')}`
                } else {
                  chip.textContent = `${f.key}: ${String(f.value)}`
                }
                box.appendChild(chip)
              }
              const del = document.createElement('button')
              del.className = 'fm-del'
              del.textContent = '✕ 移除前置資料'
              del.title = '刪除這段 YAML 前置資料（可按 Ctrl+Z 復原）'
              del.addEventListener('mousedown', (e) => {
                e.preventDefault()
                removeFrontMatter(view)
              })
              box.appendChild(del)
              return box
            },
            { side: -1, key: 'fm-' + fields.map((f) => f.key + String(f.value)).join('|'), ignoreSelection: true }
          )
        ])
      }
    }
  })
})

/* ------------------------------ Mermaid 即時渲染 ------------------------------ */
// 不依賴 Crepe 的預覽 API：在 language=mermaid 的代碼塊後面插入唯讀的圖表 widget。
// 只是裝飾（Decoration），不會進入文件內容，所以不影響儲存出來的 Markdown。

const mermaidCache = new Map<string, HTMLElement>()
const mermaidTimers = new Map<string, number>()

function mermaidWidget(code: string, view: EditorView, getPos: () => number | undefined): HTMLElement {
  const dark = document.documentElement.dataset.tone === 'dark'
  const key = `${dark ? 'd' : 'l'}|${code}`
  const hit = mermaidCache.get(key)
  if (hit) {
    ;(hit as any)._ctx = { view, getPos, code }
    return hit
  }
  const el = document.createElement('div')
  el.className = 'mermaid-preview'
  el.contentEditable = 'false'
  el.title = '點一下節點，游標跳到代碼裡對應的那一行'
  ;(el as any)._ctx = { view, getPos, code }
  el.addEventListener('click', (ev) => {
    const c = (el as any)._ctx as { view: EditorView; getPos: () => number | undefined; code: string }
    const t = ev.target as Element
    const node = t.closest?.('.node, .cluster, .edgeLabel, .actor, .messageText, .loopText, text, span, foreignObject') ?? t
    const hitLine = findLineForLabel(c.code, node.textContent ?? '')
    const end = c.getPos()
    if (end === undefined) return
    const nb = c.view.state.doc.resolve(end).nodeBefore
    if (!nb || nb.type.name !== 'code_block') return
    const start = end - nb.nodeSize + 1 // 代碼內容的起點
    const at = start + (hitLine?.offset ?? 0)
    const lineLen = hitLine ? (c.code.split('\n')[hitLine.line]?.length ?? 0) : 0
    c.view.dispatch(c.view.state.tr.setSelection(TextSelection.create(c.view.state.doc, at)).scrollIntoView())
    c.view.focus()
    if (lineLen) flashRange(c.view, at, at + lineLen)
  })
  el.textContent = '圖表渲染中…'
  mermaidCache.set(key, el)
  if (mermaidCache.size > 60) {
    const first = mermaidCache.keys().next().value
    if (first !== undefined) mermaidCache.delete(first)
  }
  // 打字時每個按鍵都會重建裝飾；延後 350ms 再真正渲染，避免狂跑 mermaid
  window.clearTimeout(mermaidTimers.get(key))
  mermaidTimers.set(
    key,
    window.setTimeout(() => {
      mermaidTimers.delete(key)
      renderMermaid(code, dark)
        .then((svg) => {
          el.innerHTML = svg
        })
        .catch((e: unknown) => {
          el.classList.add('err')
          el.textContent = '圖表語法有誤：' + String((e as Error)?.message ?? e).split('\n')[0].slice(0, 120)
        })
    }, 350)
  )
  return el
}

const MERMAID_HEAD = /^\s*(%%[^\n]*\n\s*)*(graph\s+(TB|TD|BT|RL|LR)\b|flowchart\b|sequenceDiagram\b|classDiagram\b|stateDiagram(-v2)?\b|erDiagram\b|gantt\b|pie\b|journey\b|mindmap\b|timeline\b|gitGraph\b|quadrantChart\b|xychart-beta\b|sankey-beta\b|block-beta\b)/
/** 標為 mermaid／mmd，或內容一看就是 Mermaid 圖（語言標籤被改成別的也能渲染） */
export function isMermaidBlock(lang: string, code: string): boolean {
  const l = lang.trim().toLowerCase()
  return l === 'mermaid' || l === 'mmd' || MERMAID_HEAD.test(code)
}

const mermaidKey = new PluginKey('inkwell-mermaid')
/** 每個圖表塊（依出現順序）目前收起的是哪一邊：code＝只看圖、graph＝只看代碼；二選一，不能兩邊都收。 */
function mermaidBar(n: number, code: string, view: EditorView): HTMLElement {
  const row = document.createElement('div')
  row.className = 'block-bar'
  row.contentEditable = 'false'
  row.appendChild(
    blockTools({
      copy: { title: tr('複製這個流程圖的 Markdown 文字'), text: () => '```mermaid\n' + code + '\n```' },
      actions: [
        {
          label: '複製 PNG',
          title: '透明底、貼齊圖形外緣的 PNG',
          enabled: () => getHide('mermaid', n) !== 'render',
          run: async () => {
            const svg = (row.nextElementSibling as HTMLElement | null)?.querySelector('svg')
            return !!svg && (await copyElementPng(svg as unknown as HTMLElement))
          }
        }
      ],
      hide: {
        get: () => getHide('mermaid', n),
        set: (s) => {
          setHide('mermaid', n, s)
          view.dispatch(view.state.tr.setMeta(mermaidKey, 'refresh').setMeta('addToHistory', false))
        },
        codeLabel: tr('代碼'),
        renderLabel: tr('圖表')
      }
    })
  )
  return row
}

function buildMermaid(doc: import('@milkdown/kit/prose/model').Node): DecorationSet {
  const decos: Decoration[] = []
  let ordinal = 0
  doc.descendants((node, pos) => {
    if (node.type.name !== 'code_block') return
    const code = node.textContent
    if (!code.trim() || !isMermaidBlock(String(node.attrs.language ?? ''), code)) return
    const n = ordinal++
    const st = getHide('mermaid', n)
    if (st === 'code') decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'mm-code-hidden' }))
    decos.push(Decoration.widget(pos + node.nodeSize, (view) => mermaidBar(n, code, view), { side: -2, key: `mmbar-${n}-${st ?? 'x'}-${code.length}`, ignoreSelection: true }))
    if (st !== 'render') {
      decos.push(Decoration.widget(pos + node.nodeSize, (view, getPos) => mermaidWidget(code, view, getPos as () => number | undefined), { side: -1, key: `mmd-${code.length}-${code.slice(0, 40)}-${document.documentElement.dataset.tone}`, ignoreSelection: true }))
    }
  })
  return DecorationSet.create(doc, decos)
}

export const mermaidPlugin = $prose(
  () =>
    new Plugin({
      key: mermaidKey,
      state: {
        init: (_c, st) => buildMermaid(st.doc),
        apply: (tr, old) => (tr.docChanged || tr.getMeta(mermaidKey) === 'refresh' ? buildMermaid(tr.doc) : old)
      },
      props: {
        decorations(st) {
          return mermaidKey.getState(st)
        }
      }
    })
)

/* ------------------------------ Univer 試算表（```univer 代碼塊） ------------------------------ */
// 代碼塊內容是試算表 JSON；塊後面插入可編輯的 Univer 表格，編輯結果（防抖）寫回代碼塊。
// widget 以序號為 key，輸入時不會被重建；手動改 JSON 後切換模式即可重新載入。


function univerWidget(n: number, json: string, view: EditorView, getPos: () => number | undefined): HTMLElement {
  const hit = univerEls.get(n)
  if (hit) return hit
  const el = document.createElement('div')
  el.className = 'univer-sheet'
  el.contentEditable = 'false'
  let handle: UniverHandle | undefined
  // 資料來源記在 JSON 的 _source 欄位（Univer 存檔時會丟掉未知欄位，所以每次寫回都補上）
  let source = ''
  try {
    source = String(JSON.parse(json)?._source ?? '')
  } catch {
    /* 內容不是 JSON */
  }
  const withSource = (j: string) => {
    if (!source) return j
    try {
      return JSON.stringify({ ...JSON.parse(j), _source: source })
    } catch {
      return j
    }
  }
  const writeBlock = (raw: string) => {
    const next = withSource(raw)
    const end = getPos()
    if (end === undefined) return false
    const nb = view.state.doc.resolve(end).nodeBefore
    if (!nb || nb.type.name !== 'code_block') return false
    const from = end - nb.nodeSize + 1
    const to = end - 1
    view.dispatch(view.state.tr.replaceWith(from, to, view.state.schema.text(next)).setMeta('addToHistory', false))
    return true
  }
  const replaceGrid = (g: Grid) => {
    handle?.dispose()
    univerEls.delete(n)
    univerEpoch.set(n, (univerEpoch.get(n) ?? 0) + 1)
    writeBlock(JSON.stringify(gridToUniver(g)))
    view.dispatch(view.state.tr.setMeta(univerKey, 'refresh').setMeta('addToHistory', false))
  }
  const bar = document.createElement('div')
  bar.className = 'block-bar'
  const tools = blockTools({
    copy: { title: tr('複製這張試算表的 Markdown 文字（JSON）'), text: () => '```univer\n' + (handle?.save() ? JSON.stringify(handle.save()) : json) + '\n```' },
    actions: [
      {
        label: '匯入',
        title: '匯入 xlsx / csv（替換這張表）',
        run: async () => {
          const g = await window.api.sheetImport?.()
          if (g) replaceGrid(g)
        }
      },
      {
        label: '匯出',
        title: '匯出成 xlsx 或 csv',
        doneLabel: '已匯出',
        run: async () => {
          const snap = handle?.save()
          if (!snap) return false
          return !!(await window.api.sheetExport?.('table.xlsx', univerToGrid(snap)))
        }
      },
      {
        label: '資料來源',
        title: '連結本機檔案或網址作為資料來源',
        run: async () => {
          const v = await sourceBox(source, () => window.api.sheetPickPath?.() ?? Promise.resolve(null))
          if (v === null) return
          source = v
          if (!source) {
            const snap = handle?.save()
            if (snap) writeBlock(JSON.stringify(snap))
            return
          }
          const g = await window.api.sheetFetch?.(source)
          if (g) replaceGrid(g)
        }
      },
      ...(source
        ? [
            {
              label: '重新整理',
              title: '重新抓取資料來源並覆蓋表內容',
              run: async () => {
                const g = await window.api.sheetFetch?.(source)
                if (g) replaceGrid(g)
              }
            }
          ]
        : [])
    ],
    hide: {
      get: () => getHide('univer', n),
      set: (st: HideState | undefined) => {
        setHide('univer', n, st)
        el.classList.toggle('render-off', st === 'render')
        if (st !== 'render') window.setTimeout(() => window.dispatchEvent(new Event('resize')), 60) // 重新量測被收起過的畫布
        view.dispatch(view.state.tr.setMeta(univerKey, 'refresh').setMeta('addToHistory', false))
      },
      codeLabel: tr('代碼'),
      renderLabel: tr('試算表')
    }
  })
  bar.appendChild(tools)
  if (source) {
    const tag = document.createElement('span')
    tag.className = 'univer-src'
    tag.textContent = '⟳ ' + source
    tag.title = source
    bar.prepend(tag)
  }
  el.classList.toggle('render-off', getHide('univer', n) === 'render')
  el.appendChild(bar)
  const host = document.createElement('div')
  host.className = 'univer-host'
  // 試算表自己處理滾輪；不讓外層文件跟著捲（Ctrl+滾輪縮放照舊）
  host.addEventListener('wheel', (e) => { if (!e.ctrlKey) e.preventDefault() }, { passive: false })
  el.appendChild(host)
  host.textContent = '試算表載入中…'
  univerEls.set(n, el)
  // 只有「儲存格內容」真的變了才算（Univer 的視窗、選取等狀態變動也會觸發存檔回呼，不該閃）
  let lastCells = ''
  try {
    lastCells = JSON.stringify(univerToGrid(JSON.parse(json)))
  } catch {
    /* 內容不是合法 JSON */
  }
  mountUniver(host, json, (raw) => {
    writeBlock(raw)
    let cells = ''
    try {
      cells = JSON.stringify(univerToGrid(JSON.parse(raw)))
    } catch {
      return
    }
    if (cells === lastCells) return
    lastCells = cells
    const end = getPos()
    if (end !== undefined) window.setTimeout(() => flashAfterUniverEdit(view, end), 120) // 等寫回的文件更新完再算依賴
  })
    .then((h) => ((host.firstChild as Text | null)?.nodeType === 3 && (host.textContent = ''), (handle = h)))
    .catch((e: unknown) => {
      host.textContent = '試算表載入失敗：' + String((e as Error)?.message ?? e).slice(0, 120)
    })
  ;(el as any)._dispose = () => handle?.dispose()
  return el
}

function buildUniver(doc: import('@milkdown/kit/prose/model').Node): DecorationSet {
  const decos: Decoration[] = []
  let ordinal = 0
  doc.descendants((node, pos) => {
    if (node.type.name !== 'code_block') return
    if (String(node.attrs.language ?? '').trim().toLowerCase() !== 'univer') return
    const n = ordinal++
    const code = node.textContent
    if (getHide('univer', n) === 'code') decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'mm-code-hidden' }))
    decos.push(Decoration.widget(pos + node.nodeSize, (view, getPos) => univerWidget(n, code, view, getPos as () => number | undefined), { side: -1, key: `univer-${n}-${univerEpoch.get(n) ?? 0}`, ignoreSelection: true, stopEvent: () => true }))
  })
  return DecorationSet.create(doc, decos)
}

export const univerPlugin = $prose(
  () =>
    new Plugin({
      key: univerKey,
      state: {
        init: (_c, st) => buildUniver(st.doc),
        apply: (tr, old) => (tr.docChanged || tr.getMeta(univerKey) === 'refresh' ? buildUniver(tr.doc) : old)
      },
      props: {
        decorations(st) {
          return univerKey.getState(st)
        }
      }
    })
)

/* ------------------------------ 正文綁定單元格 {{表!B3}} ------------------------------ */
// 只是裝飾：原文 `{{…}}` 不變，後面顯示即時算出的值；匯出時會換成數值。

const bindKey = new PluginKey('inkwell-bindings')
const bindCache = new WeakMap<object, DecorationSet>()

function bindWidget(text: string, bad: boolean, view: EditorView, ref: string, expr: string): HTMLElement {
  const el = document.createElement('span')
  el.className = bad ? 'bind-val bad' : 'bind-val'
  el.contentEditable = 'false'
  el.textContent = bad ? '⚠ 找不到' : '＝' + text
  if (!bad) {
    el.title = tr('點擊查看這個數字的來源')
    el.style.cursor = 'pointer'
    el.addEventListener('mousedown', (e) => e.preventDefault())
    el.addEventListener('click', () => showProvenance(view, ref, expr, text))
  }
  return el
}

function buildBindings(doc: import('@milkdown/kit/prose/model').Node): DecorationSet {
  const hit = bindCache.get(doc)
  if (hit) return hit
  let any = false
  doc.descendants((n) => {
    if (n.isText && n.text!.includes('{{')) any = true
    return !any
  })
  if (!any) {
    bindCache.set(doc, DecorationSet.empty)
    return DecorationSet.empty
  }
  const tables: TableRef[] = listTables(doc).map((t) => ({ index: t.index, names: t.names, grid: tableGridOf(t) }))
  const decos: Decoration[] = []
  doc.descendants((node, pos) => {
    if (node.type.name === 'code_block') return false
    if (!node.isTextblock) return undefined
    const text = node.textContent
    if (!text.includes('{{')) return false
    // 只處理純文字（含行內樣式也可：textContent 與位置一一對應，行內 atom 節點除外）
    if (node.childCount && Array.from({ length: node.childCount }, (_, i) => node.child(i)).some((c) => !c.isText)) return false
    for (const b of parseBindings(text)) {
      const v = evalBinding(b, tables)
      const from = pos + 1 + b.from
      const to = pos + 1 + b.to
      decos.push(Decoration.inline(from, to, { class: 'bind-token' }))
      const expr = text.slice(b.from, b.to)
      decos.push(Decoration.widget(to, (view) => bindWidget(v ?? '', v === null, view, b.table, expr), { side: 1, key: `bind-${from}-${v}` }))
    }
    return false
  })
  const set = DecorationSet.create(doc, decos)
  bindCache.set(doc, set)
  return set
}

export const bindingsPlugin = $prose(
  () =>
    new Plugin({
      key: bindKey,
      props: {
        decorations(st) {
          return buildBindings(st.doc)
        }
      }
    })
)

/* ------------------------------ ```chart 圖表（取自文件裡的表格） ------------------------------ */
const chartKey = new PluginKey('inkwell-chart')
let chartCache = new WeakMap<object, DecorationSet>()

function chartWidget(code: string, tables: TableRef[]): HTMLElement {
  const el = document.createElement('div')
  el.className = 'chart-preview'
  el.contentEditable = 'false'
  const r = buildChartSvg(parseChartSpec(code), tables)
  if ('error' in r) {
    el.classList.add('err')
    el.textContent = '圖表：' + r.error
  } else el.innerHTML = r.svg
  return el
}

function chartBar(n: number, code: string, view: EditorView): HTMLElement {
  const row = document.createElement('div')
  row.className = 'block-bar'
  row.contentEditable = 'false'
  row.appendChild(
    blockTools({
      copy: { title: tr('複製這個圖表的 Markdown 文字'), text: () => '```chart\n' + code + '\n```' },
      actions: [
        {
          label: '複製 PNG',
          title: '透明底的圖表 PNG',
          enabled: () => getHide('chart', n) !== 'render',
          run: async () => {
            const svg = (row.nextElementSibling as HTMLElement | null)?.querySelector('svg')
            return !!svg && (await copyElementPng(svg as unknown as HTMLElement))
          }
        }
      ],
      hide: {
        get: () => getHide('chart', n),
        set: (s) => {
          setHide('chart', n, s)
          chartCache = new WeakMap()
          view.dispatch(view.state.tr.setMeta(chartKey, 'refresh').setMeta('addToHistory', false))
        },
        codeLabel: tr('代碼'),
        renderLabel: tr('圖表')
      }
    })
  )
  return row
}

function buildCharts(doc: import('@milkdown/kit/prose/model').Node): DecorationSet {
  const hit = chartCache.get(doc)
  if (hit) return hit
  const decos: Decoration[] = []
  let tables: TableRef[] | null = null
  let ordinal = 0
  doc.descendants((node, pos) => {
    if (node.type.name !== 'code_block') return undefined
    if (String(node.attrs.language ?? '').trim().toLowerCase() === 'chart') {
      const n = ordinal++
      const st = getHide('chart', n)
      tables ??= listTables(doc).map((t) => ({ index: t.index, names: t.names, grid: tableGridOf(t) }))
      const code = node.textContent
      const tb = tables
      if (st === 'code') decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'mm-code-hidden' }))
      decos.push(Decoration.widget(pos + node.nodeSize, (view) => chartBar(n, code, view), { side: -2, key: `chartbar-${n}-${st ?? 'x'}-${code.length}`, ignoreSelection: true }))
      if (st !== 'render') {
        decos.push(Decoration.widget(pos + node.nodeSize, () => chartWidget(code, tb), { side: -1, key: `chart-${pos}-${code}-${tb.length}-${JSON.stringify(tb.map((t) => t.grid.sheets[0]?.rows)).length}`, ignoreSelection: true }))
      }
    }
    return false
  })
  const set = DecorationSet.create(doc, decos)
  chartCache.set(doc, set)
  return set
}

export const chartPlugin = $prose(() => new Plugin({ key: chartKey, props: { decorations: (st) => buildCharts(st.doc) } }))

/* ------------------------------ sonify：表格數字 → 旋律 ------------------------------ */

const sonKey = new PluginKey('inkwell-sonify')
let sonCache = new WeakMap<object, DecorationSet>()
let sonPlayer: import('@/lib/music/player').NotePlayer | null = null
let sonStop: (() => void) | null = null

function stopSonify(): void {
  sonPlayer?.stop()
  sonPlayer = null
  sonStop?.()
  sonStop = null
}

function sonifyWidget(code: string, tables: TableRef[]): HTMLElement {
  const el = document.createElement('div')
  el.className = 'sonify-preview'
  el.contentEditable = 'false'
  const r = buildSonify(code, tables)
  if ('error' in r) {
    el.classList.add('err')
    el.textContent = '數據旋律：' + r.error
    return el
  }
  const play = document.createElement('button')
  play.type = 'button'
  play.className = 'sonify-play'
  play.textContent = '▶ 播放'
  const bars = document.createElement('div')
  bars.className = 'sonify-bars'
  const ok = r.midis.filter((m): m is number => m !== null)
  const lo = Math.min(...ok)
  const hi = Math.max(...ok)
  const cells: HTMLElement[] = r.midis.map((m) => {
    const b = document.createElement('i')
    b.style.height = m === null ? '2px' : `${8 + ((m - lo) / Math.max(1, hi - lo)) * 34}px`
    b.title = m === null ? '休止' : midiToAbc(m)
    bars.appendChild(b)
    return b
  })
  const status = document.createElement('span')
  status.className = 'sonify-status'
  status.textContent = `${r.values.length} 個數字`
  const reset = () => {
    play.textContent = '▶ 播放'
    cells.forEach((c) => c.classList.remove('on'))
  }
  play.addEventListener('mousedown', (e) => e.preventDefault())
  play.addEventListener('click', async () => {
    if (sonPlayer && play.textContent?.startsWith('■')) return stopSonify()
    stopSonify()
    const { NotePlayer } = await import('@/lib/music/player')
    const beat = 60 / parseSonifySpec(code).tempo
    const pl = new NotePlayer(r.events, {
      onInfo: (i) => {
        if (i.status === 'ended' || i.status === 'idle') {
          reset()
          if (sonPlayer === pl) sonPlayer = null
        }
      },
      onActive: (act) => {
        const idx = new Set(act.map((a) => Math.round(a.t / beat)))
        cells.forEach((c, i) => c.classList.toggle('on', idx.has(i)))
      }
    })
    sonPlayer = pl
    sonStop = reset
    play.textContent = '■ 停止'
    await pl.play()
  })
  const head = document.createElement('div')
  head.className = 'sonify-head'
  head.append(play, status)
  el.append(head, bars)
  return el
}

function sonifyBar(n: number, code: string, view: EditorView, tables: TableRef[]): HTMLElement {
  const row = document.createElement('div')
  row.className = 'block-bar'
  row.contentEditable = 'false'
  row.appendChild(
    blockTools({
      copy: { title: tr('複製這個區塊的 Markdown 文字'), text: () => '```sonify\n' + code + '\n```' },
      actions: [
        {
          label: '複製 abc 譜',
          title: '把旋律複製成 abc 記譜，貼到 abc 代碼塊就能看五線譜',
          enabled: () => getHide('sonify', n) !== 'render',
          run: async () => {
            const r = buildSonify(code, tables)
            if ('error' in r) return false
            await navigator.clipboard.writeText(r.abc)
            return true
          }
        }
      ],
      hide: {
        get: () => getHide('sonify', n),
        set: (s) => {
          setHide('sonify', n, s)
          sonCache = new WeakMap()
          view.dispatch(view.state.tr.setMeta(sonKey, 'refresh').setMeta('addToHistory', false))
        },
        codeLabel: tr('代碼'),
        renderLabel: tr('旋律')
      }
    })
  )
  return row
}

function buildSonifyDecos(doc: import('@milkdown/kit/prose/model').Node): DecorationSet {
  const hit = sonCache.get(doc)
  if (hit) return hit
  const decos: Decoration[] = []
  let tables: TableRef[] | null = null
  let ordinal = 0
  doc.descendants((node, pos) => {
    if (node.type.name !== 'code_block') return undefined
    if (String(node.attrs.language ?? '').trim().toLowerCase() === 'sonify') {
      const n = ordinal++
      const st = getHide('sonify', n)
      tables ??= listTables(doc).map((t) => ({ index: t.index, names: t.names, grid: tableGridOf(t) }))
      const code = node.textContent
      const tb = tables
      if (st === 'code') decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'mm-code-hidden' }))
      decos.push(Decoration.widget(pos + node.nodeSize, (view) => sonifyBar(n, code, view, tb), { side: -2, key: `sonbar-${n}-${st ?? 'x'}-${code.length}`, ignoreSelection: true }))
      if (st !== 'render') {
        decos.push(Decoration.widget(pos + node.nodeSize, () => sonifyWidget(code, tb), { side: -1, key: `son-${pos}-${code}-${JSON.stringify(tb.map((t) => t.grid.sheets[0]?.rows)).length}`, ignoreSelection: true }))
      }
    }
    return false
  })
  const set = DecorationSet.create(doc, decos)
  sonCache.set(doc, set)
  return set
}

export const sonifyPlugin = $prose(() => new Plugin({ key: sonKey, props: { decorations: (st) => buildSonifyDecos(st.doc) }, view: () => ({ destroy: stopSonify }) }))

/* ------------------------------ 題註與交叉引用編號 ------------------------------ */
// 「表：說明 {#tab:id}」顯示成「表 1　說明」，{@tab:id} 顯示成「＝表 1」。只是裝飾，原文不變，匯出時才換成文字。

const capKey = new PluginKey('inkwell-captions')
const capCache = new WeakMap<object, DecorationSet>()

function labelEl(text: string, cls: string): HTMLElement {
  const el = document.createElement('span')
  el.className = cls
  el.contentEditable = 'false'
  el.textContent = text
  return el
}

function buildCaptions(doc: import('@milkdown/kit/prose/model').Node): DecorationSet {
  const hit = capCache.get(doc)
  if (hit) return hit
  const caps: { pos: number; c: Caption }[] = []
  const refs: { pos: number; text: string }[] = []
  doc.descendants((node, pos) => {
    const nm = node.type.name
    if (nm === 'code_block') return false
    if (nm !== 'paragraph') return undefined
    const text = node.textContent
    const plain = node.childCount === 0 || Array.from({ length: node.childCount }, (_, i) => node.child(i)).every((c) => c.isText)
    if (!plain) return false
    const c = parseCaption(text)
    if (c) caps.push({ pos, c })
    if (text.includes('{@')) refs.push({ pos, text })
    return false
  })
  if (!caps.length && !refs.length) {
    capCache.set(doc, DecorationSet.empty)
    return DecorationSet.empty
  }
  const numbered = numberCaptions(caps.map((x) => x.c))
  const labels = labelMap(numbered)
  const decos: Decoration[] = []
  numbered.forEach((c, k) => {
    const start = caps[k].pos + 1
    decos.push(Decoration.inline(start, start + c.prefixLen, { class: 'cap-hide' }))
    decos.push(Decoration.widget(start, () => labelEl(`${c.word} ${c.n}　`, 'cap-label'), { side: -1, key: `cap-${start}-${c.word}${c.n}` }))
    if (c.tagFrom >= 0) decos.push(Decoration.inline(start + c.tagFrom, start + c.tagFrom + c.tagLen, { class: 'cap-tag' }))
  })
  for (const r of refs) {
    for (const m of r.text.matchAll(XREF_RE)) {
      const from = r.pos + 1 + m.index!
      const to = from + m[0].length
      const label = labels.get(`${m[1]}:${m[2]}`)
      decos.push(Decoration.inline(from, to, { class: 'bind-token' }))
      decos.push(Decoration.widget(to, () => labelEl(label ? '＝' + label : '⚠ 找不到', label ? 'bind-val' : 'bind-val bad'), { side: 1, key: `xref-${from}-${label}` }))
    }
  }
  const set = DecorationSet.create(doc, decos)
  capCache.set(doc, set)
  return set
}

export const captionsPlugin = $prose(() => new Plugin({ key: capKey, props: { decorations: (st) => buildCaptions(st.doc) } }))

/* ------------------------------ 選語言時自動填入示範 ------------------------------ */
// 在「空的」代碼塊把語言改成 univer／chart／sql／mermaid／abc／jianpu／tab／lilypond／gongche 時，自動填入可直接運作的示範內容。
const DEMO_FILL = new Set(['univer', 'chart', 'sonify', 'sql', 'mermaid', 'abc', 'jianpu', 'tab', 'lilypond', 'gongche'])

export const demoFillPlugin = $prose(
  () =>
    new Plugin({
      key: new PluginKey('inkwell-demo-fill'),
      appendTransaction(trs, oldState, newState) {
        if (!trs.some((t) => t.docChanged)) return null
        const map = new Mapping()
        trs.forEach((t) => map.appendMapping(t.mapping))
        const inv = map.invert()
        let tr = newState.tr
        let hit = false
        newState.doc.descendants((node, pos) => {
          if (node.type.name !== 'code_block') return false
          const lang = String(node.attrs.language ?? '').trim().toLowerCase()
          if (!DEMO_FILL.has(lang) || node.content.size > 0) return false
          const old = oldState.doc.nodeAt(Math.max(0, Math.min(oldState.doc.content.size, inv.map(pos))))
          if (!old || old.type.name !== 'code_block') return false
          if (String(old.attrs.language ?? '').trim().toLowerCase() === lang) return false // 語言沒變就不填（避免清空後又被填回）
          const d = demoFor(lang)
          if (!d) return false
          tr = tr.insertText(d.sample(), pos + 1, pos + 1)
          hit = true
          return false
        })
        return hit ? tr : null
      }
    })
)

/* ------------------------------ 圖片：複製／隱藏（代碼＝![]() 原文、渲染＝圖片本身） ------------------------------ */
// 預設只顯示圖片（代碼收起）。藥丸：[複製 | 複製 PNG | 隱藏▾]；「顯示」後在圖片下面多出一行 Markdown 原文；
// 「隱藏渲染」則只剩原文。只處理獨立成塊的圖片（image-block）；行內小圖不加工具。

const imgKey = new PluginKey('inkwell-image-tools')

function imageSource(node: import('@milkdown/kit/prose/model').Node): string {
  const alt = String(node.attrs.caption ?? node.attrs.alt ?? '')
  return `![${alt}](${String(node.attrs.src ?? '')})`
}

async function imgToPng(img: HTMLImageElement): Promise<boolean> {
  const w = img.naturalWidth
  const h = img.naturalHeight
  if (!w || !h) return false
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  c.getContext('2d')!.drawImage(img, 0, 0)
  const blob: Blob | null = await new Promise((res) => c.toBlob(res, 'image/png'))
  return !!blob && (await window.api.clipboardPng(await blob.arrayBuffer()))
}

function imageBar(n: number, node: import('@milkdown/kit/prose/model').Node, view: EditorView, getPos: () => number | undefined): HTMLElement {
  const row = document.createElement('div')
  row.className = 'block-bar img-bar'
  row.contentEditable = 'false'
  const src = imageSource(node)
  const size = node.nodeSize
  const st0 = getHide('image', n)
  if (st0 !== 'code') row.classList.add('pinned') // 有東西被切換過（顯示了代碼或收起了圖片）：工具常駐
  row.appendChild(
    blockTools({
      copy: { title: tr('複製這張圖片的 Markdown 文字'), text: () => src },
      actions: [
        {
          label: '複製 PNG',
          title: '把圖片複製到剪貼簿',
          enabled: () => getHide('image', n) !== 'render',
          run: async () => {
            const end = getPos()
            if (end === undefined) return false
            const dom = view.nodeDOM(end - size) as HTMLElement | null
            const img = dom?.querySelector('img')
            return !!img && (await imgToPng(img))
          }
        }
      ],
      hide: {
        get: () => getHide('image', n),
        set: (s) => {
          setHide('image', n, s)
          view.dispatch(view.state.tr.setMeta(imgKey, 'refresh').setMeta('addToHistory', false))
        },
        codeLabel: tr('代碼'),
        renderLabel: tr('圖片')
      }
    })
  )
  row.appendChild(sizePill(size, view, getPos, () => getHide('image', n) !== 'render'))
  return row
}

/** 圖片寬度（佔內容寬度的百分比）：25/50/75/100 快捷鍵＋可輸入 5–100 的自訂值。 */
function sizePill(size: number, view: EditorView, getPos: () => number | undefined, enabled: () => boolean): HTMLElement {
  const pill = document.createElement('div')
  pill.className = 'size-pill'
  pill.contentEditable = 'false'
  const locate = () => {
    const end = getPos()
    if (end === undefined) return null
    const at = end - size
    const dom = view.nodeDOM(at) as HTMLElement | null
    const img = dom?.querySelector('img') as HTMLImageElement | null
    if (!dom || !img || !img.naturalWidth) return null
    const host = (img.closest('.milkdown-image-block') as HTMLElement | null) ?? dom
    return { at, img, host }
  }
  const current = (): number | null => {
    const l = locate()
    if (!l) return null
    const hw = l.host.getBoundingClientRect().width
    const w = l.img.getBoundingClientRect().width
    return hw && w ? Math.round((w / hw) * 100) : null
  }
  const apply = (pctRaw: number): boolean => {
    const l = locate()
    if (!l || !Number.isFinite(pctRaw)) return false
    const pct = Math.min(100, Math.max(5, Math.round(pctRaw)))
    const hostW = l.host.getBoundingClientRect().width
    const nw = l.img.naturalWidth
    const nh = l.img.naturalHeight
    if (!hostW || !nh) return false
    // Milkdown 的 ratio 是相對於「貼合容器寬度（圖片較小時為原尺寸）」那個高度的倍率
    const originH = Number(l.img.dataset.origin) || (nw < hostW ? nh : hostW * (nh / nw))
    const originW = originH * (nw / nh)
    const ratio = Math.round(((hostW * pct) / 100 / originW) * 100) / 100
    const cur = view.state.doc.nodeAt(l.at)
    if (!cur || cur.type.name !== 'image-block') return false
    // 先直接改畫面上的圖片（Milkdown 只在圖片載入時才套用 ratio），再把 ratio 寫進文件
    l.img.style.height = `${(originH * ratio).toFixed(2)}px`
    l.img.dataset.height = (originH * ratio).toFixed(2)
    view.dispatch(view.state.tr.setNodeMarkup(l.at, undefined, { ...cur.attrs, ratio }))
    paint(pct)
    return true
  }
  const btns = [25, 50, 75, 100].map((pct) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'sz-btn'
    b.textContent = `${pct}%`
    b.title = trf('把圖片調整為內容寬度的 {0}%', String(pct))
    b.dataset.pct = String(pct)
    b.addEventListener('mousedown', (e) => e.preventDefault())
    b.addEventListener('click', (e) => {
      e.stopPropagation()
      if (enabled()) apply(pct)
    })
    pill.appendChild(b)
    return b
  })
  const box = document.createElement('label')
  box.className = 'sz-input'
  box.title = tr('自訂寬度百分比（5–100），按 Enter 套用')
  const input = document.createElement('input')
  input.type = 'number'
  input.min = '5'
  input.max = '100'
  input.step = '1'
  input.placeholder = '—'
  const unit = document.createElement('span')
  unit.textContent = '%'
  box.append(input, unit)
  pill.appendChild(box)
  const paint = (pct: number | null) => {
    for (const b of btns) b.classList.toggle('on', pct !== null && Math.abs(Number(b.dataset.pct) - pct) <= 1)
    if (document.activeElement !== input) input.value = pct === null ? '' : String(pct)
  }
  const commit = () => {
    const v = Number(input.value)
    if (input.value.trim() !== '' && enabled()) apply(v)
  }
  input.addEventListener('keydown', (e) => {
    e.stopPropagation()
    if (e.key === 'Enter') {
      e.preventDefault()
      commit()
      input.blur()
    }
  })
  input.addEventListener('keyup', (e) => e.stopPropagation())
  input.addEventListener('blur', () => paint(current()))
  pill.addEventListener('mouseenter', () => paint(current()))
  window.setTimeout(() => paint(current()), 400)
  return pill
}

function buildImages(doc: import('@milkdown/kit/prose/model').Node): DecorationSet {
  const decos: Decoration[] = []
  let n = 0
  doc.descendants((node, pos) => {
    if (node.type.name !== 'image-block') return undefined
    const i = n++
    const st = getHide('image', i)
    const end = pos + node.nodeSize
    if (st === 'render') decos.push(Decoration.node(pos, end, { class: 'img-render-off' }))
    decos.push(Decoration.widget(end, (view, getPos) => imageBar(i, node, view, getPos as () => number | undefined), { side: -2, key: `imgbar-${i}-${st ?? 'x'}-${String(node.attrs.src ?? '').length}`, ignoreSelection: true }))
    if (st !== 'code') {
      const text = imageSource(node)
      decos.push(
        Decoration.widget(
          end,
          () => {
            const pre = document.createElement('pre')
            pre.className = 'img-src'
            pre.contentEditable = 'false'
            pre.textContent = text
            return pre
          },
          { side: -1, key: `imgsrc-${i}-${text}`, ignoreSelection: true }
        )
      )
    }
    return false
  })
  return DecorationSet.create(doc, decos)
}

export const imageToolsPlugin = $prose(
  () =>
    new Plugin({
      key: imgKey,
      state: {
        init: (_c, st) => buildImages(st.doc),
        apply: (tr, old) => (tr.docChanged || tr.getMeta(imgKey) === 'refresh' ? buildImages(tr.doc) : old)
      },
      props: {
        decorations(st) {
          return imgKey.getState(st)
        }
      }
    })
)

/* ------------------------------ Markdown 表格 → 試算表編輯器 ------------------------------ */
// 表格上方的「表格編輯器」按鈕：以 Univer 對話框編輯，完成後寫回成純 Markdown 表格（只存值，檔案仍是普通 .md）。

const tblKey = new PluginKey('inkwell-table-editor')

function chartBtn(view: EditorView, getPos: () => number | undefined): HTMLElement {
  const b = document.createElement('button')
  b.className = 'tbl-edit-btn'
  b.contentEditable = 'false'
  b.textContent = tr('插入圖表')
  b.title = tr('在這張表下面插入一個 ```chart 圖表（可改 type: bar／line／pie）')
  b.addEventListener('mousedown', (e) => e.preventDefault())
  b.addEventListener('click', (e) => {
    e.stopPropagation()
    const pos = getPos()
    if (pos === undefined) return
    const node = view.state.doc.nodeAt(pos)
    const t = listTables(view.state.doc).find((x) => x.pos === pos)
    if (!node || !t) return
    const g = tableToGrid(node).sheets[0]
    const cols = Math.max(1, ...g.rows.map((r) => r.length))
    let last = ''
    for (let n = cols; n > 0; n = Math.floor((n - 1) / 26)) last = String.fromCharCode(65 + ((n - 1) % 26)) + last
    const spec = `type: bar\ndata: t${t.index}!A1:${last}${g.rows.length}\ntitle: `
    const cb = view.state.schema.nodes.code_block
    if (!cb) return
    view.dispatch(view.state.tr.insert(pos + node.nodeSize, cb.create({ language: 'chart' }, view.state.schema.text(spec))).scrollIntoView())
  })
  return b
}

function tableBtn(view: EditorView, getPos: () => number | undefined): HTMLElement {
  const b = document.createElement('button')
  b.className = 'tbl-edit-btn'
  b.contentEditable = 'false'
  b.textContent = tr('表格編輯器')
  b.title = tr('用試算表編輯這張表（支援公式，完成後寫回 Markdown 表格）')
  b.addEventListener('mousedown', (e) => e.preventDefault())
  b.addEventListener('click', async (e) => {
    e.stopPropagation()
    const pos = getPos()
    if (pos === undefined) return
    const node = view.state.doc.nodeAt(pos)
    if (!node || node.type.name !== 'table') return
    const out = await editGridDialog(tableToGrid(node))
    if (!out) return
    const next = gridToTable(view.state.schema, out, node)
    const cur = view.state.doc.nodeAt(pos)
    if (!next || !cur || cur.type.name !== 'table') return
    view.dispatch(view.state.tr.replaceWith(pos, pos + cur.nodeSize, next))
  })
  return b
}

export const tableEditorPlugin = $prose(
  () =>
    new Plugin({
      key: tblKey,
      props: {
        decorations(st) {
          const decos: Decoration[] = []
          let n = 0
          st.doc.descendants((node, pos) => {
            if (node.type.name !== 'table') return
            decos.push(Decoration.widget(pos, (view, getPos) => tableBtn(view, getPos as () => number | undefined), { side: -2, key: `tbl-edit-${n}`, ignoreSelection: true }))
            decos.push(Decoration.widget(pos, (view, getPos) => chartBtn(view, getPos as () => number | undefined), { side: -1, key: `tbl-chart-${n++}`, ignoreSelection: true }))
            return false
          })
          return DecorationSet.create(st.doc, decos)
        }
      }
    })
)

/* ------------------------------ 選取時顯示層級 ------------------------------ */
// 選取文字時，在該段落最前面（左側邊界）顯示它的層級：H1…H6、正文、列表、引用、代碼。只是裝飾，不進入文件。

const levelKey = new PluginKey('inkwell-level')
export const levelPlugin = $prose(
  () =>
    new Plugin({
      key: levelKey,
      props: {
        decorations(st) {
          const sel = st.selection
          if (sel.empty || !sel.$from.parent.isTextblock) return null
          const $f = sel.$from
          let text = '正文'
          for (let d = $f.depth; d >= 0; d--) {
            const n = $f.node(d)
            const nm = n.type.name
            if (nm === 'heading') { text = `H${n.attrs.level}`; break }
            if (nm === 'code_block') { text = '代碼'; break }
            if (nm === 'list_item') { text = n.attrs?.checked != null ? '任務' : '列表'; break }
            if (nm === 'blockquote') { text = '引用'; break }
          }
          const el = () => {
            const i = document.createElement('span')
            i.className = 'level-tag'
            i.contentEditable = 'false'
            i.textContent = text
            return i
          }
          return DecorationSet.create(st.doc, [Decoration.widget($f.start(), el, { side: -1, key: `lvl-${text}-${$f.start()}`, ignoreSelection: true })])
        }
      }
    })
)
/* ------------------------------ 段落上鎖 ------------------------------ */
// 被鎖的段落（以純文字比對）不能被修改；邊界上新增段落仍可。上鎖資訊不在文件內。

interface LockState {
  texts: Set<string>
  decos: DecorationSet
  ranges: Range[]
}
const lockKey = new PluginKey<LockState>('inkwell-lock')

/** 協作：別人正在編輯的段落（純文字），在這台畫面上暫時唯讀；不寫進 locks.json */
let remoteLockTexts = new Set<string>()

function computeLocks(doc: import('@milkdown/kit/prose/model').Node, texts: Set<string>): LockState {
  const ranges: Range[] = []
  const decos: Decoration[] = []
  if (texts.size || remoteLockTexts.size) {
    doc.descendants((node, pos) => {
      if (!node.isTextblock) return true
      if (node.type.name !== 'code_block' && node.textContent.trim()) {
        const nt = normLock(node.textContent)
        const mine = texts.has(nt)
        const remote = remoteLockTexts.has(nt)
        if (mine || remote) {
          ranges.push({ from: pos, to: pos + node.nodeSize })
          decos.push(Decoration.node(pos, pos + node.nodeSize, { class: mine ? 'is-locked' : 'is-locked is-remote-locked' }))
        }
      }
      return false
    })
  }
  return { texts, ranges, decos: DecorationSet.create(doc, decos) }
}

let lockToastAt = 0
export const lockPlugin = $prose(
  () =>
    new Plugin<LockState>({
      key: lockKey,
      state: {
        init: (_c, st) => computeLocks(st.doc, new Set()),
        apply: (tr, old, _o, st) => {
          const meta = tr.getMeta(lockKey) as { texts: string[] } | undefined
          if (meta) return computeLocks(st.doc, new Set(meta.texts.map(normLock)))
          return tr.docChanged ? computeLocks(st.doc, old.texts) : old
        }
      },
      props: {
        decorations: (st) => lockKey.getState(st)?.decos
      },
      filterTransaction(tr, st) {
        if (!tr.docChanged) return true
        let rs = lockKey.getState(st)?.ranges ?? []
        if (!rs.length) return true
        for (const step of tr.steps) {
          const map = step.getMap()
          let hit = false
          map.forEach((os, oe) => {
            if (touchesLocked(os, oe, rs)) hit = true
          })
          if (hit) {
            if (Date.now() - lockToastAt > 1500) {
              lockToastAt = Date.now()
              window.dispatchEvent(new CustomEvent('inkwell-locked'))
            }
            return false
          }
          rs = rs.map((r) => ({ from: map.map(r.from, 1), to: map.map(r.to, -1) }))
        }
        return true
      }
    })
)

export function setLockTexts(view: EditorView, texts: string[]): void {
  if (view.isDestroyed) return
  try {
    view.dispatch(view.state.tr.setMeta(lockKey, { texts }).setMeta('addToHistory', false))
  } catch {
    /* 編輯器正在銷毀 */
  }
}

/** 協作：設定「別人正在編輯」的段落；回傳是否有變動 */
export function setRemoteLockTexts(view: EditorView, texts: string[]): void {
  const next = new Set(texts.map(normLock).filter(Boolean))
  if (next.size === remoteLockTexts.size && [...next].every((t) => remoteLockTexts.has(t))) return
  remoteLockTexts = next
  setLockTexts(view, [...(lockKey.getState(view.state)?.texts ?? [])])
}

/** 游標所在文字段落的純文字（協作用來告訴別人「我在改這一段」）；不在文字段落回空字串 */
export function blockTextAtCaret(view: EditorView): string {
  if (view.isDestroyed) return ''
  const { $from } = view.state.selection
  const b = $from.parent
  return b.isTextblock && b.type.name !== 'code_block' ? normLock(b.textContent) : ''
}

/** 游標所在段落目前是否被鎖定（給功能區顯示「段落解鎖」用） */
export function isLockedAtCaret(view: EditorView): boolean {
  if (view.isDestroyed) return false
  const { $from } = view.state.selection
  const block = $from.parent
  if (!block.isTextblock || !block.textContent.trim()) return false
  return !!lockKey.getState(view.state)?.texts.has(normLock(block.textContent))
}

/** 切換游標所在段落的鎖定狀態；回傳新狀態與段落文字，找不到可鎖的段落回傳 null */
export function toggleLockAtCaret(view: EditorView): { locked: boolean; text: string; texts: string[] } | null {
  const { $from } = view.state.selection
  const block = $from.parent
  if (!block.isTextblock || block.type.name === 'code_block' || !block.textContent.trim()) return null
  const st = lockKey.getState(view.state)
  const texts = new Set(st?.texts ?? [])
  const t = normLock(block.textContent)
  const locked = !texts.has(t)
  if (locked) texts.add(t)
  else texts.delete(t)
  setLockTexts(view, [...texts])
  return { locked, text: block.textContent, texts: [...texts] }
}

/**
 * 渲染模式行號：獨立於 .md 原始碼行號，也獨立於程式碼塊自己的行號（程式碼塊內部由 CodeMirror 從 1 起算）。
 * 規則：號碼＝這個區塊在 .md 源碼裡的真實行號；沒有畫面對應的空行與續行，按行號比例補在區塊之間，所以 1、2、3… 全部都顯示。
 * 程式碼塊／數學塊／表格／分隔線各算一個；空段落不算、不跳號。號碼畫在疊層裡，不受清單縮排影響。
 */
export const blockLinePlugin = $prose((ctx) => {
  const key = new PluginKey('inkwell-block-lines')
  const SOLID = new Set(['code_block', 'math_block', 'table', 'hr', 'horizontal_rule', 'inkwell_front_matter', 'front_matter', 'toc'])
  // 回傳每個要標號的區塊位置與它在「源碼」裡的真實行號（用序列化結果推算，和源碼模式的行號對得上）
  const collect = (doc: any): { pos: number; line: number }[] & { total?: number } => {
    const out: { pos: number; line: number }[] & { total?: number } = []
    let ser: ((n: any) => string) | null = null
    try {
      const f = ctx.get(serializerCtx)
      if (f && doc.childCount <= 400) ser = f
    } catch {
      ser = null
    }
    let cur = 1
    let seq = 1
    doc.forEach((top: any, off: number) => {
      const start = cur
      let lines = 1
      if (ser) {
        try {
          const md = String(ser(doc.type.create(null, top))).replace(/\n+$/, '')
          lines = md ? md.split('\n').length : 1
        } catch {
          ser = null
        }
      }
      const step = top.type.name === 'blockquote' ? 2 : 1
      let k = 0
      const add = (pos: number) => {
        if (out.length >= 2500) return
        out.push({ pos, line: ser ? start + Math.min(k * step, Math.max(0, lines - 1)) : seq })
        k++
        seq++
      }
      const base = off
      const walk = (n: any, pos: number) => {
        if (SOLID.has(n.type.name)) {
          add(pos)
          return
        }
        if (n.isTextblock) {
          if (n.textContent.trim() || n.childCount > 0) add(pos)
          return
        }
        if (n.isLeaf && !n.isInline) {
          add(pos)
          return
        }
        n.forEach((c: any, o: number) => walk(c, pos + 1 + o))
      }
      walk(top, base)
      cur = start + lines + 1
    })
    out.total = ser ? Math.max(1, cur - 2) : undefined
    return out
  }
  return new Plugin({
    key,
    view(view) {
      // 行號欄掛在捲動容器（.editor-scroll）上：一般渲染模式緊貼左側側邊欄右緣；源碼＋預覽時改掛在預覽窗格的左緣（左右互換時跟著預覽走）；內容捲動時一起捲
      const host = (view.dom.closest('.src-pane') ?? view.dom.closest('.editor-scroll') ?? view.dom.parentElement) as HTMLElement | null
      if (!host) return {}
      if (getComputedStyle(host).position === 'static') host.style.position = 'relative'
      const gutter = document.createElement('div')
      gutter.className = 'wys-gutter'
      gutter.setAttribute('aria-hidden', 'true')
      host.appendChild(gutter)
      let positions: ({ pos: number; line: number }[] & { total?: number }) = []
      let doc: any = null
      let raf = 0
      const enabled = () => document.body.classList.contains('show-ln-wys')
      const draw = () => {
        raf = 0
        if (!enabled() || view.isDestroyed) {
          gutter.textContent = ''
          gutter.classList.remove('has-ln')
          return
        }
        if (doc !== view.state.doc) {
          doc = view.state.doc
          positions = doc.content.size > 600_000 ? [] : collect(doc)
        }
        const hostRect = host.getBoundingClientRect()
        const scrollTop = host.scrollTop
        // 目前編輯的那一行：游標所在的最近一個有號碼的區塊
        const head = view.state.selection.from
        let active = -1
        for (let i = 0; i < positions.length; i++) {
          if (positions[i].pos <= head) active = i
          else break
        }
        const frag = document.createDocumentFragment()
        const put = (text: string, top: number, h: number, cls: string) => {
          const d = document.createElement('div')
          d.className = cls
          d.textContent = text
          d.style.cssText = `top:${top}px;height:${h}px;line-height:${h}px`
          frag.appendChild(d)
        }
        // 先量出每個有 DOM 的區塊（錨點），再把沒有 DOM 的空行／續行按行號比例補在錨點之間，讓 1、2、3… 一個都不少
        const anchors: { line: number; y: number; h: number; on: boolean }[] = []
        positions.forEach(({ pos, line }, i) => {
          const el = view.nodeDOM(pos) as HTMLElement | null
          if (!el || el.nodeType !== 1) return
          const r = el.getBoundingClientRect()
          if (!r.height) return
          const lh = parseFloat(getComputedStyle(el).lineHeight) || 24
          anchors.push({ line, y: r.top - hostRect.top + scrollTop, h: Math.min(lh, r.height), on: i === active })
        })
        const total = positions.total
        if (total && anchors.length && total <= 5000) {
          const seen = new Set<number>()
          const first = anchors[0]
          for (let n = Math.max(1, first.line - 200); n < first.line; n++) put(String(n), Math.max(0, first.y - (first.line - n) * first.h), first.h, 'wys-ln gap')
          anchors.forEach((a, i) => {
            if (!seen.has(a.line)) put(String(a.line), a.y, a.h, a.on ? 'wys-ln on' : 'wys-ln')
            seen.add(a.line)
            const nx = anchors[i + 1]
            if (nx && nx.line - a.line > 1) {
              const g = nx.line - a.line
              for (let n = a.line + 1; n < nx.line; n++) {
                if (seen.has(n)) continue
                seen.add(n)
                put(String(n), a.y + ((nx.y - a.y) * (n - a.line)) / g, a.h, 'wys-ln gap')
              }
            }
          })
          const last = anchors[anchors.length - 1]
          for (let n = last.line + 1; n <= total; n++) if (!seen.has(n)) put(String(n), last.y + (n - last.line) * last.h, last.h, 'wys-ln gap')
        } else {
          anchors.forEach((a) => put(String(a.line), a.y, a.h, a.on ? 'wys-ln on' : 'wys-ln'))
        }
        gutter.textContent = ''
        gutter.appendChild(frag)
        // 只有真的畫出號碼的那一份（作用中的編輯器）才拉出整欄高度與分隔線
        const has = gutter.childElementCount > 0
        gutter.classList.toggle('has-ln', has)
        gutter.style.height = has ? `${host.scrollHeight}px` : '0'
      }
      const schedule = () => {
        if (!raf) raf = requestAnimationFrame(draw)
      }
      const ro = new ResizeObserver(schedule)
      ro.observe(view.dom)
      const mo = new MutationObserver(schedule)
      mo.observe(document.body, { attributes: true, attributeFilter: ['class'] })
      window.addEventListener('resize', schedule)
      schedule()
      return {
        update: schedule,
        destroy() {
          if (raf) cancelAnimationFrame(raf)
          ro.disconnect()
          mo.disconnect()
          window.removeEventListener('resize', schedule)
          gutter.remove()
        }
      }
    }
  })
})

export const extraPlugins = [
  blockLinePlugin,
  lensPlugin,
  mathHoverPlugin,
  frontMatterRemark,
  tocRemark,
  frontMatterNode,
  footnoteRefNode,
  footnoteDefNode,
  footnoteInputRule,
  footnoteTextRemark,
  tocNode,
  tocView,
  tocRefreshPlugin,
  calloutRemark,
  calcRemark,
  inlineExtRemark,
  bilingualRemark,
  biColNode,
  biBlockNode,
  calloutPlugin,
  mermaidPlugin,
  univerPlugin,
  tableEditorPlugin,
  bindingsPlugin,
  chartPlugin,
  sonifyPlugin,
  captionsPlugin,
  imageToolsPlugin,
  demoFillPlugin,
  lockPlugin,
  levelPlugin,
  flashPlugin,
  tableUiPlugin,
  tableFxPlugin,
  musicPlugin,
  voicePlugin,
  notesMarksPlugin,
  runUiPlugin,
  calcPlugin,
  inlineExtPlugin,
  footnoteTipPlugin,
  frontMatterBadgePlugin,
  weightPlugin
].flat()
