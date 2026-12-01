import { describe, expect, it } from 'vitest'
import { pathKey, samePath } from '../../src/renderer/src/lib/path'

describe('pathKey / samePath', () => {
  it('treats slash direction, trailing slash and \\\\?\\ prefix as the same file', () => {
    expect(samePath('C:\\Docs\\a.md', 'C:/Docs/a.md')).toBe(true)
    expect(samePath('/x/y/', '/x/y')).toBe(true)
    expect(pathKey('\\\\?\\C:\\x\\y.md')).toBe(pathKey('C:/x/y.md'))
  })
  it('different files are not the same; empty never matches', () => {
    expect(samePath('C:/a.md', 'C:/b.md')).toBe(false)
    expect(samePath(null, null)).toBe(false)
    expect(samePath('', '')).toBe(false)
  })
})
