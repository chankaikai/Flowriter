/** 全域替換：純函式。把「找什麼、換成什麼」變成正規式，並逐行列出每一處變動供預覽。不碰檔案。 */
export interface ReplaceOpts {
  regex: boolean
  caseSensitive: boolean
}

export interface LineChange {
  line: number
  before: string
  after: string
}

/** 建立搜尋用的正規式；空字串或語法錯誤回傳 null（錯誤原因放在 err） */
export function buildPattern(q: string, o: ReplaceOpts): { re: RegExp | null; err: string } {
  if (!q) return { re: null, err: '' }
  const src = o.regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  try {
    const re = new RegExp(src, 'g' + (o.caseSensitive ? '' : 'i') + 'u')
    // 會匹配空字串的式子（如 a*）會把文件每個縫都換掉，直接拒絕
    if (re.test('')) return { re: null, err: 'empty' }
    return { re, err: '' }
  } catch (e) {
    return { re: null, err: String((e as Error).message || e) }
  }
}

/** 一般模式照字面換（$ 不特殊）；正規式模式支援 $1、$& */
export function replaceText(text: string, re: RegExp, repl: string, o: ReplaceOpts): { text: string; count: number } {
  let count = 0
  for (const _ of text.matchAll(re)) count++
  if (!count) return { text, count: 0 }
  return { text: o.regex ? text.replace(re, repl) : text.replace(re, () => repl), count }
}

/** 逐行預覽：回傳有變動的行（最多 limit 行），以及全文共幾處 */
export function previewChanges(text: string, re: RegExp, repl: string, o: ReplaceOpts, limit = 50): { total: number; lines: LineChange[] } {
  const lines = text.split('\n')
  const out: LineChange[] = []
  let total = 0
  for (let i = 0; i < lines.length; i++) {
    const r = replaceText(lines[i], re, repl, o)
    if (!r.count) continue
    total += r.count
    if (out.length < limit) out.push({ line: i + 1, before: lines[i].trim().slice(0, 160), after: r.text.trim().slice(0, 160) })
  }
  return { total, lines: out }
}
