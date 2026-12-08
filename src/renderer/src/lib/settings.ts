import { iconPngBase64, paletteColor } from './iconGen'
import { calloutOverrides } from './calloutOverrides'
import { applyBackground } from './background'
import { loadCustomFonts } from './customFonts'
import { safeSpacing } from './spacing'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { FontMap } from './fonts'
import { familyCss } from './fonts'
import { THEMES, applyThemeVars, isDarkTheme, CUSTOM_THEME_ID, DEFAULT_CUSTOM, setCustomTheme, type CustomTheme } from './themes'
import { setLang } from './i18n'

export type ThemeName = 'system' | (string & {})
export type ResolvedTheme = string
export type SidebarTab = 'files' | 'outline' | 'search' | 'graph'

export const CALLOUT_KEYS = ['note', 'tip', 'important', 'warning', 'caution', 'info', 'danger', 'success', 'question', 'summary', 'quote']

export interface Settings {
  theme: ThemeName
  fontFamily: 'sans' | 'serif' | 'mono'
  /** 逐元素字型（渲染模式） */
  fontMap: FontMap
  fontSize: number
  lineHeight: number
  /** 段落間距（em）、清單行高（倍數）；lineHeight 是段落內（正文）行高 */
  paraGap: number
  listLineHeight: number
  maxWidth: number
  sidebarOpen: boolean
  sidebarTab: SidebarTab
  focusMode: boolean
  typewriter: boolean
  autosave: boolean
  /** 自動儲存間隔（秒）：0 = 即時（每次輸入後立刻儲存），否則 30 秒～6 小時 */
  autosaveSec: number
  /** 側邊欄寬度（可拖曳分隔線調整） */
  sidebarWidth: number
  /** 全域快捷鍵叫出收件匣小視窗 */
  inboxShortcut: boolean
  /** 介面語言（外框範圍，見 i18n.ts） */
  uiLang: string
  /** 源碼模式的檢視方式：僅源碼／源碼＋預覽 */
  srcLayout: 'only' | 'split'
  /** 分割檢視時預覽在左 */
  srcSwap: boolean
  /** 分割檢視左窗格比例 */
  srcRatio: number
  /** 行號：代碼塊、渲染模式（每個區塊在 .md 的起始行）、源碼模式，可分開開關 */
  lnCode: boolean
  lnWysiwyg: boolean
  lnSource: boolean
  /** 軟體圖示（'default' 或色盤 id）與 .md 檔案圖示顏色 */
  appIcon: string
  /** 提示框各類型顏色（空＝用預設） */
  calloutColors: Record<string, string>
  /** 強調色覆蓋（空＝跟隨主題）、圓角、密度 */
  accentColor: string
  uiRadius: 'sharp' | 'normal' | 'round'
  uiDensity: 'compact' | 'normal' | 'roomy'
  /** 功能區：隱藏的指令與各群組自訂順序 */
  ribbonHidden: string[]
  /** 自訂快捷鍵 */
  keyMap: Record<string, string[]>
  /** 提示框自訂名稱／圖示 */
  calloutNames: Record<string, string>
  calloutIcons: Record<string, string>
  /** 游標形狀（渲染模式）、打字機模式的游標行位置（視窗高度比例） */
  cursorStyle: 'line' | 'block' | 'underscore'
  typewriterPos: number
  /** 自訂 CSS 片段 */
  customCss: string
  /** 毛玻璃模糊強度（px） */
  glassBlur: number
  /** 背景圖（圖片本身存在 IndexedDB） */
  bgOn: boolean
  bgOpacity: number
  bgBlur: number
  /** 代碼高亮配色：auto＝跟隨主題 */
  codeTheme: string
  ribbonOrder: Record<string, string[]>
  fileIconColor: string
  /** 腳註引用的樣式與是否顯示編號 */
  fnStyle: 'bracket' | 'plain' | 'paren'
  fnNumbers: boolean
  /** 語音轉文字用的模型名稱（OpenAI 相容 /audio/transcriptions），例如 whisper-1、FunAudioLLM/SenseVoiceSmall */
  sttModel: string
  translucent: boolean
  surfaceOpacity: number
  winMaterial: 'acrylic' | 'mica'
  customCss: string
  /** 連結關係圖顯示位置 */
  graphPlace: 'dialog' | 'sidebar' | 'window'
  /** 時光機：版本數量上限（10–2000） */
  histKeep: number
  /** 版本／段落回滾／垃圾桶各自的保留天數（0＝不限） */
  histRetainDays: number
  paraRetainDays: number
  trashRetainDays: number
  /** 自訂主題的顏色 */
  customTheme: CustomTheme
  autoTheme: boolean
  inkRipple: boolean
  dailyGoal: number
  aiProvider: string
  aiKeys: Record<string, string>
  aiModels: Record<string, string>
  aiBaseUrls: Record<string, string>
  /** AI 回覆長度上限（token）。推理模型思考很長，需要調大 */
  aiMaxTokens: number
  lastFolder: string | null
  /** 重新開啟軟體時：還原上次的分頁，或只開一個空白未儲存文件 */
  startupDoc: 'last' | 'blank'
}

