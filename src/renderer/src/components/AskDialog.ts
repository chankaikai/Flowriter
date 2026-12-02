// 問本機文件：輸入一句白話，列出資料夾裡最相關的段落（本機 BM25，不連網、不用大模型）。點段落就打開那份文件並跳到該處。
import type { AskHit } from '../../../shared/types'
import { tr } from '@/lib/i18n'

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)

function mark(text: string, terms: string[]): string {
  let h = esc(text)
  for (const t of [...terms].sort((a, b) => b.length - a.length)) {
    const e = esc(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    h = h.replace(new RegExp(e, 'gi'), (m) => `\u0001${m}\u0002`)
  }
  return h.replace(/\u0001/g, '<mark>').replace(/\u0002/g, '</mark>')
}

export function openAsk(root: string, open: (path: string, findText: string, context: string) => void): void {
  const mask = document.createElement('div')
  mask.className = 'univer-dialog-mask'
  mask.innerHTML = `<div class="univer-dialog ask-dialog" style="height:min(680px,90vh);width:min(820px,95vw)">
    <div class="univer-dialog-head"><b>${esc(tr('問本機文件'))}</b><span><button data-k="close" class="primary">${esc(tr('關閉'))}</button></span></div>
    <div class="ask-input"><input type="text" placeholder="${esc(tr('用一句話問，例如：去年的預算是怎麼決定的？'))}" /><button data-k="go" class="tp-solo">${esc(tr('搜尋'))}</button></div>
    <div class="ask-note">${esc(tr('在目前資料夾的 Markdown 裡找最相關的段落。全程在本機進行，不連網。'))}</div>
    <div class="ask-list"></div>
  </div>`
  document.body.appendChild(mask)
  const input = mask.querySelector('input') as HTMLInputElement
  const list = mask.querySelector('.ask-list') as HTMLElement
  const close = () => mask.remove()
  mask.querySelector('[data-k=close]')!.addEventListener('click', close)
  mask.addEventListener('mousedown', (e) => e.target === mask && close())
  mask.addEventListener('keydown', (e) => e.key === 'Escape' && close())
  let seq = 0
  const run = async () => {
    const q = input.value.trim()
    if (!q) return
    const id = ++seq
    list.textContent = tr('搜尋中…')
    let hits: AskHit[] = []
    try {
      hits = await window.api.askFolder(root, q)
    } catch {
      /* 失敗當作沒有結果 */
    }
    if (id !== seq) return
    list.innerHTML = ''
    if (!hits.length) {
      list.textContent = tr('沒有找到相關段落。換個說法，或用更具體的關鍵詞。')
      return
    }
    for (const h of hits) {
      const card = document.createElement('div')
      card.className = 'ask-hit'
      const rel = h.path.startsWith(root) ? h.path.slice(root.length).replace(/^[\\/]+/, '') : h.name
      card.innerHTML = `<div class="ask-meta"><b>${esc(rel)}</b>${h.heading ? ` › ${esc(h.heading)}` : ''}<span>${esc(tr('第'))} ${h.line} ${esc(tr('行'))}</span></div><div class="ask-text">${mark(h.text, h.terms)}</div>`
      card.addEventListener('click', () => {
        close()
        const first = h.text.split('\n').find((l) => l.trim()) ?? ''
        open(h.path, h.terms[0] ?? first.slice(0, 20), first.trim())
      })
      list.appendChild(card)
    }
  }
  mask.querySelector('[data-k=go]')!.addEventListener('click', run)
  input.addEventListener('keydown', (e) => e.key === 'Enter' && !e.isComposing && run())
  input.focus()
}
