import { describe, expect, it } from 'vitest'
import { getHide, setHide, hiddenModeFor } from '../../src/renderer/src/editor/blockTools'

describe('block hide registry', () => {
  it('defaults: univer/image hide code, others show both', () => {
    expect(getHide('univer', 0)).toBe('code')
    expect(getHide('image', 3)).toBe('code')
    expect(getHide('mermaid', 0)).toBeUndefined()
  })
  it('only one side hidden at a time (single state)', () => {
    setHide('mermaid', 1, 'code')
    expect(hiddenModeFor('mermaid', 1)).toBe('code')
    setHide('mermaid', 1, 'render')
    expect(hiddenModeFor('mermaid', 1)).toBe('score')
    setHide('mermaid', 1, undefined)
    expect(hiddenModeFor('mermaid', 1)).toBeNull()
  })
  it('explicit show overrides default', () => {
    setHide('univer', 5, undefined)
    expect(getHide('univer', 5)).toBeUndefined()
  })
})
