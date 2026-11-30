import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { EditorState, StateEffect, StateField } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  crosshairCursor,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  lineNumbers,
  keymap,
  rectangularSelection
} from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { languages } from '@codemirror/language-data'
import { openSearchPanel, search, selectNextOccurrence } from '@codemirror/search'
import { tags as t } from '@lezer/highlight'

import { locate, ordinalOf, snippetOf, stripMd, type CaretInfo } from '@/lib/caretMap'

export interface SourceHandle {
  getValue(): string
  /** 以最小差異換成新內容（保留游標與捲動）；預覽窗格回寫時用 */
  setValue(text: string): void
  focus(): void
  openSearch(): void
  scrollToLine(line: number): void
  caretInfo(): CaretInfo | null
  restoreCaretInfo(info: CaretInfo): void
  /** 找到文字並選取、捲動、高亮；重複呼叫會循環到下一處 */
  gotoText(text: string): boolean
  /** 跳到某一行（0 起算）並高亮該行 */
  gotoLine(line: number): boolean
}

const flashEffect = StateEffect.define<{ from: number; to: number; n: number } | null>()
const flashField = StateField.define<{ from: number; to: number; n: number } | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(flashEffect)) return e.value
    return v && tr.docChanged ? { ...v, from: tr.changes.mapPos(v.from), to: tr.changes.mapPos(v.to) } : v
  },
  provide: (f) =>
    EditorView.decorations.from(f, (v) =>
      v && v.to > v.from ? Decoration.set([Decoration.mark({ class: v.n % 2 ? 'flash-hit flash-b' : 'flash-hit' }).range(v.from, v.to)]) : Decoration.none
    )
})
let flashN = 0
const flashAt = (v: EditorView, from: number, to: number) => {
  v.dispatch({ effects: flashEffect.of({ from, to, n: ++flashN }) })
  window.setTimeout(() => {
    try {
      v.dispatch({ effects: flashEffect.of(null) })
    } catch {
      /* 編輯器已關閉 */
    }
  }, 2500)
}

interface Props {
  value: string
  onEdit(): void
}

// 以 class 輸出，顏色全部由 CSS 變數決定，所以三套主題自動適配
const highlight = HighlightStyle.define([
  { tag: t.heading, class: 'tok-heading' },
  { tag: t.strong, class: 'tok-strong' },
  { tag: t.emphasis, class: 'tok-em' },
  { tag: t.strikethrough, class: 'tok-strike' },
  { tag: [t.link, t.url], class: 'tok-link' },
  { tag: t.monospace, class: 'tok-mono' },
  { tag: t.quote, class: 'tok-quote' },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator], class: 'tok-mark' },
  { tag: [t.keyword, t.operatorKeyword, t.modifier], class: 'tok-keyword' },
  { tag: [t.string, t.regexp, t.special(t.string)], class: 'tok-string' },
  { tag: [t.number, t.bool, t.null, t.atom], class: 'tok-number' },
  { tag: [t.comment, t.lineComment, t.blockComment], class: 'tok-comment' },
  { tag: [t.function(t.variableName), t.definition(t.variableName), t.propertyName], class: 'tok-fn' },
  { tag: [t.typeName, t.className, t.tagName], class: 'tok-type' }
])

