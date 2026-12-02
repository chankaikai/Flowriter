import { describe, expect, it } from 'vitest'
import { applyFrame, diffText, emptyData, finalText, insertedRange, parse, push, stepDelay, textAt, trim } from '../../src/renderer/src/lib/replay'

describe('replay', () => {
  it('diff then apply reproduces target', () => {
    for (const [a, b] of [['', 'abc'], ['abc', ''], ['hello world', 'hello brave world'], ['abcabc', 'abXabc'], ['同一句話', '同一句好話'], ['a😀b', 'a😁b']]) {
      const d = diffText(a, b)!
      expect(applyFrame(a, [0, d.at, d.del, d.ins])).toBe(b)
    }
    expect(diffText('x', 'x')).toBeNull()
  })
  it('push builds frames and textAt replays', () => {
    const d = emptyData('一', 1)
    push(d, '一二', 2)
    push(d, '一二三', 3)
    push(d, '一三', 4)
    expect(push(d, '一三', 5)).toBe(false)
    expect(d.frames).toHaveLength(3)
    expect([0, 1, 2, 3].map((k) => textAt(d, k))).toEqual(['一', '一二', '一二三', '一三'])
    expect(finalText(d)).toBe('一三')
    expect(insertedRange(d, 2)).toEqual([2, 3])
  })
  it('trim folds oldest frames into base without changing final text', () => {
    const d = emptyData('', 0)
    let s = ''
    for (let i = 1; i <= 50; i++) {
      s += String(i % 10)
      push(d, s, i)
    }
    const fin = finalText(d)
    expect(trim(d, 10)).toBe(40)
    expect(d.frames).toHaveLength(10)
    expect(finalText(d)).toBe(fin)
    expect(d.t0).toBe(40)
  })
  it('parse rejects garbage and stepDelay is clamped', () => {
    expect(parse('')).toBeNull()
    expect(parse('{"v":2}')).toBeNull()
    expect(parse('not json')).toBeNull()
    const d = emptyData('', 0)
    push(d, 'a', 10)
    push(d, 'ab', 1_000_000)
    expect(stepDelay(d, 1, 1)).toBe(12)
    expect(stepDelay(d, 2, 1)).toBe(500)
    expect(parse(JSON.stringify(d))).toEqual(d)
  })
})
