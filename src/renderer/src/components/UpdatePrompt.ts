// 新版本下載完成後的詢問：現在重啟更新（先儲存所有文件），或稍後再說（之後從右下角提示手動重啟）。
import { tr, trf } from '@/lib/i18n'

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)

export function openRestartPrompt(version: string, onRestart: () => void): void {
  if (document.querySelector('.upd-prompt')) return
  const mask = document.createElement('div')
  mask.className = 'univer-dialog-mask upd-prompt'
  mask.innerHTML = `<div class="univer-dialog" style="width:min(420px,92vw)">
    <div class="univer-dialog-head"><b>${esc(trf('新版本 {0} 已經下載好了', version))}</b></div>
    <div style="padding:14px 18px;line-height:1.7;font-size:13.5px">${esc(tr('現在重新啟動並完成更新嗎？重啟前會先儲存所有已修改的文件，你的資料不會丟失。'))}</div>
    <div style="display:flex;justify-content:flex-end;gap:8px;padding:0 18px 16px">
      <button data-k="later">${esc(tr('稍後再說'))}</button>
      <button data-k="go" class="primary">${esc(tr('儲存並重新啟動'))}</button>
    </div>
  </div>`
  document.body.appendChild(mask)
  const close = () => mask.remove()
  mask.querySelector('[data-k=later]')!.addEventListener('click', close)
  mask.querySelector('[data-k=go]')!.addEventListener('click', () => { close(); onRestart() })
  mask.addEventListener('keydown', (e) => e.key === 'Escape' && close())
  ;(mask.querySelector('[data-k=go]') as HTMLElement).focus()
}
