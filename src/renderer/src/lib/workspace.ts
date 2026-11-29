import { useSyncExternalStore } from 'react'

/** 面板停靠位置：右側欄、左側欄、或自由浮動視窗。 */
export type DockMode = 'right' | 'left' | 'float'
export interface FloatRect { x: number; y: number; w: number; h: number }
export interface Workspace {
  /** 各面板最後一次的停靠方式（沒記錄＝右側） */
  mode: Record<string, DockMode>
  float: Record<string, FloatRect>
  /** 左右停靠欄寬度 */
  width: { right: number; left: number }
  /** 停靠欄裡釘住的分頁（依序），可在欄上方切換 */
  tabs: string[]
}

export const DEFAULT_WORKSPACE: Workspace = { mode: {}, float: {}, width: { right: 380, left: 380 }, tabs: [] }
const KEY = 'flowriter.workspace.v1'

const clampNum = (n: unknown, lo: number, hi: number, d: number): number => (typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d)

/** 把任意（可能壞掉的）資料整理成合法的工作區設定 */
export function normalizeWorkspace(raw: unknown): Workspace {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>
  const mode: Record<string, DockMode> = {}
  for (const [k, v] of Object.entries(r.mode ?? {})) if (v === 'right' || v === 'left' || v === 'float') mode[k.slice(0, 40)] = v
  const float: Record<string, FloatRect> = {}
  for (const [k, v] of Object.entries<any>(r.float ?? {}))
    if (v && typeof v === 'object') float[k.slice(0, 40)] = { x: clampNum(v.x, -2000, 6000, 80), y: clampNum(v.y, 0, 4000, 80), w: clampNum(v.w, 260, 1400, 420), h: clampNum(v.h, 200, 1400, 520) }
  const tabs = Array.isArray(r.tabs) ? [...new Set<string>(r.tabs.filter((x: unknown): x is string => typeof x === 'string'))].slice(0, 12) : []
  return { mode, float, width: { right: clampNum(r.width?.right, 260, 900, 380), left: clampNum(r.width?.left, 260, 900, 380) }, tabs }
}

let state: Workspace = (() => {
  try {
    return normalizeWorkspace(JSON.parse(localStorage.getItem(KEY) || '{}'))
  } catch {
    return DEFAULT_WORKSPACE
  }
})()
const subs = new Set<() => void>()
const emit = () => {
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
  } catch {
    /* ignore */
  }
  subs.forEach((f) => f())
}

export const getWorkspace = (): Workspace => state
export function setWorkspace(p: Partial<Workspace> | ((w: Workspace) => Workspace)): void {
  state = normalizeWorkspace(typeof p === 'function' ? p(state) : { ...state, ...p })
  emit()
}
export const resetWorkspace = (): void => {
  state = DEFAULT_WORKSPACE
  emit()
}
export function useWorkspace(): Workspace {
  return useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    () => state
  )
}

/** 面板的標題與圖示（由 Popover 掛載時登記，分頁列用） */
export const panelMeta = new Map<string, { title: string; icon: string }>()
