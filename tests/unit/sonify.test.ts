import { describe, expect, it } from 'vitest'
import { buildSonify, midiToAbc, noteToMidi, parseSonifySpec, scaleNotes } from '../../src/renderer/src/lib/sonify'

const tables: any[] = [{ index: 1, names: ['銷售'], grid: { sheets: [{ rows: [['月', '額'], ['1', 10], ['2', 30], ['3', 20], ['4', '']] }] } }]

describe('sonify', () => {
  it('note names', () => {
    expect(noteToMidi('C4')).toBe(60)
    expect(noteToMidi('A4')).toBe(69)
    expect(noteToMidi('Bb3')).toBe(58)
    expect(midiToAbc(60)).toBe('C')
    expect(midiToAbc(72)).toBe('c')
    expect(midiToAbc(84)).toBe("c'")
    expect(midiToAbc(48)).toBe('C,')
    expect(midiToAbc(61)).toBe('^C')
  })
  it('spec defaults', () => {
    const s = parseSonifySpec('data: 銷售!B2:B4')
    expect(s.scale).toBe('pentatonic')
    expect([s.low, s.high, s.tempo]).toEqual([60, 84, 120])
    expect(scaleNotes(s).every((n) => [0, 2, 4, 7, 9].includes(n % 12))).toBe(true)
  })
  it('maps min→lowest, max→highest, blank→rest', () => {
    const r = buildSonify('data: 銷售!B2:B5', tables)
    if ('error' in r) throw new Error(r.error)
    expect(r.midis[0]).toBe(60)
    expect(r.midis[1]).toBe(84)
    expect(r.midis[3]).toBeNull()
    expect(r.events).toHaveLength(3)
    expect(r.abc).toContain('z')
  })
  it('errors', () => {
    expect('error' in (buildSonify('data: 沒有!A1:A2', tables) as any)).toBe(true)
    expect('error' in (buildSonify('title: x', tables) as any)).toBe(true)
  })
})
