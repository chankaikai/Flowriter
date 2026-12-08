import { describe, expect, it } from 'vitest'
import { applyKeyMap, findConflict, specFromEvent } from '../../src/renderer/src/lib/keyMap'

const cmds = [{ id: 'a', title: 'A', group: 'g', keys: ['Mod+B'], run() {} }, { id: 'b', title: 'B', group: 'g', run() {} }] as any

describe('keyMap', () => {
  it('overrides and disables', () => {
    expect(applyKeyMap(cmds, { b: ['Mod+K'] })[1].keys).toEqual(['Mod+K'])
    expect(applyKeyMap(cmds, { a: [] })[0].keys).toBeUndefined()
    expect(applyKeyMap(cmds)).toBe(cmds)
  })
  it('spec from event', () => {
    expect(specFromEvent({ code: 'KeyK', ctrlKey: true, metaKey: false, altKey: false, shiftKey: true })).toMatch(/K$/)
    expect(specFromEvent({ code: 'KeyK', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false })).toBeNull()
    expect(specFromEvent({ code: 'ShiftLeft', ctrlKey: true, metaKey: false, altKey: false, shiftKey: true })).toBeNull()
    expect(specFromEvent({ code: 'F8', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false })).toBe('F8')
  })
  it('finds conflict', () => {
    expect(findConflict(cmds, 'Mod+B', 'b')?.id).toBe('a')
    expect(findConflict(cmds, 'Mod+B', 'a')).toBeUndefined()
  })
})