const KEY = 'inkwell.settings.v1'

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  fontFamily: 'sans',
  fontMap: {},
  fontSize: 17,
  lineHeight: 1.85,
  paraGap: 0.85,
  listLineHeight: 1.85,
  maxWidth: 760,
  sidebarOpen: true,
  sidebarTab: 'files',
  focusMode: false,
  typewriter: false,
  autosave: true,
  autosaveSec: 0,
  sidebarWidth: 264,
  inboxShortcut: false,
  uiLang: 'zh-TW',
  srcLayout: 'only',
  srcSwap: false,
  srcRatio: 0.5,
  lnCode: true,
  lnWysiwyg: false,
  lnSource: true,
  appIcon: 'default',
  calloutColors: {},
  accentColor: '',
  uiRadius: 'normal',
  uiDensity: 'normal',
  ribbonHidden: [],
  keyMap: {},
  calloutNames: {},
  calloutIcons: {},
  cursorStyle: 'line',
  typewriterPos: 0.4,
  customCss: '',
  glassBlur: 24,
  bgOn: false,
  bgOpacity: 0.25,
  bgBlur: 0,
  codeTheme: 'auto',
  ribbonOrder: {},
  fileIconColor: '#1696aa',
  fnStyle: 'bracket',
  fnNumbers: true,
  sttModel: 'whisper-1',
  translucent: true,
  surfaceOpacity: 0.72,
  winMaterial: 'acrylic',
  customCss: '',
  graphPlace: 'dialog',
  histKeep: 200,
  histRetainDays: 0,
  paraRetainDays: 0,
  trashRetainDays: 0,
  customTheme: DEFAULT_CUSTOM,
  autoTheme: false,
  inkRipple: true,
  dailyGoal: 800,
  aiProvider: 'anthropic',
  aiKeys: {},
  aiModels: {},
  aiBaseUrls: {},
  aiMaxTokens: 4096,
  lastFolder: null,
  startupDoc: 'last'
}

export function loadSettings(): Settings {
  try {
    const j = JSON.parse(localStorage.getItem(KEY) || '{}')
    // 舊版只有單一 Claude 金鑰：搬到新的分服務商結構
    if (j.aiKey && !j.aiKeys) {
      j.aiKeys = { anthropic: j.aiKey }
      if (j.aiModel) j.aiModels = { anthropic: j.aiModel }
    }
    if (typeof j.showLineNumbers === 'boolean') {
      if (j.lnCode === undefined) j.lnCode = j.showLineNumbers
      if (j.lnSource === undefined) j.lnSource = j.showLineNumbers
    }
    delete j.showLineNumbers
    delete j.aiKey
    delete j.aiModel
    return { ...DEFAULT_SETTINGS, ...j }
  } catch {
    return DEFAULT_SETTINGS
  }
}

export function useSettings() {
  const [s, setS] = useState<Settings>(loadSettings)
  const update = useCallback((patch: Partial<Settings>) => {
    setS((prev) => {
      const next = { ...prev, ...patch }
      try {
        localStorage.setItem(KEY, JSON.stringify(next))
      } catch {
        /* 儲存空間不可用時忽略 */
      }
      return next
    })
  }, [])
  return [s, update] as const
}

const FONTS = {
  sans: `'Inter Variable', 'PingFang TC', 'Microsoft JhengHei', 'Noto Sans TC', system-ui, sans-serif`,
  serif: `'Source Serif 4 Variable', 'Songti TC', 'Noto Serif TC', 'PMingLiU', Georgia, serif`,
  mono: `'JetBrains Mono Variable', 'SF Mono', Consolas, 'PingFang TC', 'Microsoft JhengHei', monospace`
}

