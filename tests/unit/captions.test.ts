import { describe, expect, it } from 'vitest'
import { resolveCaptionsInMarkdown } from '../../src/renderer/src/lib/captions'

describe('captions', () => {
  it('numbers tables and figures separately and resolves refs', () => {
    const out = resolveCaptionsInMarkdown('表：各季銷售 {#tab:sales}\n\n見{@tab:sales}與{@fig:x}\n\n圖：趨勢 {#fig:x}')
    expect(out).toContain('**表 1**　各季銷售')
    expect(out).toContain('見表 1與圖 1')
    expect(out).toContain('**圖 1**　趨勢')
  })
  it('leaves code fences and unknown refs alone', () => {
    const out = resolveCaptionsInMarkdown('```\n表：不處理\n```\n{@tab:none}')
    expect(out).toContain('表：不處理')
    expect(out).toContain('{@tab:none}')
  })
})
