// 本機診斷：把執行時的異常存成一份小紀錄（只在本機，不上傳），出問題時一鍵複製給開發者。
import { getDeviceId, offFeatureList } from '@/lib/announce/store'
import { getLang } from '@/lib/i18n'

const KEY = 'fw.errlog'
const MAX = 40

export interface ErrEntry {
  ts: number
  where: string
  msg: string
  stack: string
  n: number
}

export function getErrors(): ErrEntry[] {
  try {
    const a = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(a) ? (a as ErrEntry[]) : []
  } catch {
    return []
  }
}
const save = (a: ErrEntry[]): void => {
  try {
    localStorage.setItem(KEY, JSON.stringify(a.slice(-MAX)))
  } catch {
    /* 空間不足就算了 */
  }
}

/** 記一筆異常；連續相同的只累加次數。 */
export function recordError(where: string, err: unknown): void {
  const e = err as Error | undefined
  const msg = String(e?.message ?? err ?? '').slice(0, 300)
  if (!msg) return
  const stack = String(e?.stack ?? '').split('\n').slice(0, 7).join('\n').slice(0, 900)
  const list = getErrors()
  const last = list[list.length - 1]
  if (last && last.msg === msg && last.where === where) {
    last.n += 1
    last.ts = Date.now()
  } else list.push({ ts: Date.now(), where, msg, stack, n: 1 })
  save(list)
}
export const clearErrors = (): void => save([])

/** 給開發者看的診斷文字：版本、系統、語言、被遠端關閉的功能、最近的異常。 */
export function diagReport(version: string): string {
  const errs = getErrors()
  const off = offFeatureList()
  const lines = [
    `Flowriter ${version}`,
    `系統：${navigator.userAgent}`,
    `語言：${getLang()}　螢幕：${screen.width}×${screen.height}@${window.devicePixelRatio}`,
    `裝置碼：${getDeviceId().slice(-6)}`,
    `時間：${new Date().toISOString()}`,
    `遠端關閉的功能：${off.length ? off.map((f) => f.label).join('、') : '無'}`,
    '',
    `最近異常（${errs.length}）：`
  ]
  for (const e of errs.slice(-15).reverse()) {
    lines.push(`- ${new Date(e.ts).toISOString()} [${e.where}]${e.n > 1 ? ` ×${e.n}` : ''} ${e.msg}`)
    if (e.stack) lines.push(e.stack.split('\n').map((l) => `    ${l}`).join('\n'))
  }
  return lines.join('\n')
}
