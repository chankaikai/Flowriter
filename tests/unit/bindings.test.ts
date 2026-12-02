import { describe, expect, it } from 'vitest'
import { resolveBindingsInMarkdown } from '../../src/renderer/src/lib/bindings'

const md = '## 銷售\n\n| 季 | 額 |\n| - | - |\n| Q1 | 10 |\n| Q2 | 32 |\n\n合計 {{銷售!B2}}，總和 {{sum(t1!B2:B3)}}，缺 {{nope!A1}}\n'

describe('bindings', () => {
  it('reads cells and ranges from markdown tables', () => {
    const out = resolveBindingsInMarkdown(md)
    expect(out).toContain('合計 10')
    expect(out).toContain('總和 42')
    expect(out).toContain('{{nope!A1}}')
  })
  it('does not touch code fences', () => {
    expect(resolveBindingsInMarkdown('```\n{{t1!A1}}\n```\n')).toContain('{{t1!A1}}')
  })
})

describe('live bindings (interactive export)', () => {
  it('keeps a span with data so the runtime can recompute', async () => {
    const { resolveBindingsInMarkdown } = await import('../../src/renderer/src/lib/bindings')
    const md = '# 銷售\n\n| 季 | 額 |\n| --- | --- |\n| Q1 | 10 |\n| Q2 | 20 |\n\n合計 {{銷售!B2:B3}}。'
    const live = resolveBindingsInMarkdown(md.replace('{{銷售!B2:B3}}', '{{sum(銷售!B2:B3)}}'), true)
    expect(live).toContain('data-fw-bind')
    expect(live).toContain('>30</span>')
    expect(resolveBindingsInMarkdown(md.replace('{{銷售!B2:B3}}', '{{sum(銷售!B2:B3)}}'))).toContain('合計 30。')
  })
})
