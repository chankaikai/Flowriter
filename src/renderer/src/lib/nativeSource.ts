import { nativeLang, type NativeSource } from '../../../shared/native'

const KEY = 'fw-native-source'

export const NATIVE_LANGS = ['c', 'cpp', 'rust', 'go', 'java', 'ruby', 'php', 'perl', 'lua'] as const

export function loadSources(): Record<string, NativeSource> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '{}') as Record<string, unknown>
    const out: Record<string, NativeSource> = {}
    for (const [k, x] of Object.entries(v)) if (x === 'auto' || x === 'system' || x === 'bundled') out[k] = x
    return out
  } catch {
    return {}
  }
}

export function saveSources(s: Record<string, NativeSource>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s))
  } catch {
    /* 不影響使用 */
  }
}

/** 這個語言目前選的執行檔來源（預設：先本機、找不到再用下載的） */
export function sourceFor(lang: string): NativeSource {
  const id = nativeLang(lang)?.id
  return (id && loadSources()[id]) || 'auto'
}
