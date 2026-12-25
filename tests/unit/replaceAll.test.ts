import { describe, expect, it } from 'vitest'
import { buildPattern, previewChanges, replaceText } from '../../src/renderer/src/lib/replaceAll'

const plain = { regex: false, caseSensitive: false }
describe('replaceAll', () => {
  it('replaces literally, treating $ and regex chars as plain text', () => {
    const { re } = buildPattern('a.b', plain)
    expect(replaceText('a.b axb A.B', re!, '$1', plain)).toEqual({ text: '$1 axb $1', count: 2 })
  })
  it('respects case sensitivity', () => {
    const { re } = buildPattern('Foo', { regex: false, caseSensitive: true })
    expect(replaceText('Foo foo FOO', re!, 'x', { regex: false, caseSensitive: true }).count).toBe(1)
  })
  it('regex mode expands capture groups', () => {
    const o = { regex: true, caseSensitive: false }
    const { re } = buildPattern('(\\d+)月(\\d+)日', o)
    expect(replaceText('3月5日，12月25日', re!, '$2/$1', o)).toEqual({ text: '5/3，25/12', count: 2 })
  })
  it('rejects empty and empty-matching patterns, and reports syntax errors', () => {
    expect(buildPattern('', plain).re).toBeNull()
    expect(buildPattern('a*', { regex: true, caseSensitive: false }).re).toBeNull()
    expect(buildPattern('(', { regex: true, caseSensitive: false }).err).not.toBe('')
  })
  it('previews changed lines with 1-based numbers', () => {
    const { re } = buildPattern('cat', plain)
    const p = previewChanges('x\nthe cat sat\ny\ncat cat', re!, 'dog', plain)
    expect(p.total).toBe(3)
    expect(p.lines.map((l) => l.line)).toEqual([2, 4])
    expect(p.lines[0].after).toBe('the dog sat')
  })
})
