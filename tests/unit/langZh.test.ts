import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { LANG_ZH } from '../../src/renderer/src/editor/langZh'

// 代碼塊語言清單裡自訂的語言都要有中文說明，新增語言時別漏掉。
describe('language dropdown zh names', () => {
  const src = readFileSync('src/renderer/src/editor/MarkdownEditor.tsx', 'utf8')
  const names = [...src.matchAll(/(?:plainLang\('(\w+)'|name: '(\w+)')/g)].map((m) => (m[1] ?? m[2]).toLowerCase())
  for (const n of new Set(names)) it(`${n} has a zh label`, () => expect(LANG_ZH[n]).toBeTruthy())
})
