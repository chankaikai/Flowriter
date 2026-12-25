import { describe, expect, it } from 'vitest'
import { eventsToMidi } from '../../src/renderer/src/lib/music/midiFile'
import { scoreHtml } from '../../src/renderer/src/lib/music/scorePdf'

const ev = (t: number, d: number, midi: number) => ({ t, d, midi })
describe('midi export', () => {
  it('writes a valid Format-0 header and track length', () => {
    const b = eventsToMidi([ev(0, 0.5, 60), ev(0.5, 0.5, 62)])
    expect(String.fromCharCode(...b.slice(0, 4))).toBe('MThd')
    expect([...b.slice(8, 14)]).toEqual([0, 0, 0, 1, 1, 0xe0]) // format 0, 1 track, 480 ppq
    expect(String.fromCharCode(...b.slice(14, 18))).toBe('MTrk')
    const len = (b[18] << 24) | (b[19] << 16) | (b[20] << 8) | b[21]
    expect(b.length).toBe(22 + len)
    expect([...b.slice(-3)]).toEqual([0xff, 0x2f, 0x00])
  })
  it('puts note-off before the next note-on at the same tick', () => {
    const b = [...eventsToMidi([ev(0, 1, 60), ev(1, 1, 60)])]
    const s = b.join(',')
    const off = s.indexOf('128,60,0'), on2 = s.lastIndexOf('144,60,90')
    expect(off).toBeGreaterThan(-1)
    expect(off).toBeLessThan(on2)
  })
  it('clamps pitches and skips junk events', () => {
    const b = eventsToMidi([ev(0, 1, 200), ev(NaN, 1, 60)])
    expect([...b].join(',')).toContain('144,127,90')
    expect([...b].join(',')).not.toContain('144,60,90')
  })
  it('lays one SVG per printed page', () => {
    const h = scoreHtml('a<b', ['<svg/>', '<svg/>'])
    expect(h.match(/<section/g)).toHaveLength(2)
    expect(h).toContain('a&lt;b')
  })
})
