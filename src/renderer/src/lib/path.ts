import { isTauri } from './tauriApi'
export function basename(p: string): string {
  const parts = p.split(/[\\/]/)
  return parts[parts.length - 1] || p
}

/** Windows／macOS 的檔案系統預設不分大小寫 */
const CASE_INSENSITIVE = typeof navigator !== 'undefined' && /Win|Mac/i.test(navigator.platform || navigator.userAgent || '')

/** 路徑比對用的正規形式：斜線統一、去掉 \\?\ 前綴與結尾斜線、Windows／macOS 不分大小寫 */
export function pathKey(p: string): string {
  let n = p.replace(/^\\\\\?\\/, '').replace(/\\/g, '/').replace(/\/+$/, '')
  if (/^\/\/\?\//.test(n)) n = n.slice(4)
  return CASE_INSENSITIVE ? n.toLowerCase() : n
}

export const samePath = (a: string | null | undefined, b: string | null | undefined): boolean => !!a && !!b && pathKey(a) === pathKey(b)

export function dirname(p: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'))
  return i <= 0 ? p.slice(0, i + 1) || '/' : p.slice(0, i)
}

export function stripExt(name: string): string {
  return name.replace(/\.(md|markdown|mdown|txt)$/i, '')
}

const isAbs = (p: string) => p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\')

/** 將相對路徑接到 baseDir 上並正規化（不依賴 Node path）。 */
export function joinPath(baseDir: string, rel: string): string {
  if (isAbs(rel)) return rel
  const sep = baseDir.includes('\\') && !baseDir.includes('/') ? '\\' : '/'
  const out: string[] = []
  for (const seg of (baseDir + '/' + rel).split(/[\\/]/)) {
    if (seg === '' && out.length > 0) continue
    if (seg === '.') continue
    if (seg === '..') {
      if (out.length > 1) out.pop()
      continue
    }
    out.push(seg)
  }
  return out.join(sep)
}

const REMOTE = /^(https?:|data:|blob:|inkwell:)/i

/** 將 Markdown 中的圖片位址轉為編輯器可載入的位址。 */
export function toDisplayUrl(docDir: string | null, src: string): string {
  if (!src || REMOTE.test(src)) return src
  let p = src
  try {
    p = decodeURI(src)
  } catch {
    /* keep raw */
  }
  if (p.startsWith('file://')) p = decodeURIComponent(p.replace(/^file:\/\/\/?/, isAbs(p.slice(7)) ? '' : '/'))
  if (!isAbs(p)) {
    if (!docDir) return src
    p = joinPath(docDir, p)
  }
  // Tauri：Windows（WebView2）的自訂協定網址是 http://<scheme>.localhost，其他平台是 <scheme>://localhost
  if (isTauri()) return (/Win/i.test(navigator.platform) ? 'http://inkwell.localhost/local/' : 'inkwell://localhost/local/') + encodeURIComponent(p)
  return 'inkwell://local/' + encodeURIComponent(p)
}

/** 給匯出使用：回傳絕對路徑，無法解析則為 null。 */
export function toAbsolutePath(docDir: string | null, src: string): string | null {
  if (!src || REMOTE.test(src)) return null
  let p = src
  try {
    p = decodeURI(src)
  } catch {
    /* keep raw */
  }
  p = p.replace(/^file:\/\//, '')
  if (isAbs(p)) return p
  return docDir ? joinPath(docDir, p) : null
}
