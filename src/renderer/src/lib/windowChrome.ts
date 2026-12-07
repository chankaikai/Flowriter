/**
 * Tauri 裡的視窗外框補件（Electron 版由系統／Chromium 處理，這裡什麼都不做）。
 *
 * 視窗用的是無邊框（decorations:false），所以要自己補三件事：
 *  1. 拖曳：沿用畫面上既有的 `-webkit-app-region: drag / no-drag` CSS——mousedown 時找最近的有標記的祖先，
 *     是 drag 就呼叫 `win_drag`，雙擊切換最大化。不用改任何元件。
 *  2. 最小化／最大化／關閉按鈕（非 macOS）：右上角三顆，關閉走 `win_close`，會經過未儲存詢問。
 *  3. 外部連結：http(s)／mailto 一律交給系統瀏覽器（只在頁面自己沒處理時）。
 */
import { tr } from '@/lib/i18n'

type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>

const region = (el: Element): string => getComputedStyle(el).getPropertyValue('-webkit-app-region').trim()

function nearestRegion(start: Element | null): 'drag' | 'no-drag' | '' {
  for (let el = start; el; el = el.parentElement) {
    const r = region(el)
    if (r === 'drag' || r === 'no-drag') return r
  }
  return ''
}

const ICONS = {
  min: '<svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 5h10" stroke="currentColor" fill="none"/></svg>',
  max: '<svg width="10" height="10" viewBox="0 0 10 10"><rect x=".5" y=".5" width="9" height="9" stroke="currentColor" fill="none"/></svg>',
  close: '<svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 0l10 10M10 0L0 10" stroke="currentColor" fill="none"/></svg>'
}

function addControls(invoke: Invoke): void {
  const bar = document.createElement('div')
  bar.id = 'tauri-window-controls'
  bar.setAttribute('role', 'group')
  bar.setAttribute('aria-label', tr('視窗控制'))
  bar.style.cssText = 'position:fixed;top:0;right:0;height:34px;display:flex;z-index:2147483000;-webkit-app-region:no-drag;color:inherit'
  const style = document.createElement('style')
  style.textContent = '#tauri-window-controls button{width:46px;height:34px;border:0;background:transparent;color:inherit;display:flex;align-items:center;justify-content:center;cursor:default;-webkit-app-region:no-drag}#tauri-window-controls button:hover{background:rgba(128,128,128,.22)}#tauri-window-controls button:focus-visible{outline:2px solid var(--accent,#2f6fed);outline-offset:-2px}#tauri-window-controls button.x:hover{background:#c42b1c;color:#fff}'
  const mk = (cls: string, svg: string, title: string, cmd: string) => {
    const b = document.createElement('button')
    b.className = cls
    b.title = tr(title)
    b.setAttribute('aria-label', tr(title))
    b.innerHTML = svg
    b.addEventListener('click', () => void invoke(cmd))
    bar.appendChild(b)
  }
  mk('', ICONS.min, '最小化', 'win_minimize')
  mk('', ICONS.max, '最大化／還原', 'win_toggle_maximize')
  mk('x', ICONS.close, '關閉', 'win_close')
  document.head.appendChild(style)
  document.body.appendChild(bar)
}

export function installWindowChrome(invoke: Invoke, platform: string): void {
  document.addEventListener(
    'mousedown',
    (e) => {
      if (e.button !== 0 || !(e.target instanceof Element)) return
      if (e.target.closest('button,a,input,textarea,select,label,[role="button"],[contenteditable="true"]')) return // 互動元件上永遠不拖曳，避免吃掉點擊
      if (nearestRegion(e.target) !== 'drag') return
      e.preventDefault()
      void invoke(e.detail === 2 ? 'win_toggle_maximize' : 'win_drag')
    },
    true
  )
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || !(e.target instanceof Element)) return
    const a = e.target.closest('a[href]') as HTMLAnchorElement | null
    if (!a) return
    const href = a.getAttribute('href') ?? ''
    if (/^(https?:|mailto:)/i.test(href)) {
      e.preventDefault()
      void invoke('shell_external', { url: href })
    }
  })
  // 圖譜視窗用系統外框、收件匣浮動窗不需要按鈕：外殼用 __FW_FRAME__ 標記
  if (platform !== 'darwin' && !(window as unknown as { __FW_FRAME__?: string }).__FW_FRAME__) {
    if (document.body) addControls(invoke)
    else document.addEventListener('DOMContentLoaded', () => addControls(invoke))
  }
}
