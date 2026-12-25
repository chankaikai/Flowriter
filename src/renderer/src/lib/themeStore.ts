/** 主題市場：安裝／移除／排序的純邏輯。目錄來自簽名公告檔（見 announce/core 的 ThemeEntry），沒有任何伺服器。 */
import type { ThemeEntry } from '@/lib/announce/core'
import { CUSTOM_THEME_ID } from '@/lib/themes'
import { importThemeCss, removeImported } from '@/lib/themeImport'

export type StoreTab = 'all' | 'new' | 'top' | 'mine'
export interface InstalledRec {
  /** 安裝時該主題的上架時間；比目錄新就代表有更新 */
  ts: number
  /** 安裝前使用的主題，移除時換回去 */
  prev: string
}
export type InstalledMap = Record<string, InstalledRec>

const KEY = 'fw.themes.inst'
const tag = (t: Pick<ThemeEntry, 'id' | 'name'>) => `市場·${t.name}·${t.id}`.slice(0, 40)

export function loadInstalled(): InstalledMap {
  try {
    const j = JSON.parse(localStorage.getItem(KEY) || '{}')
    const out: InstalledMap = {}
    for (const [k, v] of Object.entries(j as Record<string, InstalledRec>)) if (v && typeof v.ts === 'number' && typeof v.prev === 'string') out[k] = v
    return out
  } catch {
    return {}
  }
}
export function saveInstalled(m: InstalledMap): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(m))
  } catch {
    /* 存不下就只在這次執行有效 */
  }
}

/** 主題大小＝安裝後佔用的 CSS 位元組數 */
export const themeBytes = (t: ThemeEntry): number => new TextEncoder().encode(t.css).length
export const fmtBytes = (n: number): string => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(n < 10_240 ? 1 : 0)} KB`)
export const hasUpdate = (t: ThemeEntry, m: InstalledMap): boolean => !!m[t.id] && m[t.id].ts < t.ts

export function sortThemes(list: ThemeEntry[], tab: StoreTab, m: InstalledMap): ThemeEntry[] {
  const a = [...list]
  if (tab === 'mine') return a.filter((t) => m[t.id]).sort((x, y) => y.ts - x.ts)
  if (tab === 'top') return a.filter((t) => t.featured || (t.stars ?? 0) >= 4).sort((x, y) => (y.stars ?? 0) - (x.stars ?? 0) || y.ts - x.ts)
  return a.sort((x, y) => y.ts - x.ts) // all 與 new 都是新的在前；new 另外只取最近 30 天
}
export const isNew = (t: ThemeEntry, now = Date.now()): boolean => now - t.ts < 30 * 86_400_000

export interface SettingsSlice {
  customCss: string
  theme: string
}
/** 安裝（或更新）：樣式加進自訂 CSS（同一個主題只會留一份），有調色盤就一併套成自訂主題 */
export function installPatch(t: ThemeEntry, s: SettingsSlice, prevTheme: string): { patch: Record<string, unknown>; rec: InstalledRec } {
  const base = removeImported(s.customCss, tag(t))
  const css = t.css.trim() ? `${base}\n\n${importThemeCss(t.css, tag(t)).css}`.trim() : base
  const patch: Record<string, unknown> = { customCss: css }
  if (t.palette) {
    patch.customTheme = { ...t.palette }
    patch.theme = CUSTOM_THEME_ID
  }
  return { patch, rec: { ts: t.ts, prev: prevTheme } }
}
export function uninstallPatch(t: ThemeEntry, s: SettingsSlice, rec: InstalledRec): Record<string, unknown> {
  const patch: Record<string, unknown> = { customCss: removeImported(s.customCss, tag(t)) }
  if (t.palette && s.theme === CUSTOM_THEME_ID && rec.prev) patch.theme = rec.prev
  return patch
}
