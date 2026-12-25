/** 表格條件格式：規則的資料結構、存取（localStorage）與判斷。純邏輯，不碰編輯器。 */
export type CfOp = 'gt' | 'lt' | 'ge' | 'le' | 'eq' | 'ne' | 'has' | 'empty'
export interface CfRule {
  /** 第幾列（直向，從 0 起算）；-1＝所有列 */
  col: number
  op: CfOp
  v: string
  color: string
}

export const CF_OPS: [CfOp, string][] = [
  ['gt', '大於'],
  ['lt', '小於'],
  ['ge', '大於等於'],
  ['le', '小於等於'],
  ['eq', '等於'],
  ['ne', '不等於'],
  ['has', '包含文字'],
  ['empty', '是空的']
]
export const CF_COLORS = ['#e74c3c', '#f39c12', '#f1c40f', '#27ae60', '#3498db', '#9b59b6']

const KEY = 'fw.tablecf'
const OPS = new Set<string>(CF_OPS.map(([o]) => o))

/** 用「表頭文字＋欄數」認表格：同樣表頭的表格共用規則，換文件也不丟 */
export const tableSig = (header: string[]): string => `${header.length}:${header.map((h) => h.trim()).join('|')}`.slice(0, 200)

export const parseNum = (s: string): number | null => {
  const t = s.replace(/[,，\s]/g, '').replace(/%$/, '')
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(t)) return null
  return Number(t)
}

export function matches(r: CfRule, text: string): boolean {
  const t = text.trim()
  if (r.op === 'empty') return t === ''
  if (r.op === 'has') return r.v !== '' && t.toLowerCase().includes(r.v.toLowerCase())
  const a = parseNum(t)
  const b = parseNum(r.v)
  if (a !== null && b !== null) {
    switch (r.op) {
      case 'gt': return a > b
      case 'lt': return a < b
      case 'ge': return a >= b
      case 'le': return a <= b
      case 'eq': return a === b
      case 'ne': return a !== b
    }
  }
  if (r.op === 'eq') return t === r.v.trim()
  if (r.op === 'ne') return t !== r.v.trim() && t !== ''
  return false // 數值比較但格子不是數字：不上色
}

/** 同一格符合多條規則時，排在前面的優先 */
export function colorFor(rules: CfRule[], col: number, text: string): string | null {
  for (const r of rules) if ((r.col === -1 || r.col === col) && matches(r, text)) return r.color
  return null
}

let all: Record<string, CfRule[]> | null = null
let version = 0
export const cfVersion = () => version

function load(): Record<string, CfRule[]> {
  if (all) return all
  all = {}
  try {
    const j = JSON.parse(localStorage.getItem(KEY) || '{}')
    for (const [k, v] of Object.entries(j)) {
      if (!Array.isArray(v)) continue
      const rs = (v as CfRule[]).filter((r) => r && OPS.has(r.op) && Number.isInteger(r.col) && typeof r.v === 'string' && /^#[0-9a-f]{6}$/i.test(r.color))
      if (rs.length) all[k] = rs
    }
  } catch {
    /* 壞掉的資料當作沒有規則 */
  }
  return all
}

export const getRules = (sig: string): CfRule[] => load()[sig] ?? []

export function setRules(sig: string, rules: CfRule[]): void {
  const a = load()
  if (rules.length) a[sig] = rules.slice(0, 30)
  else delete a[sig]
  version++
  try {
    localStorage.setItem(KEY, JSON.stringify(a))
  } catch {
    /* 存不下就只在這次執行有效 */
  }
}
