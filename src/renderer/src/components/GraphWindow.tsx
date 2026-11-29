import { useEffect, useState } from 'react'
import { GraphDialog } from './GraphDialog'
import { loadSettings } from '@/lib/settings'
import { applyThemeVars, isDarkTheme, setCustomTheme, DEFAULT_CUSTOM } from '@/lib/themes'

/** 獨立視窗版的連結關係圖：點節點會請主視窗開啟對應筆記。 */
export default function GraphWindow() {
  const [init] = useState<{ folder: string; current: string | null } | null>(() => {
    try {
      return JSON.parse(decodeURIComponent(location.hash.replace(/^#graph=/, '')))
    } catch {
      return null
    }
  })
  useEffect(() => {
    const s = loadSettings()
    const dark = window.matchMedia('(prefers-color-scheme: dark)').matches
    const id = s.theme === 'system' ? (dark ? 'dark' : 'light') : s.theme
    const root = document.documentElement
    setCustomTheme(s.customTheme ?? DEFAULT_CUSTOM)
    root.dataset.theme = id
    applyThemeVars(root, id)
    root.style.setProperty('color-scheme', isDarkTheme(id) ? 'dark' : 'light')
  }, [])
  if (!init?.folder) return null
  return (
    <GraphDialog
      inline
      folder={init.folder}
      current={init.current}
      onOpen={(path) => window.api.graphOpen({ path })}
      onOpenGhost={(ghost) => window.api.graphOpen({ ghost })}
      onClose={() => window.close()}
    />
  )
}
