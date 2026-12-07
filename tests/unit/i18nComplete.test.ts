import { describe, expect, it } from 'vitest'
import { DICTS } from '../../src/renderer/src/locales/lang'

// 每種語言都要翻齊：鍵以日文詞表為準（它與翻譯來源的 1440 條全集一致），{n} 佔位符必須一致。
const ph = (s: string): string => (s.match(/\{\d+\}/g) ?? []).sort().join(',')
const universe = Object.keys(DICTS.ja)

describe('i18n completeness', () => {
  for (const lang of Object.keys(DICTS)) {
    if (lang === 'zh-TW' || lang === 'zh-CN') continue // 兩個中文版：簡體缺的鍵由繁→簡自動轉換補上
    it(`${lang} has every key with matching placeholders`, () => {
      const d = DICTS[lang]
      const missing = universe.filter((k) => !d[k])
      expect(missing.slice(0, 10)).toEqual([])
      const bad = universe.filter((k) => ph(k) !== ph(d[k] ?? ''))
      expect(bad.slice(0, 10)).toEqual([])
    })
  }
})
