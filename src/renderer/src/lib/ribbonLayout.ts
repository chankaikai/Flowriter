import type { RibbonItem } from './menus'

export interface RibbonLayout {
  /** 被隱藏的指令 id */
  hidden: string[]
  /** 每個群組的自訂順序：key 為「分頁 id/群組名」 */
  order: Record<string, string[]>
}

export const groupKey = (tabId: string, groupLabel: string) => `${tabId}/${groupLabel}`

/** 依使用者的排序與隱藏設定整理一個群組的按鈕；沒排到的按鈕保持原順序放在後面。 */
export function arrangeItems(items: RibbonItem[], key: string, layout?: RibbonLayout): RibbonItem[] {
  if (!layout) return items
  const order = layout.order[key]
  let out = items
  if (order?.length) {
    const rank = new Map(order.map((c, i) => [c, i]))
    out = [...items].sort((a, b) => (rank.get(a.cmd) ?? 1e6 + items.indexOf(a)) - (rank.get(b.cmd) ?? 1e6 + items.indexOf(b)))
  }
  return layout.hidden.length ? out.filter((i) => !layout.hidden.includes(i.cmd)) : out
}

export function moveInOrder(current: string[], cmd: string, dir: -1 | 1): string[] {
  const i = current.indexOf(cmd)
  const j = i + dir
  if (i < 0 || j < 0 || j >= current.length) return current
  const next = [...current]
  ;[next[i], next[j]] = [next[j], next[i]]
  return next
}
