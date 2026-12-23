import { hiddenModeFor as musicHiddenMode } from '@/editor/blockTools'
import { readAppLook, frameOverrideCss } from '@/export/appTheme'
import { fwRuntime, APP_CSS } from '@/export/appRuntime'
import { SHARE_CSS } from '@/export/exportStyles'
import { loadExportOpts, optionsCss, withTitle, withToc } from '@/export/exportOptions'
import { dirname, stripExt, basename } from './path'

export type BatchKind = 'md' | 'html' | 'pdf' | 'docx' | 'png' | 'app'

export const BATCH_KINDS: { kind: BatchKind; label: string }[] = [
  { kind: 'html', label: '網頁 HTML' },
  { kind: 'pdf', label: 'PDF' },
  { kind: 'docx', label: 'Word（.docx）' },
  { kind: 'md', label: 'Markdown' },
  { kind: 'png', label: '長圖 PNG' },
  { kind: 'app', label: '互動網頁' }
]

/** 把一批 .md 用和單篇匯出相同的流程各自輸出到同一個資料夾。回傳成功與失敗的篇數。 */
export async function exportBatch(
  paths: string[],
  kinds: BatchKind[],
  outDir: string,
  titleOn: boolean,
  onProgress: (done: number, total: number, name: string) => void
): Promise<{ ok: number; fail: number }> {
  const { buildHtmlDocument, renderHtmlBody } = await import('@/export/exportHtml')
  const total = paths.length * kinds.length
  let done = 0
  let ok = 0
  let fail = 0
  for (const path of paths) {
    const file = await window.api.readFile(path)
    const base = stripExt(basename(path))
    const dir = dirname(path)
    for (const kind of kinds) {
      onProgress(done, total, base)
      try {
        let out: string | null = null
        if (!file) throw new Error('read')
        const md = file.content
        const opts = loadExportOpts()
        const mdT = withTitle(md, base, titleOn)
        const look = readAppLook()
        if (kind === 'md') out = await window.api.exportWrite(outDir, base, 'md', md)
        else if (kind === 'docx') out = await window.api.exportWrite(outDir, base, 'docx', await (await import('@/export/exportDocx')).buildDocx(md, musicHiddenMode))
        else if (kind === 'app') {
          const body = await renderHtmlBody(mdT, dir, musicHiddenMode, true)
          out = await window.api.exportWrite(outDir, base + '-app', 'html', buildHtmlDocument(base, body, optionsCss(opts, 'html', look) + APP_CSS, `(${fwRuntime.toString()})()`))
        } else if (kind === 'png') {
          const body = await renderHtmlBody(mdT, dir, musicHiddenMode)
          const html = buildHtmlDocument(base, `<main class="share-card">${body}</main><p class="share-foot">FLOWITER</p>`).replace('</style>', `${SHARE_CSS}${look.themeCss}\n${look.fontCss}\n${frameOverrideCss(look)}</style>`)
          out = await window.api.exportImage({ name: base, html, width: 760, dir: outDir })
        } else {
          const body = await renderHtmlBody(withToc(mdT, opts.toc), dir, musicHiddenMode)
          const html = buildHtmlDocument(base, body, optionsCss(opts, kind === 'html' ? 'html' : 'pdf', look))
          out = kind === 'html' ? await window.api.exportWrite(outDir, base, 'html', html) : await window.api.exportPdf({ name: base, html, dir: outDir })
        }
        if (out) ok++
        else fail++
      } catch (err) {
        console.error(err)
        fail++
      }
      done++
    }
  }
  onProgress(total, total, '')
  return { ok, fail }
}
