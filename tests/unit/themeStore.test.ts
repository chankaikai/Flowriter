import { describe, expect, it } from 'vitest'
import { normalizePayload } from '../../src/renderer/src/lib/announce/core'
import { hasUpdate, installPatch, sortThemes, themeBytes, uninstallPatch } from '../../src/renderer/src/lib/themeStore'

const pal = { dark: true, bg: '#101010', side: '#181818', elev: '#202020', fg: '#eeeeee', accent: '#ff8800', alt: '#8800ff' }
const T = (o: Record<string, unknown>) => ({ id: 'a', name: '夜色', author: 'me', desc: { 'zh-TW': '好看' }, ts: 100, css: 'h1{color:red}', ...o })

describe('theme catalog', () => {
  it('normalizes entries, drops bad banners and duplicates', () => {
    const p = normalizePayload({ v: 1, themes: [T({ banner: 'javascript:alert(1)' }), T({}), T({ id: 'b', css: '', palette: pal, banner: 'data:image/png;base64,AAAA', stars: 4.46 }), T({ id: 'c', css: '' })] })
    expect(p.themes!.map((t) => t.id)).toEqual(['a', 'b'])
    expect(p.themes![0].banner).toBeUndefined()
    expect(p.themes![1].banner).toBe('data:image/png;base64,AAAA')
    expect(p.themes![1].stars).toBe(4.5)
  })
  it('rejects palettes with non-hex colors', () => {
    const p = normalizePayload({ v: 1, themes: [T({ palette: { ...pal, bg: 'red' } })] })
    expect(p.themes![0].palette).toBeUndefined()
  })
  it('sorts new first, top by stars, mine by install', () => {
    const l = normalizePayload({ v: 1, themes: [T({ id: 'x', ts: 1, featured: true, stars: 3 }), T({ id: 'y', ts: 5, stars: 5 }), T({ id: 'z', ts: 9 })] }).themes!
    expect(sortThemes(l, 'new', {}).map((t) => t.id)).toEqual(['z', 'y', 'x'])
    expect(sortThemes(l, 'top', {}).map((t) => t.id)).toEqual(['y', 'x'])
    expect(sortThemes(l, 'mine', { x: { ts: 1, prev: 'p' } }).map((t) => t.id)).toEqual(['x'])
  })
  it('install keeps one copy per theme and applies palette; uninstall restores', () => {
    const t = normalizePayload({ v: 1, themes: [T({ palette: pal })] }).themes![0]
    const a = installPatch(t, { customCss: '', theme: 'paper' }, 'paper')
    const b = installPatch(t, { customCss: a.patch.customCss as string, theme: 'custom' }, 'custom')
    expect((b.patch.customCss as string).match(/>>> 導入主題/g)).toHaveLength(1)
    expect(a.patch.theme).toBe('custom')
    const u = uninstallPatch(t, { customCss: a.patch.customCss as string, theme: 'custom' }, a.rec)
    expect(u.customCss).toBe('')
    expect(u.theme).toBe('paper')
  })
  it('update detection and size', () => {
    const t = normalizePayload({ v: 1, themes: [T({ ts: 200 })] }).themes![0]
    expect(hasUpdate(t, { a: { ts: 100, prev: '' } })).toBe(true)
    expect(hasUpdate(t, { a: { ts: 200, prev: '' } })).toBe(false)
    expect(themeBytes(t)).toBe(13)
  })
})
