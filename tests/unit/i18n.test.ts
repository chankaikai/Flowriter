import { describe, it, expect } from 'vitest'
import { I18N_KEYS, I18N_TABLES, LANGS, setLang, tr, trAuto, trKnown } from '@/lib/i18n'
import { DICTS, EN } from '@/locales/lang'
import { toSimplified } from '@/locales/t2s'
import { importThemeCss, listImported, removeImported } from '@/lib/themeImport'

describe('i18n', () => {
  it('every language has a translation for every key', () => {
    for (const [lang, arr] of Object.entries(I18N_TABLES)) {
      expect(arr.length).toBe(I18N_KEYS.length)
      expect(arr.every((s) => s.length > 0)).toBe(true)
      expect(LANGS.some((l) => l.id === lang)).toBe(true)
    }
    expect(LANGS.length).toBe(13)
  })
  it('translates known strings and passes unknown ones through', () => {
    setLang('en')
    expect(tr('檔案')).toBe('File')
    expect(tr('沒有這個字串')).toBe('沒有這個字串')
    setLang('zh-TW')
    expect(tr('檔案')).toBe('檔案')
  })
})

describe('i18n fallback', () => {
  it('every language translates; zh-CN converts', () => {
    setLang('fr')
    expect(tr('粗體')).toBe('Gras')
    setLang('en')
    expect(tr('粗體')).toBe('Bold')
    setLang('zh-CN')
    expect(tr('開啟檔案…')).toBe('打开文件…')
    expect(tr('儲存')).toBe('保存')
    setLang('zh-TW')
    expect(tr('粗體')).toBe('粗體')
  })
})

describe('language files', () => {
  it('every language is its own file, registered once and listed in LANGS', () => {
    for (const l of LANGS) expect(DICTS[l.id], l.id).toBeDefined()
    expect(Object.keys(DICTS).length).toBe(LANGS.length)
  })
  it('zh-CN is a complete table of the simplified language and has no leftover traditional characters', () => {
    const zh = DICTS['zh-CN']
    for (const k of Object.keys(EN)) expect(zh[k], k).toBeTruthy()
    const mixed = Object.entries(zh).filter(([, v]) => toSimplified(v) !== v).map(([k]) => k)
    expect(mixed).toEqual([])
  })
  it('non-Chinese languages only hold their own language (no CJK ideographs in values)', () => {
    for (const id of ['en', 'fr', 'de', 'es', 'it', 'pt', 'ru', 'ar', 'hi']) {
      const bad = Object.entries(DICTS[id]).filter(([, v]) => /[\u4e00-\u9fff]/.test(v)).map(([k]) => k)
      // 少數條目（例如「文A」「A/文」）本來就含漢字；其餘都不應該有
      expect(bad.filter((k) => !/文/.test(k)), id).toEqual([])
    }
  })
})

describe('theme import', () => {
  it('rewrites Typora and Obsidian selectors and strips external loads', () => {
    const r = importThemeCss('@import url(https://x.com/a.css);\n#write h1 { color: red; background: url(http://a/b.png) }\n.theme-dark .markdown-preview-view p { color: #eee }', 'my theme')
    expect(r.css).toContain('.editor-col .milkdown .ProseMirror h1')
    expect(r.css).toContain('[data-tone="dark"]')
    expect(r.css.includes('@import')).toBe(false)
    expect(r.css.includes('http')).toBe(false)
    expect(r.removedExternal).toBe(2)
  })
  it('lists and removes an imported theme', () => {
    const a = importThemeCss('#write{color:red}', 'a').css
    const b = importThemeCss('#write{color:blue}', 'b').css
    const all = `${a}\n${b}`
    expect(listImported(all)).toEqual(['a', 'b'])
    expect(listImported(removeImported(all, 'a'))).toEqual(['b'])
  })
})

describe('trAuto / trKnown', () => {
  it('translates already-formatted strings by template', () => {
    setLang('en')
    expect(trAuto('已匯出 3 張輪播圖')).toBe('Exported 3 carousel cards')
    expect(trAuto('已儲存')).toBe('Saved')
    expect(trAuto('完全沒有的句子')).toBe('完全沒有的句子')
    expect(trKnown('完全沒有的句子')).toBeNull()
    setLang('zh-TW')
    expect(trAuto('已儲存')).toBe('已儲存')
  })
})
