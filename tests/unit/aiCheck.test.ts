import { describe, it, expect } from 'vitest'
import { buildCheckPrompt, parseCheckReply } from '@/lib/aiCheck'

describe('ai check', () => {
  it('parses issues, drops unknown blocks and empty fixes', () => {
    const raw = '```json\n{"issues":[{"block":2,"kind":"錯字","text":"帳號","fix":"應為「賬號」"},{"block":9,"kind":"語法","fix":"x"},{"block":2,"kind":"亂寫","text":"a","fix":"b"},{"block":2,"fix":""}]}\n```'
    const r = parseCheckReply(raw, new Set([1, 2]))!
    expect(r.length).toBe(2)
    expect(r[0]).toEqual({ block: 2, kind: '錯字', text: '帳號', fix: '應為「賬號」' })
    expect(r[1].kind).toBe('其他')
  })
  it('rejects non-json and wrong shapes; empty list is valid', () => {
    expect(parseCheckReply('沒有問題', new Set([1]))).toBeNull()
    expect(parseCheckReply('{"x":1}', new Set([1]))).toBeNull()
    expect(parseCheckReply('{"issues":[]}', new Set([1]))).toEqual([])
  })
  it('labels paragraphs by id', () => {
    expect(buildCheckPrompt({ items: [{ id: 3, text: 'abc' }], dropped: 0, truncated: 0 }).text).toBe('【3】abc')
  })
})

import { prepare as prep2, chunkPrepared as chunk2, NO_LIMITS as NL2 } from '../../src/renderer/src/lib/aiCheck'
describe('AI check covers the whole document', () => {
  it('keeps every paragraph and splits into batches', () => {
    const blocks = Array.from({ length: 500 }, (_, i) => ({ index: i, text: '這是第' + i + '段用來測試的較長文字內容。'.repeat(5) }))
    const p = prep2(blocks as never, NL2)
    expect(p.items.length).toBe(500)
    expect(p.dropped).toBe(0)
    const batches = chunk2(p, 2000)
    expect(batches.length).toBeGreaterThan(1)
    expect(batches.reduce((n, b) => n + b.items.length, 0)).toBe(500)
  })
})
