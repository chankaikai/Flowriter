/** 把一塊譜的各頁 SVG 排成一份 HTML，交給匯出 PDF 的指令（每頁譜一張 A4）。 */
export function scoreHtml(title: string, svgs: string[]): string {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
  const pages = svgs.map((s, i) => `<section class="pg"${i === svgs.length - 1 ? ' style="break-after:auto"' : ''}>${s}</section>`).join('\n')
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
@page{size:A4;margin:14mm}
html,body{margin:0;background:#fff;color:#000}
.pg{break-after:page;page-break-after:always}
.pg svg{display:block;width:100%;height:auto;max-height:265mm}
</style></head><body>${pages}</body></html>`
}
