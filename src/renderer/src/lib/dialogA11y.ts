// 對話框的無障礙語意與焦點管理（Apple HIG：Modality／Accessibility）。
// 專案裡的模態視窗有三種遮罩：.prompt-scrim、.xp-overlay、.univer-dialog-mask。
// 與其逐一改每個元件，不如在遮罩出現時統一補上：role="dialog"、aria-modal、名稱、
// 開啟時聚焦第一個控件、Tab 在視窗內循環、關閉後把焦點還給原本的元素。
const MASKS = '.prompt-scrim, .xp-overlay, .univer-dialog-mask'
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

const visible = (el: HTMLElement): boolean => !el.hidden && el.getAttribute('aria-hidden') !== 'true'

export function dialogOf(mask: HTMLElement): HTMLElement | null {
  return (mask.querySelector(':scope > .xp-dlg') as HTMLElement | null) ?? (mask.firstElementChild as HTMLElement | null)
}

export function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(visible)
}

/** 補語意＋聚焦；回傳關閉時的清理函式（把焦點還回去）。 */
export function enhanceDialog(mask: HTMLElement): () => void {
  const dlg = dialogOf(mask)
  if (!dlg || dlg.getAttribute('role') === 'dialog') return () => {}
  const opener = document.activeElement as HTMLElement | null
  dlg.setAttribute('role', 'dialog')
  dlg.setAttribute('aria-modal', 'true')
  if (!dlg.hasAttribute('aria-label') && !dlg.hasAttribute('aria-labelledby')) {
    const head = dlg.querySelector<HTMLElement>('h1, h2, h3, .xp-title, .prompt-title, b, strong')
    const name = (head?.textContent ?? '').trim().slice(0, 60)
    if (name) dlg.setAttribute('aria-label', name)
  }
  if (!dlg.hasAttribute('tabindex')) dlg.tabIndex = -1
  // 已經有東西取得焦點（例如輸入框 autoFocus）就不搶
  if (!dlg.contains(document.activeElement)) (focusables(dlg)[0] ?? dlg).focus({ preventScroll: true })
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Tab') return
    const f = focusables(dlg)
    if (!f.length) {
      e.preventDefault()
      return
    }
    const first = f[0]
    const last = f[f.length - 1]
    const a = document.activeElement as HTMLElement | null
    if (e.shiftKey && (a === first || !dlg.contains(a))) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && (a === last || !dlg.contains(a))) {
      e.preventDefault()
      first.focus()
    }
  }
  dlg.addEventListener('keydown', onKey)
  return () => {
    dlg.removeEventListener('keydown', onKey)
    if (opener && document.contains(opener)) opener.focus({ preventScroll: true })
  }
}

let installed = false

/** 啟動時呼叫一次。 */
export function installDialogA11y(): void {
  if (installed || typeof document === 'undefined') return
  installed = true
  const cleanups = new WeakMap<Element, () => void>()
  const add = (n: Node): void => {
    if (!(n instanceof HTMLElement)) return
    const masks = n.matches(MASKS) ? [n] : [...n.querySelectorAll<HTMLElement>(MASKS)]
    for (const m of masks) if (!cleanups.has(m)) cleanups.set(m, enhanceDialog(m))
  }
  const drop = (n: Node): void => {
    if (!(n instanceof HTMLElement)) return
    const masks = n.matches(MASKS) ? [n] : [...n.querySelectorAll<HTMLElement>(MASKS)]
    for (const m of masks) {
      cleanups.get(m)?.()
      cleanups.delete(m)
    }
  }
  new MutationObserver((list) => {
    for (const r of list) {
      r.removedNodes.forEach(drop)
      r.addedNodes.forEach(add)
    }
  }).observe(document.body, { childList: true, subtree: true })
  add(document.body)
}
