// 全螢幕試算表編輯對話框：以 Univer 編輯一份網格，按「完成」回傳修改後的網格（取消回 null）。
import { mountUniver } from './univerSheet'
import { gridToUniver, univerToGrid, type Grid } from './sheetGrid'

export function editGridDialog(grid: Grid, labels = { ok: '完成', cancel: '取消', title: '表格編輯器' }): Promise<Grid | null> {
  return new Promise((resolve) => {
    const mask = document.createElement('div')
    mask.className = 'univer-dialog-mask'
    mask.innerHTML = `<div class="univer-dialog"><div class="univer-dialog-head"><b></b><span><button data-k="cancel"></button><button data-k="ok" class="primary"></button></span></div><div class="univer-dialog-body"></div></div>`
    ;(mask.querySelector('b') as HTMLElement).textContent = labels.title
    ;(mask.querySelector('[data-k=cancel]') as HTMLElement).textContent = labels.cancel
    ;(mask.querySelector('[data-k=ok]') as HTMLElement).textContent = labels.ok
    const body = mask.querySelector('.univer-dialog-body') as HTMLElement
    body.textContent = '載入中…'
    document.body.appendChild(mask)
    let handle: Awaited<ReturnType<typeof mountUniver>> | undefined
    let done = false
    const close = (r: Grid | null) => {
      if (done) return
      done = true
      const snap = r ? handle?.save() : null
      const out = r && snap ? univerToGrid(snap) : null
      handle?.dispose()
      mask.remove()
      window.removeEventListener('keydown', onKey, true)
      resolve(out)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        close(null)
      }
    }
    window.addEventListener('keydown', onKey, true)
    mask.querySelector('[data-k=cancel]')!.addEventListener('click', () => close(null))
    mask.querySelector('[data-k=ok]')!.addEventListener('click', () => close(grid))
    mountUniver(body, JSON.stringify(gridToUniver(grid)), () => undefined)
      .then((h) => {
        handle = h
        if (done) h.dispose()
        else if (body.firstChild?.nodeType === 3) body.removeChild(body.firstChild)
      })
      .catch((e: unknown) => {
        body.textContent = '載入失敗：' + String((e as Error)?.message ?? e).slice(0, 120)
      })
  })
}
