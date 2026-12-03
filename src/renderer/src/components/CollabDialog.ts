// 區域網路協作對話框：主持／加入／目前狀態
import type { CollabInfo, CollabPeer } from '../../../shared/types'
import { tr } from '@/lib/i18n'

export interface CollabEnv {
  active(): { info: CollabInfo; peers: CollabPeer[]; myId: number } | null
  host(name: string): Promise<void>
  join(name: string, addr: string, code: string): Promise<void>
  stop(): void
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const NAME_KEY = 'flowriter.collab.name'

let refreshFn: (() => void) | null = null
/** 名單或狀態變了，通知開著的對話框重畫 */
export function refreshCollabDialog(): void {
  refreshFn?.()
}

export function openCollab(env: CollabEnv): void {
  const mask = document.createElement('div')
  mask.className = 'univer-dialog-mask'
  document.body.appendChild(mask)
  let tab: 'host' | 'join' = 'host'
  let busy = ''
  let err = ''
  const saved = (() => {
    try {
      return localStorage.getItem(NAME_KEY) ?? ''
    } catch {
      return ''
    }
  })()
  const close = () => {
    refreshFn = null
    mask.remove()
  }

  const draw = () => {
    const a = env.active()
    let body: string
    if (a) {
      const peers = a.peers
        .map((p) => `<li>${esc(p.name)}${p.id === a.myId ? ` <i>(${esc(tr('我'))})</i>` : ''}${p.block ? ` · <span class="collab-edit">${esc(tr('正在編輯'))}：${esc(p.block.slice(0, 24))}…</span>` : ''}</li>`)
        .join('')
      body = `<p>${esc(a.info.host ? tr('你正在主持協作。把下面的位址與配對碼告訴同一個區域網路裡的人：') : tr('你已加入協作。'))}</p>
        ${a.info.host ? `<div class="collab-code"><div>${esc(tr('位址'))}：<b>${esc(a.info.ip || '?')}:${a.info.port}</b></div><div>${esc(tr('配對碼'))}：<b>${esc(a.info.code)}</b></div></div>` : ''}
        <p>${esc(tr('在線'))}（${a.peers.length}）：</p><ul class="collab-peers">${peers}</ul>
        <p class="collab-note">${esc(tr('別人正在編輯的段落在你這邊會暫時唯讀；改動自動同步。內容未加密，請只在可信任的網路使用。'))}</p>
        <p><button data-k="stop" class="primary">${esc(tr(a.info.host ? '結束協作' : '離開協作'))}</button></p>`
    } else {
      const nameInput = `<label>${esc(tr('你的名字'))}<input data-k="name" value="${esc(saved)}" maxlength="24" placeholder="${esc(tr('例如：小明'))}"></label>`
      const tabs = `<div class="collab-tabs"><button data-k="t-host" class="${tab === 'host' ? 'primary' : ''}">${esc(tr('我來主持'))}</button><button data-k="t-join" class="${tab === 'join' ? 'primary' : ''}">${esc(tr('加入別人的'))}</button></div>`
      const form =
        tab === 'host'
          ? `<p>${esc(tr('把目前這份文件開放給同一個 Wi-Fi／區域網路的人一起編輯，不經過任何雲端伺服器。'))}</p>${nameInput}<p><button data-k="go-host" class="primary" ${busy ? 'disabled' : ''}>${esc(busy || tr('開始主持'))}</button></p>`
          : `<p>${esc(tr('輸入主持人給你的位址與配對碼。加入後，你這份文件會換成主持人的內容。'))}</p>${nameInput}<label>${esc(tr('位址'))}<input data-k="addr" placeholder="192.168.1.5:7878"></label><label>${esc(tr('配對碼'))}<input data-k="code" maxlength="6" placeholder="123456"></label><p><button data-k="go-join" class="primary" ${busy ? 'disabled' : ''}>${esc(busy || tr('加入'))}</button></p>`
      body = `${tabs}${form}${err ? `<p class="collab-err">${esc(err)}</p>` : ''}`
    }
    mask.innerHTML = `<div class="univer-dialog" style="height:auto;max-height:85vh;width:min(520px,95vw)"><div class="univer-dialog-head"><b>${esc(tr('區域網路協作'))}</b><span><button data-k="x">${esc(tr('關閉'))}</button></span></div><div class="collab-body">${body}</div></div>`
    const q = (k: string) => mask.querySelector<HTMLElement>(`[data-k="${k}"]`)
    const val = (k: string) => (q(k) as HTMLInputElement | null)?.value.trim() ?? ''
    q('x')?.addEventListener('click', close)
    q('stop')?.addEventListener('click', () => {
      env.stop()
      draw()
    })
    q('t-host')?.addEventListener('click', () => ((tab = 'host'), (err = ''), draw()))
    q('t-join')?.addEventListener('click', () => ((tab = 'join'), (err = ''), draw()))
    const run = async (label: string, f: () => Promise<void>) => {
      try {
        localStorage.setItem(NAME_KEY, val('name'))
      } catch {
        /* 忽略 */
      }
      busy = label
      err = ''
      draw()
      try {
        await f()
      } catch (e) {
        err = String((e as Error)?.message ?? e)
      }
      busy = ''
      draw()
    }
    q('go-host')?.addEventListener('click', () => void run(tr('啟動中…'), () => env.host(val('name'))))
    q('go-join')?.addEventListener('click', () => void run(tr('連線中…'), () => env.join(val('name'), val('addr'), val('code'))))
  }
  refreshFn = draw
  mask.addEventListener('mousedown', (e) => e.target === mask && close())
  draw()
}
