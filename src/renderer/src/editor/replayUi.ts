// 書寫回放視窗：拖時間軸或按播放，看這份文件是怎麼一步步寫出來的；新插入的字會標亮。
import { insertedRange, stepDelay, textAt, type ReplayData } from '@/lib/replay'
import { tr } from '@/lib/i18n'

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)
const fmt = (t: number) => new Date(t).toLocaleString('zh-TW', { hour12: false })

export function openReplay(d: ReplayData, name: string, onRestore: (text: string) => void): void {
  const n = d.frames.length
  const mask = document.createElement('div')
  mask.className = 'univer-dialog-mask'
  mask.innerHTML = `<div class="univer-dialog replay-dialog" style="height:min(680px,90vh);width:min(900px,95vw)">
    <div class="univer-dialog-head"><b>${esc(tr('書寫回放'))}：${esc(name)}</b><span><button data-k="copy">${esc(tr('複製此版本'))}</button><button data-k="restore">${esc(tr('用此版本取代目前內容'))}</button><button data-k="close" class="primary">${esc(tr('關閉'))}</button></span></div>
    <pre class="replay-text"></pre>
    <div class="replay-bar"><button data-k="play" class="tp-solo">▶</button><input type="range" min="0" max="${n}" value="${n}" class="replay-range"><select class="replay-speed"><option value="1">1×</option><option value="4" selected>4×</option><option value="16">16×</option><option value="64">64×</option></select><span class="replay-info"></span></div>
  </div>`
  document.body.appendChild(mask)
  const text = mask.querySelector('.replay-text') as HTMLElement
  const range = mask.querySelector('.replay-range') as HTMLInputElement
  const info = mask.querySelector('.replay-info') as HTMLElement
  const speed = mask.querySelector('.replay-speed') as HTMLSelectElement
  const playBtn = mask.querySelector('[data-k=play]') as HTMLButtonElement
  let cur = n
  let timer = 0

  const show = (k: number, scroll: boolean) => {
    cur = Math.min(n, Math.max(0, k))
    range.value = String(cur)
    const t = textAt(d, cur)
    const r = cur > 0 ? insertedRange(d, cur) : null
    text.innerHTML = r ? `${esc(t.slice(0, r[0]))}<mark>${esc(t.slice(r[0], r[1]))}</mark>${esc(t.slice(r[1]))}` : esc(t)
    if (scroll) (text.querySelector('mark') as HTMLElement | null)?.scrollIntoView({ block: 'center' })
    const when = cur === 0 ? d.t0 : d.frames[cur - 1][0]
    info.textContent = `${cur} / ${n}　${fmt(when)}　${t.length} 字`
  }
  const stop = () => {
    window.clearTimeout(timer)
    timer = 0
    playBtn.textContent = '▶'
  }
  const step = () => {
    if (cur >= n) return stop()
    show(cur + 1, true)
    timer = window.setTimeout(step, stepDelay(d, cur + 1 > n ? n : cur + 1, Number(speed.value)))
  }
  playBtn.addEventListener('click', () => {
    if (timer) return stop()
    if (cur >= n) show(0, false)
    playBtn.textContent = '❚❚'
    timer = window.setTimeout(step, 30)
  })
  range.addEventListener('input', () => {
    stop()
    show(Number(range.value), true)
  })
  const close = () => {
    stop()
    mask.remove()
  }
  mask.querySelector('[data-k=close]')!.addEventListener('click', close)
  mask.addEventListener('mousedown', (e) => e.target === mask && close())
  mask.querySelector('[data-k=copy]')!.addEventListener('click', async (e) => {
    const b = e.currentTarget as HTMLButtonElement
    const old = b.textContent
    try {
      await navigator.clipboard.writeText(textAt(d, cur))
      b.textContent = tr('已複製')
    } catch {
      b.textContent = tr('失敗')
    }
    window.setTimeout(() => (b.textContent = old), 1200)
  })
  mask.querySelector('[data-k=restore]')!.addEventListener('click', () => {
    if (cur === n) return close()
    if (!window.confirm(tr('把目前內容換成這個版本？取代後目前的內容仍在回放紀錄裡，可再切回來。'))) return
    onRestore(textAt(d, cur))
    close()
  })
  show(n, false)
  if (n === 0) info.textContent = tr('還沒有紀錄：從現在起每次編輯都會記下來。')
}
