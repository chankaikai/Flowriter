import type { Cmd } from './commands'
import { isMac } from './keys'

/** 使用者改過的快捷鍵：指令 id → 規格（"Mod+Shift+K"）；空陣列＝停用 */
export type KeyMap = Record<string, string[]>

export function applyKeyMap(cmds: Cmd[], map?: KeyMap): Cmd[] {
  if (!map || !Object.keys(map).length) return cmds
  return cmds.map((c) => (map[c.id] ? { ...c, keys: map[c.id].length ? map[c.id] : undefined } : c))
}

/** 把一次按鍵轉成規格；只按修飾鍵、或沒有 Ctrl／Alt 也不是功能鍵（會吃掉一般打字）時回 null */
export function specFromEvent(e: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>): string | null {
  const code = e.code
  if (!code || /^(Control|Shift|Alt|Meta|OS)(Left|Right)?$/.test(code)) return null
  const mod = isMac ? e.metaKey : e.ctrlKey
  const fkey = /^F\d{1,2}$/.test(code)
  if (!mod && !e.altKey && !fkey) return null
  let key = code
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3)
  else if (/^Digit\d$/.test(code)) key = code.slice(5)
  const parts: string[] = []
  if (mod) parts.push('Mod')
  if (e.altKey) parts.push('Alt')
  if (e.shiftKey) parts.push('Shift')
  parts.push(key)
  return parts.join('+')
}

/** 已經被別的指令用掉的規格 → 回傳那個指令 */
export function findConflict(cmds: Cmd[], spec: string, selfId: string): Cmd | undefined {
  return cmds.find((c) => c.id !== selfId && c.keys?.includes(spec))
}
