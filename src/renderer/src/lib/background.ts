import { idbDel, idbGet, idbSet } from './idbStore'

const KEY = 'bg-image'
let url = ''

export async function saveBackground(file: File): Promise<void> {
  if (!file.type.startsWith('image/')) throw new Error('type')
  if (file.size > 20_000_000) throw new Error('big')
  await idbSet(KEY, file)
}

export async function clearBackground(): Promise<void> {
  await idbDel(KEY)
}

/** 把已存的背景圖設成 CSS 變數；沒有圖就移除。回傳是否有圖 */
export async function applyBackground(on: boolean, opacity: number, blur: number): Promise<boolean> {
  const root = document.documentElement
  const blob = on ? await idbGet<Blob>(KEY).catch(() => undefined) : undefined
  if (url) {
    URL.revokeObjectURL(url)
    url = ''
  }
  if (!blob) {
    root.style.removeProperty('--bg-img')
    document.body.classList.remove('has-bg')
    return false
  }
  url = URL.createObjectURL(blob)
  root.style.setProperty('--bg-img', `url("${url}")`)
  root.style.setProperty('--bg-op', String(opacity))
  root.style.setProperty('--bg-blur', `${blur}px`)
  document.body.classList.add('has-bg')
  return true
}
