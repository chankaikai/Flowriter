import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DEMOS } from '../../src/renderer/src/lib/demos'

// 每個有示範的語言都必須出現在代碼塊的語言選單（Crepe CodeMirror languages）裡，新增語言時別漏掉。
describe('code block language list', () => {
  const src = readFileSync('src/renderer/src/editor/MarkdownEditor.tsx', 'utf8')
  const list = /languages: \[([^\]]+)\]/.exec(src)?.[1] ?? ''
  const defs = [...src.matchAll(/(?:plainLang\('(\w+)'|name: '(\w+)')/g)].map((m) => (m[1] ?? m[2]).toLowerCase())
  for (const d of DEMOS.filter((x) => x.lang && !['js', 'javascript', 'python', 'py', 'sql', 'mermaid'].includes(x.lang))) {
    it(`${d.lang} is defined and listed`, () => {
      expect(defs).toContain(d.lang)
      expect(list.toLowerCase()).toContain(d.lang === 'lilypond' ? 'lily_lang' : `${d.lang}_lang`)
    })
  }
})
