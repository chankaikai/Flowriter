import { describe, expect, it } from 'vitest'
import { arrangeItems, moveInOrder } from '../../src/renderer/src/lib/ribbonLayout'

const items = [{ cmd: 'a', label: 'A' }, { cmd: 'b', label: 'B' }, { cmd: 'c', label: 'C' }] as any

describe('ribbonLayout', () => {
  it('keeps original order without layout', () => {
    expect(arrangeItems(items, 'x/y').map((i) => i.cmd)).toEqual(['a', 'b', 'c'])
  })
  it('applies order, unlisted go last', () => {
    const l = { hidden: [], order: { 'x/y': ['c', 'a'] } }
    expect(arrangeItems(items, 'x/y', l).map((i) => i.cmd)).toEqual(['c', 'a', 'b'])
  })
  it('hides', () => {
    expect(arrangeItems(items, 'x/y', { hidden: ['b'], order: {} }).map((i) => i.cmd)).toEqual(['a', 'c'])
  })
  it('moves', () => {
    expect(moveInOrder(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c'])
    expect(moveInOrder(['a', 'b', 'c'], 'a', -1)).toEqual(['a', 'b', 'c'])
  })
})
