/** 模板庫：內建模板（隨語言翻譯）＋使用者自存模板（存在本機 localStorage）。 */
import { tr } from './i18n'

export interface Template {
  id: string
  name: string
  md: string
  builtin: boolean
}

const KEY = 'fw.templates'
const MAX_USER = 100
const MAX_MD = 400_000

const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const H = (n: number, s: string) => `${'#'.repeat(n)} ${tr(s)}`
const L = (s: string) => `${tr(s)}`

/** 每個模板的文字都拆成短句各自過 tr()，這樣 12 種語言都能得到完整的模板 */
export function builtinTemplates(now = new Date()): Template[] {
  const d = today(now)
  const t = (id: string, name: string, lines: string[]): Template => ({ id, name: tr(name), md: lines.join('\n') + '\n', builtin: true })
  return [
    t('weekly', '週報', [H(1, '週報'), '', `${L('日期：')}${d}`, '', H(2, '本週完成'), '', '- ', '', H(2, '遇到的問題'), '', '- ', '', H(2, '下週計畫'), '', '- [ ] ']),
    t('meeting', '會議記錄', [H(1, '會議記錄'), '', H(2, '基本資訊'), '', `- ${L('主題：')}`, `- ${L('時間：')}${d}`, `- ${L('地點：')}`, `- ${L('與會者：')}`, '', H(2, '討論內容'), '', '- ', '', H(2, '決議'), '', '- ', '', H(2, '待辦事項'), '', '- [ ] ']),
    t('reading', '讀書筆記', [H(1, '書名'), '', `- ${L('作者：')}`, `- ${L('閱讀日期：')}${d}`, '', H(2, '內容摘要'), '', '', H(2, '精彩摘錄'), '', '> ', '', H(2, '我的想法'), '']),
    t('diary', '日記', [H(1, '日記') + ' ' + d, '', H(2, '今天發生的事'), '', '', H(2, '感受'), '', '', H(2, '明天想做'), '', '- [ ] ']),
    t('paper', '論文／報告框架', [H(1, '題目'), '', H(2, '摘要'), '', '', `**${L('關鍵詞')}**`, '', H(2, '引言'), '', '', H(2, '方法'), '', '', H(2, '結果與討論'), '', '', H(2, '結論'), '', '', H(2, '參考文獻'), ''])
  ]
}

export function loadUserTemplates(): Template[] {
  try {
    const j = JSON.parse(localStorage.getItem(KEY) || '[]')
    if (!Array.isArray(j)) return []
    return j.filter((x) => x && typeof x.id === 'string' && typeof x.name === 'string' && typeof x.md === 'string').map((x) => ({ id: x.id, name: x.name, md: x.md, builtin: false }))
  } catch {
    return []
  }
}

function store(list: Template[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.map(({ id, name, md }) => ({ id, name, md }))))
    return true
  } catch {
    return false
  }
}

/** 同名覆蓋；內容太大或存不下回傳 false */
export function saveUserTemplate(name: string, md: string): boolean {
  const n = name.trim().slice(0, 60)
  if (!n || md.length > MAX_MD) return false
  const rest = loadUserTemplates().filter((x) => x.name !== n)
  return store([{ id: 'u' + Date.now().toString(36), name: n, md, builtin: false }, ...rest].slice(0, MAX_USER))
}

export function removeUserTemplate(id: string): boolean {
  return store(loadUserTemplates().filter((x) => x.id !== id))
}
