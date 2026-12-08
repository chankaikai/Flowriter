import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../../src/renderer/src/lib/settings'
import { buildSettingsFile, parseSettingsFile } from '../../src/renderer/src/lib/settingsIO'

describe('settingsIO', () => {
  it('roundtrips portable keys and omits secrets', () => {
    const s = { ...DEFAULT_SETTINGS, accentColor: '#112233', aiKeys: { x: 'secret' } }
    const txt = buildSettingsFile(s, [{ name: 'a' }])
    expect(txt).not.toContain('secret')
    const r = parseSettingsFile(txt)!
    expect(r.settings.accentColor).toBe('#112233')
    expect(r.scenes).toHaveLength(1)
    expect('aiKeys' in r.settings).toBe(false)
  })
  it('rejects foreign files and bad types', () => {
    expect(parseSettingsFile('{}')).toBeNull()
    expect(parseSettingsFile('nope')).toBeNull()
    const bad = JSON.stringify({ app: 'Flowriter', kind: 'settings', version: 1, settings: { fontSize: 'big', aiKeys: { a: 'b' }, calloutColors: { tip: 'red', note: '#abcdef', zzz: '#000000' } } })
    const r = parseSettingsFile(bad)!
    expect('fontSize' in r.settings).toBe(false)
    expect('aiKeys' in r.settings).toBe(false)
    expect(r.settings.calloutColors).toEqual({ note: '#abcdef' })
  })
})
