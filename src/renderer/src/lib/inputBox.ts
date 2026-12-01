// 資料來源輸入框：一行文字（網址或檔案路徑）＋「選檔…」按鈕。取消回 null。
export function sourceBox(initial: string, pick: () => Promise<string | null>): Promise<string | null> {
  return new Promise((resolve) => {
    const mask = document.createElement('div')
    mask.className = 'univer-dialog-mask'
    mask.innerHTML = `<div class="univer-dialog" style="height:auto;width:min(560px,92vw)"><div class="univer-dialog-head"><b>資料來源</b><span><button data-k="cancel">取消</button><button data-k="ok" class="primary">確定</button></span></div><div style="padding:14px;display:flex;flex-direction:column;gap:8px"><div style="display:flex;gap:6px"><input type="text" style="flex:1;padding:6px 8px;border-radius:6px;border:1px solid #8886;background:transparent;color:inherit" placeholder="https://…/data.json　或　C:\\data\\sales.csv"/><button data-k="pick" style="padding:4px 12px;border-radius:6px;border:1px solid #8886;background:transparent;color:inherit;cursor:pointer">選檔…</button></div><small style="opacity:.65">支援 csv、json（二維陣列或物件陣列）、xlsx；網址限 http/https，最大 5 MB。留空並確定＝取消連結。</small></div></div>`
    const input = mask.querySelector('input') as HTMLInputElement
    input.value = initial
    document.body.appendChild(mask)
    input.focus()
    const close = (v: string | null) => {
      mask.remove()
      resolve(v)
    }
    mask.querySelector('[data-k=cancel]')!.addEventListener('click', () => close(null))
    mask.querySelector('[data-k=ok]')!.addEventListener('click', () => close(input.value.trim()))
    mask.querySelector('[data-k=pick]')!.addEventListener('click', async () => {
      const p = await pick().catch(() => null)
      if (p) input.value = p
    })
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') close(input.value.trim())
      else if (e.key === 'Escape') close(null)
    })
  })
}
