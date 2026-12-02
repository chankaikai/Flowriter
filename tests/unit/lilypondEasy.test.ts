import { describe, expect, it } from 'vitest'
import { easyToLily, toLilySource } from '../../src/renderer/src/lib/music/lilypondEasy'

describe('lilypond easy syntax', () => {
  it('passes formal lilypond through', () => {
    expect(toLilySource("\\score { c' }")).toContain('\\score')
  })
  it('converts notes, durations and octaves', () => {
    const out = easyToLily('調: G\n拍: 3/4\n右手: C D2 e/2 z | ^F,\'2 [CEG]2- |')
    expect(out).toContain('\\key g \\major')
    expect(out).toContain("c'4 d'2 e''8 r4")
    expect(out).toContain("fis'2")
    expect(out).toContain("<c' e' g'>2~")
  })
  it('piano staff + lyrics', () => {
    const out = easyToLily('右手: C C\n左手: C,2\n詞: 小 星')
    expect(out).toContain('PianoStaff')
    expect(out).toContain('\\clef bass')
    expect(out).toContain('\\lyricsto')
  })
  it('errors are readable', () => {
    expect(() => easyToLily('右手: H')).toThrow(/看不懂/)
    expect(() => easyToLily('foo')).toThrow(/不認得/)
    expect(() => easyToLily('右手: C5/3')).toThrow(/時值/)
  })
})
