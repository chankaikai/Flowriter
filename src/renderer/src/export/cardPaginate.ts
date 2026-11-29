import { buildHtmlDocument } from './exportHtml'
import { cardCss } from './exportStyles'

/** 卡片內文區的實際可用尺寸（與 cardCss 的 padding／邊框對應） */
export const cardBodySize = (w: number, h: number): { w: number; h: number } => ({ w: w - 68 - 76 - 2, h: h - 68 - 86 - 2 })

/**
 * 內容放不進一張卡時自動接續到下一張：實際在隱藏 iframe 裡以同樣的樣式排版量高度，
 * 逐個頂層區塊累計，超過就換卡。標題不會單獨留在卡片底部。
 */
export async function paginateBody(body: string, width: number, height: number, extraCss = ''): Promise<string[]> {
  const iframe = document.createElement('iframe')
  iframe.style.cssText = `position:fixed;left:-20000px;top:0;width:${width}px;height:${height}px;border:0;visibility:hidden`
  iframe.srcdoc = buildHtmlDocument('', `<div class="card"><div class="card-glass"><div class="card-body" id="b">${body}</div></div></div>`).replace('</style>', `${cardCss(width, height)}${extraCss}</style>`)
  document.body.appendChild(iframe)
  try {
    await new Promise<void>((res) => {
      iframe.onload = () => res()
      setTimeout(res, 4000)
    })
    const doc = iframe.contentDocument
    const b = doc?.getElementById('b')
    if (!doc || !b) return [body]
    try {
      await doc.fonts.ready
    } catch {
      /* ignore */
    }
    // 圖片載入完才量得準
    await Promise.all(Array.from(doc.images).map((im) => (im.complete ? 0 : new Promise((r) => { im.onload = im.onerror = () => r(0) }))))
    const kids = Array.from(b.children) as HTMLElement[]
    if (kids.length < 2) return [body]
    const avail = b.clientHeight
    const pages: HTMLElement[][] = [[]]
    let top = kids[0].getBoundingClientRect().top
    kids.forEach((k, i) => {
      const r = k.getBoundingClientRect()
      const cur = pages[pages.length - 1]
      if (cur.length && r.bottom - top > avail) {
        // 標題不要孤零零留在卡片底部：連同它一起移到下一張
        const moved: HTMLElement[] = []
        while (cur.length > 1 && /^H[1-6]$/.test(cur[cur.length - 1].tagName)) moved.unshift(cur.pop()!)
        pages.push([...moved, k])
        top = (moved[0] ?? k).getBoundingClientRect().top
      } else cur.push(k)
      void i
    })
    return pages.map((p) => p.map((k) => k.outerHTML).join('\n'))
  } finally {
    iframe.remove()
  }
}
