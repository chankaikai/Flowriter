// 統一的「區塊工具藥丸」：圓角矩形、按鈕之間用豎線分隔（和代碼塊右上角的 Copy 同一款外觀）。
// 渲染類區塊（流程圖、圖表、試算表、樂譜、圖片）共用：[複製 | …其他操作… | 隱藏▾]
// 「隱藏」二級選單：隱藏代碼／隱藏渲染，兩者只能收起一個（收起一邊時另一邊的「隱藏」不可按，已收起的那邊按了是「顯示」）。
import { tr } from '@/lib/i18n'

export type HideState = 'code' | 'render'

/* ---- 共用的隱藏狀態表（純 UI 狀態，不寫進 md；匯出時以目前看到的為準） ---- */
const reg = new Map<string, HideState | 'none'>()
/** 沒有明確設定時的預設：試算表的 JSON 代碼不該一開始就攤開 */
const DEFAULTS: Record<string, HideState> = { univer: 'code', image: 'code' }
const keyOf = (lang: string, n: number) => `${lang.toLowerCase()}:${n}`

export function getHide(lang: string, n: number): HideState | undefined {
  const v = reg.get(keyOf(lang, n)) ?? DEFAULTS[lang.toLowerCase()]
  return v === 'none' ? undefined : v
}
export function setHide(lang: string, n: number, s: HideState | undefined): void {
  reg.set(keyOf(lang, n), s ?? 'none')
}
/** 給匯出用：'code'＝只要渲染、'score'＝只要代碼、null＝都要（沿用樂譜匯出的介面） */
export const hiddenModeFor = (lang: string, n: number): 'code' | 'score' | null => {
  const s = getHide(lang, n)
  return s === 'code' ? 'code' : s === 'render' ? 'score' : null
}

export interface ToolAction {
  label: string
  title?: string
  /** 回傳 true 會短暫顯示 doneLabel，false 顯示「失敗」，其他不變 */
  run: () => Promise<boolean | void> | boolean | void
  doneLabel?: string
  enabled?: () => boolean
}

export interface BlockToolsOpts {
  /** 「複製」：複製這個區塊的 Markdown 文字 */
  copy?: { title?: string; text: () => string | Promise<string> }
  actions?: ToolAction[]
  hide?: {
    get: () => HideState | undefined
    set: (s: HideState | undefined) => void
    codeLabel?: string
    renderLabel?: string
  }
}

export type BlockTools = HTMLElement & { refresh(): void }

export function blockTools(o: BlockToolsOpts): BlockTools {
  const pill = document.createElement('div') as unknown as BlockTools
  pill.className = 'tool-pill'
  pill.contentEditable = 'false'
  const ICON = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.8"/><path d="M10.5 3.5v-.2a1.8 1.8 0 0 0-1.8-1.8H3.8A1.8 1.8 0 0 0 2 3.3v4.9a1.8 1.8 0 0 0 1.8 1.8h.2"/></svg>'
  const paintLabel = (b: HTMLButtonElement, label: string, icon?: boolean) => {
    if (icon) b.innerHTML = ICON + '<span></span>'
    else b.textContent = ''
    if (icon) (b.lastElementChild as HTMLElement).textContent = label
    else b.textContent = label
  }
  const mk = (label: string, title?: string, icon?: boolean) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'tp-btn'
    ;(b as any)._icon = !!icon
    paintLabel(b, label, icon)
    if (title) b.title = title
    b.addEventListener('mousedown', (e) => e.preventDefault())
    pill.appendChild(b)
    return b
  }
  const flash = (b: HTMLButtonElement, label: string, ok: boolean | void, done: string) => {
    if (ok === undefined) return
    const ic = !!(b as any)._icon
    paintLabel(b, ok ? done : tr('失敗'), ic)
    window.setTimeout(() => paintLabel(b, label, ic), 1400)
  }
  const painters: (() => void)[] = []

  if (o.copy) {
    const c = o.copy
    const label = tr('複製')
    const b = mk(label, c.title ?? tr('複製這個區塊的 Markdown 文字'), true)
    b.addEventListener('click', async (e) => {
      e.stopPropagation()
      let ok = true
      try {
        await navigator.clipboard.writeText(await c.text())
      } catch {
        ok = false
      }
      flash(b, label, ok, tr('已複製'))
    })
  }
  for (const a of o.actions ?? []) {
    const label = tr(a.label)
    const b = mk(label, a.title ? tr(a.title) : undefined)
    b.addEventListener('click', async (e) => {
      e.stopPropagation()
      if (a.enabled && !a.enabled()) return
      let r: boolean | void
      try {
        r = await a.run()
      } catch {
        r = false
      }
      flash(b, label, r, tr(a.doneLabel ?? '已複製'))
    })
    painters.push(() => (b.disabled = !!a.enabled && !a.enabled()))
  }

  if (o.hide) {
    const h = o.hide
    const hideBtn = mk('', tr('隱藏代碼或渲染效果（不影響 Markdown 內容；匯出時以目前看到的為準）'))
    hideBtn.classList.add('tp-hide')
    const menu = document.createElement('div')
    menu.className = 'tp-menu'
    const itemCode = document.createElement('button')
    const itemRender = document.createElement('button')
    for (const i of [itemCode, itemRender]) {
      i.type = 'button'
      i.addEventListener('mousedown', (e) => e.preventDefault())
    }
    menu.append(itemCode, itemRender)
    pill.appendChild(menu)
    const paint = () => {
      const s = h.get()
      hideBtn.textContent = s ? tr('顯示') : tr('隱藏') + ' ▾'
      itemCode.textContent = s === 'code' ? tr('顯示') + (h.codeLabel ?? tr('代碼')) : tr('隱藏') + (h.codeLabel ?? tr('代碼'))
      itemRender.textContent = s === 'render' ? tr('顯示') + (h.renderLabel ?? tr('渲染效果')) : tr('隱藏') + (h.renderLabel ?? tr('渲染效果'))
      itemCode.disabled = s === 'render' // 渲染已收起：代碼不能再收（不然什麼都看不到）
      itemRender.disabled = s === 'code'
    }
    const toggle = (what: HideState) => {
      const cur = h.get()
      if (cur && cur !== what) return
      menu.classList.remove('open')
      h.set(cur === what ? undefined : what)
      paint()
      for (const p of painters) p()
    }
    itemCode.addEventListener('click', (e) => {
      e.stopPropagation()
      toggle('code')
    })
    itemRender.addEventListener('click', (e) => {
      e.stopPropagation()
      toggle('render')
    })
    hideBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      const s = h.get()
      if (s) toggle(s) // 已經有東西收起：直接還原
      else menu.classList.toggle('open')
    })
    const away = (e: MouseEvent) => {
      if (!pill.isConnected) return document.removeEventListener('mousedown', away, true)
      if (!pill.contains(e.target as Node)) menu.classList.remove('open')
    }
    document.addEventListener('mousedown', away, true)
    painters.push(paint)
  }
  pill.refresh = () => {
    for (const p of painters) p()
  }
  pill.refresh()
  return pill
}
