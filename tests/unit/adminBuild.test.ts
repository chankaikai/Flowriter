import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
// @ts-expect-error 純 JS 腳本
import { build, catalog } from '../../scripts/build-admin.mjs'

describe('announce admin page', () => {
  it('tools/announce-admin.html is up to date (run: node scripts/build-admin.mjs)', () => {
    expect(readFileSync('tools/announce-admin.html', 'utf8')).toBe(build())
  })
  it('catalog lists real commands and guide commands', () => {
    const ids = (catalog() as { id: string }[]).map((c) => c.id)
    expect(ids).toContain('file.save')
    expect(ids).toContain('guide.univer')
    expect(ids.length).toBeGreaterThan(100)
  })
})
