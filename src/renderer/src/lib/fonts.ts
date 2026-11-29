/** 逐元素字型：各項留空＝跟隨「字體」預設；只影響渲染模式。 */
export type FontSlot = 'body' | 'heading' | 'list' | 'number' | 'table' | 'quote' | 'code'
export const FONT_SLOTS: { id: FontSlot; label: string }[] = [
  { id: 'body', label: '正文' },
  { id: 'heading', label: '標題' },
  { id: 'list', label: '清單' },
  { id: 'number', label: '編號／項目符號' },
  { id: 'table', label: '表格' },
  { id: 'quote', label: '引用' },
  { id: 'code', label: '代碼' }
]
export type FontMap = Partial<Record<FontSlot, string>>

const q = (name: string): string => `"${name.replace(/["\\]/g, '')}"`
/** 字型名稱 → CSS font-family（後面接預設字型當備援） */
export const familyCss = (name: string, fallback: string): string => `${q(name)}, ${fallback}`

let cache: string[] | null = null
const FALLBACK = ['Microsoft YaHei', 'Microsoft JhengHei', 'SimSun', 'SimHei', 'KaiTi', 'FangSong', 'PingFang SC', 'PingFang TC', 'Songti SC', 'Noto Sans CJK SC', 'Noto Serif CJK SC', 'Arial', 'Times New Roman', 'Georgia', 'Consolas', 'Courier New', 'Cambria', 'Calibri', 'Segoe UI']

/** 讀取系統已安裝的字型家族（Chromium 的 queryLocalFonts；失敗時給常見字型清單）。 */
export async function systemFonts(): Promise<string[]> {
  if (cache) return cache
  try {
    const fn = (window as unknown as { queryLocalFonts?: () => Promise<{ family: string }[]> }).queryLocalFonts
    if (fn) {
      const list = await fn.call(window)
      const set = new Set(list.map((f) => f.family))
      cache = [...set].sort((a, b) => a.localeCompare(b, 'zh'))
      if (cache.length) return cache
    }
  } catch {
    /* 沒有權限 */
  }
  cache = FALLBACK
  return cache
}

export const filterFonts = (all: string[], query: string): string[] => {
  const k = query.trim().toLowerCase()
  return k ? all.filter((f) => f.toLowerCase().includes(k)) : all
}