/** 將設定套用到 DOM，回傳實際生效的主題（system 會依系統深淺色解析）。 */
export function useApplySettings(s: Settings, materialSupported: boolean): ResolvedTheme {
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia('(prefers-color-scheme: dark)').matches
  )
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const h = (e: MediaQueryListEvent) => setSystemDark(e.matches)
    mq.addEventListener('change', h)
    return () => mq.removeEventListener('change', h)
  }, [])

  // 依時段自動換主題：每分鐘檢查一次
  const [hour, setHour] = useState(() => new Date().getHours())
  useEffect(() => {
    if (!s.autoTheme) return
    const id = window.setInterval(() => setHour(new Date().getHours()), 60_000)
    setHour(new Date().getHours())
    return () => window.clearInterval(id)
  }, [s.autoTheme])
  const byClock: ResolvedTheme = hour >= 7 && hour < 17 ? 'light' : hour >= 17 && hour < 20 ? 'sepia' : 'dark'

  const resolved: ResolvedTheme = s.autoTheme
    ? byClock
    : s.theme === 'system'
      ? systemDark
        ? 'dark'
        : 'light'
      : s.theme === CUSTOM_THEME_ID || THEMES.some((t) => t.id === s.theme)
        ? s.theme
        : 'light'
  const prevTheme = useRef<ResolvedTheme | null>(null)
  const translucentActive = materialSupported && s.translucent

  useEffect(() => {
    const root = document.documentElement
    // 切換主題時短暫開啟全域過渡，平時關閉以免影響輸入效能
    if (prevTheme.current && prevTheme.current !== resolved) {
      root.classList.add('theme-anim')
      window.setTimeout(() => root.classList.remove('theme-anim'), 450)
    }
    prevTheme.current = resolved
    root.dataset.theme = resolved
    setCustomTheme(s.customTheme ?? DEFAULT_CUSTOM)
    applyThemeVars(root, resolved)
    document.documentElement.classList.toggle('translucent', translucentActive)
    requestAnimationFrame(() => {
      const cs = getComputedStyle(root)
      window.api.setChrome({
        // 系統材質啟用時視窗底色保持透明，讓毛玻璃透出來
        color: translucentActive ? '#00000000' : cs.getPropertyValue('--bg-side').trim() || '#ffffff',
        symbolColor: cs.getPropertyValue('--fg').trim() || '#000000',
        themeSource: s.theme === 'system' && !s.autoTheme ? 'system' : isDarkTheme(resolved) ? 'dark' : 'light'
      })
    })
  }, [resolved, translucentActive, s.theme, s.autoTheme, s.customTheme])

  useEffect(() => {
    // 強調色覆蓋：要排在主題套用之後（resolved / customTheme 變動時重套）
    const root = document.documentElement
    const c = s.accentColor
    if (/^#[0-9a-f]{6}$/i.test(c)) {
      const n = parseInt(c.slice(1), 16)
      root.style.setProperty('--accent', c)
      root.style.setProperty('--accent-soft', `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, 0.15)`)
    } else {
      root.style.removeProperty('--accent')
      root.style.removeProperty('--accent-soft')
      applyThemeVars(root, resolved)
    }
  }, [s.accentColor, resolved, s.customTheme, s.theme])
  useEffect(() => {
    const root = document.documentElement
    for (const k of CALLOUT_KEYS) {
      const c = s.calloutColors?.[k]
      if (c && /^#[0-9a-f]{6}$/i.test(c)) root.style.setProperty(`--cc-${k}`, c)
      else root.style.removeProperty(`--cc-${k}`)
    }
  }, [s.calloutColors])
  useEffect(() => {
    calloutOverrides.names = s.calloutNames ?? {}
    calloutOverrides.icons = s.calloutIcons ?? {}
    window.dispatchEvent(new Event('fw-callout-refresh'))
  }, [s.calloutNames, s.calloutIcons])
  useEffect(() => {
    const b = document.body
    b.classList.remove('caret-block', 'caret-underscore')
    if (s.cursorStyle !== 'line') b.classList.add(`caret-${s.cursorStyle}`)
    b.dataset.twPos = String(s.typewriterPos ?? 0.4)
  }, [s.cursorStyle, s.typewriterPos])
  useEffect(() => {
    let el = document.getElementById('fw-custom-css') as HTMLStyleElement | null
    if (!s.customCss?.trim()) return void el?.remove()
    if (!el) {
      el = document.createElement('style')
      el.id = 'fw-custom-css'
      document.head.appendChild(el)
    }
    el.textContent = s.customCss.slice(0, 20000)
  }, [s.customCss])
  useEffect(() => {
    const root = document.documentElement
    if (s.glassBlur !== 24) root.style.setProperty('--glass-blur', `blur(${s.glassBlur}px) saturate(1.75)`)
    else root.style.removeProperty('--glass-blur')
  }, [s.glassBlur])
  useEffect(() => {
    void applyBackground(s.bgOn, s.bgOpacity, s.bgBlur)
  }, [s.bgOn, s.bgOpacity, s.bgBlur])
  useEffect(() => {
    void loadCustomFonts()
  }, [])
  useEffect(() => {
    if (s.codeTheme && s.codeTheme !== 'auto') document.documentElement.dataset.code = s.codeTheme
    else delete document.documentElement.dataset.code
  }, [s.codeTheme])
  useEffect(() => {
    const b = document.body.classList
    b.remove('r-sharp', 'r-round', 'd-compact', 'd-roomy')
    if (s.uiRadius !== 'normal') b.add(`r-${s.uiRadius}`)
    if (s.uiDensity !== 'normal') b.add(`d-${s.uiDensity}`)
  }, [s.uiRadius, s.uiDensity])

  useEffect(() => {
    if (!materialSupported) return
    window.api.setMaterial({ enabled: s.translucent, kind: s.winMaterial })
  }, [materialSupported, s.translucent, s.winMaterial])

  useEffect(() => {
    const root = document.documentElement
    root.style.setProperty('--fs', `${s.fontSize}px`)
    const sp = safeSpacing(s)
    root.style.setProperty('--lh', String(sp.lineHeight))
    root.style.setProperty('--pgap', `${sp.paraGap}em`)
    root.style.setProperty('--lh-list', String(sp.listLineHeight))
    root.style.setProperty('--maxw', `${s.maxWidth}px`)
    const fm = s.fontMap ?? {}
    root.style.setProperty('--font-body', fm.body ? familyCss(fm.body, FONTS[s.fontFamily]) : FONTS[s.fontFamily])
    const slotVar: [string, string | undefined][] = [['--font-h', fm.heading], ['--font-list', fm.list], ['--font-num', fm.number], ['--font-table', fm.table], ['--font-quote', fm.quote], ['--font-code', fm.code]]
    for (const [v, name] of slotVar) {
      if (name) root.style.setProperty(v, familyCss(name, v === '--font-code' ? FONTS.mono : 'var(--font-body)'))
      else root.style.removeProperty(v)
    }
    root.style.setProperty('--tl', String(s.surfaceOpacity))
  }, [s.fontSize, s.lineHeight, s.paraGap, s.listLineHeight, s.maxWidth, s.fontFamily, s.fontMap, s.surfaceOpacity])

  useEffect(() => {
    // 視窗／工作列圖示：預設用安裝時內建的，自選才在執行時換
    const c = s.appIcon === 'default' ? null : paletteColor(s.appIcon)
    if (c) void window.api.setAppIcon?.(iconPngBase64('app', c)).catch(() => {})
  }, [s.appIcon])
  useEffect(() => {
    // .md 檔案圖示：顏色變了才寫（登錄動作較慢，等 0.6 秒讓拖色盤的過程不會一直寫）
    let last = ''
    try { last = localStorage.getItem('fw-file-icon') ?? '' } catch { /* ignore */ }
    if (last === s.fileIconColor) return
    const t = setTimeout(() => {
      void window.api.setFileIcon?.(iconPngBase64('file', s.fileIconColor)).then(() => {
        try { localStorage.setItem('fw-file-icon', s.fileIconColor) } catch { /* ignore */ }
      }).catch(() => {})
    }, 600)
    return () => clearTimeout(t)
  }, [s.fileIconColor])

  setLang(s.uiLang) // 同步設定，讓這一輪渲染就用新語言
  useEffect(() => {
    document.body.classList.toggle('hide-ln-code', !s.lnCode)
    document.body.classList.toggle('hide-ln-source', !s.lnSource)
    document.body.classList.toggle('show-ln-wys', s.lnWysiwyg)
  }, [s.lnCode, s.lnSource, s.lnWysiwyg])

  useEffect(() => {
    const b = document.body.classList
    b.remove('fn-bracket', 'fn-plain', 'fn-paren')
    b.add(`fn-${s.fnStyle}`)
    b.toggle('fn-nonum', !s.fnNumbers)
  }, [s.fnStyle, s.fnNumbers])

  useEffect(() => {
    document.body.classList.toggle('focus-mode', s.focusMode)
    document.body.classList.toggle('typewriter', s.typewriter)
  }, [s.focusMode, s.typewriter])

  useEffect(() => {
    let el = document.getElementById('inkwell-custom-css') as HTMLStyleElement | null
    if (!el) {
      el = document.createElement('style')
      el.id = 'inkwell-custom-css'
      document.head.appendChild(el)
    }
    el.textContent = s.customCss
  }, [s.customCss])

  return resolved
}
