import { describe, it, expect } from 'vitest'
import { normalizeWorkspace } from '../../src/renderer/src/lib/workspace'

describe('workspace layout normalization', () => {
  it('repairs broken data', () => {
    const w = normalizeWorkspace({ mode: { ai: 'float', bad: 'weird' }, float: { ai: { x: 'a', w: 99999 } }, width: { right: 5, left: 'x' }, tabs: ['ai', 'ai', 3] })
    expect(w.mode).toEqual({ ai: 'float' })
    expect(w.float.ai.w).toBe(1400)
    expect(w.width.right).toBe(260)
    expect(w.width.left).toBe(380)
    expect(w.tabs).toEqual(['ai'])
  })
  it('accepts empty input', () => {
    expect(normalizeWorkspace(null).tabs).toEqual([])
  })
})
