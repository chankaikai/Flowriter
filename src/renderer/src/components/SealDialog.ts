// 執行封存／驗證的結果視窗
import type { VerifyResult } from '@/lib/seal'
import { tr } from '@/lib/i18n'

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)
const LABEL: Record<string, string> = { same: '一致', 'code-changed': '代碼已改', 'output-changed': '重跑結果不同', missing: '封存後被刪除', new: '封存後新增' }

export function showSealResult(title: string, lines: string[], r?: VerifyResult): void {
  const mask = document.createElement('div')
  mask.className = 'univer-dialog-mask'
  const rows = r
    ? [
        `<div class="seal-row ${r.sigOk ? 'ok' : 'bad'}">${r.sigOk ? '✓' : '✗'} ${esc(tr('簽名'))}：${esc(tr(r.sigOk ? '封存清單未被改動' : '簽名無效，封存檔可能被竄改'))}</div>`,
        `<div class="seal-row ${r.docSame ? 'ok' : 'warn'}">${r.docSame ? '✓' : '⚠'} ${esc(tr('文件內容'))}：${esc(tr(r.docSame ? '與封存時完全相同' : '封存後有修改'))}</div>`,
        ...r.blocks.map((b) => `<div class="seal-row ${b.status === 'same' ? 'ok' : 'warn'}">${b.status === 'same' ? '✓' : '⚠'} ${esc(b.lang || 'text')} #${b.n + 1}：${esc(tr(LABEL[b.status]))}</div>`)
      ].join('')
    : ''
  mask.innerHTML = `<div class="univer-dialog" style="height:auto;max-height:80vh;width:min(560px,95vw)"><div class="univer-dialog-head"><b>${esc(title)}</b><span><button data-k="x" class="primary">${esc(tr('關閉'))}</button></span></div><div class="seal-body">${lines.map((l) => `<p>${esc(l)}</p>`).join('')}${rows}</div></div>`
  document.body.appendChild(mask)
  const close = () => mask.remove()
  mask.querySelector('[data-k=x]')!.addEventListener('click', close)
  mask.addEventListener('mousedown', (e) => e.target === mask && close())
}