export const SourceEditor = forwardRef<SourceHandle, Props>(function SourceEditor(
  { value, onEdit },
  ref
) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onEdit)
  onChangeRef.current = onEdit

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: value,
        extensions: [
          history(),
          lineNumbers(),
          highlightActiveLineGutter(),
          drawSelection(),
          highlightActiveLine(),
          flashField,
          EditorState.allowMultipleSelections.of(true), // 多光標：Alt+點擊、Ctrl/⌘+D
          rectangularSelection(),
          crosshairCursor(),
          search({ top: true }),
          keymap.of([
            { key: 'Mod-d', run: selectNextOccurrence, preventDefault: true },
            indentWithTab,
            ...defaultKeymap,
            ...historyKeymap
          ]),
          markdown({ base: markdownLanguage, codeLanguages: languages }),
          syntaxHighlighting(highlight),
          EditorView.lineWrapping,
          EditorView.updateListener.of((u) => {
            if (u.docChanged) onChangeRef.current()
          })
        ]
      })
    })
    viewRef.current = view
    view.focus()
    return () => {
      view.destroy()
      viewRef.current = null
    }
    // 僅在掛載時以 value 初始化；之後內容由 CodeMirror 自己維護
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useImperativeHandle(ref, () => ({
    getValue: () => viewRef.current?.state.doc.toString() ?? '',
    setValue(text) {
      const v = viewRef.current
      if (!v) return
      const cur = v.state.doc.toString()
      if (cur === text) return
      let a = 0
      const max = Math.min(cur.length, text.length)
      while (a < max && cur.charCodeAt(a) === text.charCodeAt(a)) a++
      let b = 0
      while (b < max - a && cur.charCodeAt(cur.length - 1 - b) === text.charCodeAt(text.length - 1 - b)) b++
      v.dispatch({ changes: { from: a, to: cur.length - b, insert: text.slice(a, text.length - b) } })
    },
    focus: () => viewRef.current?.focus(),
    openSearch: () => {
      const v = viewRef.current
      if (v) openSearchPanel(v)
    },
    gotoText(text) {
      const v = viewRef.current
      const needle = text.trim().slice(0, 80)
      if (!v || !needle) return false
      const doc = v.state.doc.toString()
      const hits: number[] = []
      for (let at = doc.indexOf(needle); at >= 0; at = doc.indexOf(needle, at + 1)) hits.push(at)
      if (!hits.length) return false
      const sel = v.state.selection.main
      const k = hits.findIndex((x) => x === sel.from && x + needle.length === sel.to)
      const at = hits[k >= 0 ? (k + 1) % hits.length : 0]
      v.dispatch({ selection: { anchor: at, head: at + needle.length }, scrollIntoView: true })
      flashAt(v, at, at + needle.length)
      v.focus()
      return true
    },
    gotoLine(line) {
      const v = viewRef.current
      if (!v || line < 0 || line >= v.state.doc.lines) return false
      const l = v.state.doc.line(line + 1)
      v.dispatch({ selection: { anchor: l.from }, scrollIntoView: true })
      flashAt(v, l.from, Math.max(l.to, l.from + 1))
      v.focus()
      return true
    },
    caretInfo() {
      const v = viewRef.current
      if (!v) return null
      const head = v.state.selection.main.head
      const line = v.state.doc.lineAt(head)
      const plain = stripMd(line.text)
      const snippet = snippetOf(plain)
      const lead = line.text.length - plain.length
      const items: string[] = []
      for (let i = 1; i < line.number; i++) items.push(stripMd(v.state.doc.line(i).text))
      return {
        snippet,
        ordinal: snippet ? ordinalOf(items, items.length, snippet) : 0,
        col: Math.max(0, head - line.from - lead),
        frac: v.state.doc.length ? head / v.state.doc.length : 0
      }
    },
    restoreCaretInfo(info) {
      const v = viewRef.current
      if (!v) return
      const items: string[] = []
      for (let i = 1; i <= v.state.doc.lines; i++) items.push(stripMd(v.state.doc.line(i).text))
      const hit = locate(items, info.snippet, info.ordinal)
      let pos: number
      if (hit) {
        const l = v.state.doc.line(hit.item + 1)
        const lead = l.text.length - items[hit.item].length
        pos = Math.min(l.to, l.from + lead + hit.at + info.col)
      } else {
        pos = Math.round(info.frac * v.state.doc.length)
      }
      v.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) })
      v.focus()
    },
    scrollToLine(line) {
      const v = viewRef.current
      const sc = hostRef.current?.closest('.editor-scroll') as HTMLElement | null
      if (!v || !sc) return
      const l = v.state.doc.line(Math.max(1, Math.min(line + 1, v.state.doc.lines)))
      const block = v.lineBlockAt(l.from)
      const top = sc.scrollTop + (v.documentTop + block.top - sc.getBoundingClientRect().top) - 28
      sc.scrollTo({ top, behavior: 'smooth' })
      v.dispatch({ selection: { anchor: l.from } })
    }
  }))

  return <div ref={hostRef} className="source-root" />
})
