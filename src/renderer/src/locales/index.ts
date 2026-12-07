/**
 * 介面語言。語言清單與歡迎畫面的各國「你好」一致。
 * 翻譯範圍：選單列、功能區（分頁／群組／按鈕）、命令標題與提示、設定卡片標題。
 * 每種語言一個獨立檔案（lang/zh-TW、zh-CN、en、ja…），以繁體中文原文當鍵；非中文語言查不到的字串退回英文，再查不到就原樣顯示。
 * 簡體中文是完整詞表（lang/zh-CN.ts），不是執行時逐字轉換。
 */
export const LANGS = [
  { id: 'zh-TW', label: '繁體中文' },
  { id: 'zh-CN', label: '简体中文' },
  { id: 'en', label: 'English' },
  { id: 'ja', label: '日本語' },
  { id: 'ko', label: '한국어' },
  { id: 'es', label: 'Español' },
  { id: 'fr', label: 'Français' },
  { id: 'de', label: 'Deutsch' },
  { id: 'it', label: 'Italiano' },
  { id: 'ru', label: 'Русский' },
  { id: 'ar', label: 'العربية' },
  { id: 'hi', label: 'हिन्दी' },
  { id: 'pt', label: 'Português' }
] as const
export type LangId = (typeof LANGS)[number]['id']

import { DICTS, EN } from './lang'
import { MENU_KEYS } from './keys'
import { toSimplified } from './t2s'

/** 取目前語言的譯文：該語言詞表 → （非中文）英文 → undefined */
function lookup(zh: string, lang: string = current): string | undefined {
  const own = DICTS[lang]?.[zh]
  if (own) return own
  if (lang === 'zh-CN' || lang === 'zh-TW') return undefined
  return EN[zh]
}

/** 選單核心詞：每種語言一份陣列（給測試檢查「每個語言都翻齊」） */
export const I18N_KEYS = MENU_KEYS
export const I18N_TABLES: Record<string, string[]> = Object.fromEntries(
  Object.keys(DICTS)
    .filter((l) => l !== 'zh-TW')
    .map((l) => [l, MENU_KEYS.map((k) => DICTS[l][k] ?? '')])
)

let current: string = 'zh-TW'
export function setLang(id: string): void {
  current = id
  try {
    ;(window as unknown as { api?: { setUiLang?: (l: string) => void } }).api?.setUiLang?.(id)
  } catch {
    /* 非 Tauri 環境 */
  }
  try {
    window.dispatchEvent(new CustomEvent('inkwell-lang'))
  } catch {
    /* 非瀏覽器環境 */
  }
  try {
    document.documentElement.lang = id
  } catch {
    /* 非瀏覽器環境 */
  }
}
/** 帶參數的翻譯：原文用 {0}、{1} 當佔位符，翻譯後再代入 */
export function trf(zh: string, ...args: (string | number)[]): string {
  return tr(zh).replace(/\{(\d+)\}/g, (_m, i) => String(args[Number(i)] ?? ''))
}
export const getLang = (): string => current
/** 翻譯一個繁體中文原文；沒有對應就原樣回傳 */
export function tr(zh: string): string {
  if (current === 'zh-TW') return zh
  const hit = lookup(zh)
  if (hit) return hit
  // 簡體：詞表沒有的才是動態拼出來的字，用逐字轉換當後備；其他語言：查不到就顯示原文
  return current === 'zh-CN' ? toSimplified(zh) : zh
}

/* ---- 帶參數的自動翻譯：用在「已經組好字串」的地方（提示訊息、確認對話框） ---- */
let TEMPLATES: { re: RegExp; zh: string }[] | null = null
function templates(): { re: RegExp; zh: string }[] {
  if (TEMPLATES) return TEMPLATES
  const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const out: { re: RegExp; zh: string }[] = []
  for (const k of Object.keys(EN)) {
    if (!/\{\d+\}/.test(k)) continue
    const src = k.split(/(\{\d+\})/).map((p) => (/^\{\d+\}$/.test(p) ? '([\\s\\S]*?)' : esc(p))).join('')
    out.push({ re: new RegExp(`^${src}$`), zh: k })
  }
  return (TEMPLATES = out)
}
/**
 * 翻譯「已代入參數」的字串（例如 `已匯出 3 張輪播圖`）：先查整句，再用帶 {0} 的原文做樣式比對。
 * 繁體中文介面時原樣回傳；查不到也原樣回傳。
 */
export function trAuto(s: string): string {
  if (current === 'zh-TW' || !s) return s
  const hit = tr(s)
  if (hit !== s) return hit
  for (const { re, zh } of templates()) {
    const m = re.exec(s)
    if (m) {
      const tpl = tr(zh)
      return tpl.replace(/\{(\d+)\}/g, (_x, i) => m[Number(i) + 1] ?? '')
    }
  }
  return current === 'zh-CN' ? toSimplified(s) : s
}

/**
 * 只翻譯「翻譯表裡有的」字串（整句或帶 {0} 的樣式）；沒有就回 null。
 * 給 DOM 層全域翻譯用：寫作區與檔名不在表裡，所以不會被動到。
 */
export function trKnown(s: string): string | null {
  if (current === 'zh-TW') return null
  if (lookup(s) !== undefined) return tr(s)
  for (const { re, zh } of templates()) {
    const m = re.exec(s)
    if (m) {
      const tpl = tr(zh)
      return tpl.replace(/\{(\d+)\}/g, (_x, i) => m[Number(i) + 1] ?? '')
    }
  }
  return null
}
