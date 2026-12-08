import { CALLOUT_KEYS, DEFAULT_SETTINGS, type Settings } from './settings'

/** 可以匯出／匯入的設定（外觀與操作習慣）。刻意不含 AI 金鑰、檔案路徑等私人資料。 */
export const PORTABLE_KEYS: (keyof Settings)[] = [
  'theme', 'customTheme', 'fontFamily', 'fontSize', 'fontMap', 'lineHeight', 'paraGap', 'listLineHeight', 'maxWidth',
  'surfaceOpacity', 'winMaterial', 'translucent', 'lnCode', 'lnWysiwyg', 'lnSource', 'fnStyle', 'uiLang', 'typewriter',
  'appIcon', 'fileIconColor', 'calloutColors', 'calloutNames', 'calloutIcons', 'accentColor', 'uiRadius', 'uiDensity',
  'ribbonHidden', 'ribbonOrder', 'keyMap', 'codeTheme', 'cursorStyle', 'typewriterPos', 'customCss', 'glassBlur',
  'bgOn', 'bgOpacity', 'bgBlur'
] as (keyof Settings)[]

export interface SettingsFile {
  app: 'Flowriter'
  kind: 'settings'
  version: 1
  settings: Partial<Settings>
  scenes?: unknown[]
}

export function buildSettingsFile(s: Settings, scenes: unknown[] = []): string {
  const out: Record<string, unknown> = {}
  for (const k of PORTABLE_KEYS) if (k in s) out[k] = s[k]
  const f: SettingsFile = { app: 'Flowriter', kind: 'settings', version: 1, settings: out as Partial<Settings>, scenes }
  return JSON.stringify(f, null, 2)
}

/** 解析匯入檔：只收白名單內、型別和預設值一致的欄位；其他一律丟掉 */
export function parseSettingsFile(text: string): { settings: Partial<Settings>; scenes: unknown[] } | null {
  let j: any
  try {
    j = JSON.parse(text)
  } catch {
    return null
  }
  if (!j || j.app !== 'Flowriter' || j.kind !== 'settings' || typeof j.settings !== 'object' || !j.settings) return null
  const out: Record<string, unknown> = {}
  const def = DEFAULT_SETTINGS as unknown as Record<string, unknown>
  for (const k of PORTABLE_KEYS) {
    const v = j.settings[k as string]
    if (v === undefined || v === null) continue
    const d = def[k as string]
    if (d === undefined) {
      out[k as string] = v
      continue
    }
    if (typeof v !== typeof d || Array.isArray(v) !== Array.isArray(d)) continue
    out[k as string] = v
  }
  // 提示框顏色只收 #rrggbb
  const cc = out.calloutColors as Record<string, string> | undefined
  if (cc) out.calloutColors = Object.fromEntries(Object.entries(cc).filter(([k, v]) => CALLOUT_KEYS.includes(k) && /^#[0-9a-f]{6}$/i.test(String(v))))
  if (typeof out.customCss === 'string') out.customCss = (out.customCss as string).slice(0, 20000)
  const scenes = Array.isArray(j.scenes) ? j.scenes.slice(0, 24) : []
  return { settings: out as Partial<Settings>, scenes }
}
