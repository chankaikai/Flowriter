import { describe, expect, it } from 'vitest'
import { colorFor, matches, parseNum, tableSig, type CfRule } from '../../src/renderer/src/lib/tableCf'

const R = (op: CfRule['op'], v: string, col = -1, color = '#e74c3c'): CfRule => ({ col, op, v, color })
describe('table conditional format', () => {
  it('parses numbers with separators and percent', () => {
    expect(parseNum('1,200')).toBe(1200)
    expect(parseNum(' 12% ')).toBe(12)
    expect(parseNum('abc')).toBeNull()
    expect(parseNum('')).toBeNull()
  })
  it('compares numerically, not as text', () => {
    expect(matches(R('gt', '9'), '10')).toBe(true)
    expect(matches(R('gt', '9'), 'x')).toBe(false)
    expect(matches(R('le', '5'), '5')).toBe(true)
  })
  it('text rules ignore case and empty rule needs blank cells', () => {
    expect(matches(R('has', '缺貨'), '目前缺貨中')).toBe(true)
    expect(matches(R('has', 'ok'), 'OK')).toBe(true)
    expect(matches(R('empty', ''), '  ')).toBe(true)
    expect(matches(R('eq', '是'), '是')).toBe(true)
  })
  it('first matching rule wins and column scoping works', () => {
    const rules = [R('gt', '100', 1, '#111111'), R('gt', '0', -1, '#222222')]
    expect(colorFor(rules, 1, '150')).toBe('#111111')
    expect(colorFor(rules, 0, '150')).toBe('#222222')
    expect(colorFor(rules, 0, '-3')).toBeNull()
  })
  it('signature depends on header text and width', () => {
    expect(tableSig(['a', 'b'])).not.toBe(tableSig(['a', 'b', 'c']))
    expect(tableSig([' a ', 'b'])).toBe(tableSig(['a', 'b']))
  })
})
