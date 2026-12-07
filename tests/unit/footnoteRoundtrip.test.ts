import { describe, expect, it } from 'vitest'
import { Editor, defaultValueCtx, parserCtx, serializerCtx, rootCtx } from '@milkdown/kit/core'
import { commonmark } from '@milkdown/kit/preset/commonmark'
import { gfm } from '@milkdown/kit/preset/gfm'
import { footnoteRefNode, footnoteDefNode, footnoteTextRemark } from '../../src/renderer/src/editor/extras'

// 腳註在「渲染 → 源碼 → 渲染」來回切換後不能變成純文字。
async function make(): Promise<Editor> {
  const root = document.createElement('div')
  document.body.appendChild(root)
  return Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root)
      ctx.set(defaultValueCtx, '')
    })
    .use(commonmark)
    .use(gfm)
    .use([footnoteRefNode, footnoteDefNode, footnoteTextRemark].flat())
    .create()
}

const count = (doc: any, name: string): number => {
  let n = 0
  doc.descendants((x: any) => {
    if (x.type.name === name) n++
  })
  return n
}

const CASES: Record<string, string> = {
  '空定義（截圖情境）': '[^1]\n\n[^1]:\n',
  '空定義＋零寬空格同一行': '[^1]\n\n[^1]: ​\n',
  '空定義＋零寬空格下一行': '[^1]\n\n[^1]:\n​\n',
  '有內容的定義': '正文[^1]\n\n[^1]: 註釋內容\n',
  '只有引用沒有定義': '正文[^a]\n'
}

describe('footnote round trip', () => {
  for (const [name, md] of Object.entries(CASES)) {
    it(name, async () => {
      const ed = await make()
      const { parse, ser } = ed.action((ctx) => ({ parse: ctx.get(parserCtx), ser: ctx.get(serializerCtx) }))
      const d1 = parse(md)
      const refs = count(d1, 'inkwell_fnref')
      const defs = count(d1, 'inkwell_fndef')
      expect(refs, String(d1)).toBeGreaterThan(0)
      if (md.includes(']:')) expect(defs).toBeGreaterThan(0)
      const md2 = ser(d1)
      const d2 = parse(md2)
      expect(count(d2, 'inkwell_fnref'), md2).toBe(refs)
      expect(count(d2, 'inkwell_fndef'), md2).toBe(defs)
      expect(ser(d2)).toBe(md2)
    })
  }
})
