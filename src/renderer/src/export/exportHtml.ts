import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkFrontmatter from 'remark-frontmatter'
import remarkRehype from 'remark-rehype'
import rehypeRaw from 'rehype-raw'
import rehypeSlug from 'rehype-slug'
import rehypeKatex from 'rehype-katex'
import rehypeHighlight from 'rehype-highlight'
import rehypeStringify from 'rehype-stringify'
import { EXPORT_CSS, TOC_CSS, SYNTAX_CSS } from './exportStyles'
import { renderMermaid } from '@/lib/mermaid'
import { resolveBindingsInMarkdown, tablesFromMarkdown } from '@/lib/bindings'
import { buildChartSvg, parseChartSpec } from '@/lib/chart'
import { resolveCaptionsInMarkdown } from '@/lib/captions'
import { univerToGrid } from '@/lib/sheetGrid'
import { parseSheetJson } from '@/lib/univerSheet'
import { toAbsolutePath } from '@/lib/path'
import { applyInlineCalcs } from '@/lib/calc'
import { applyInlineExtDom } from '@/lib/inlineExt'
import { bilingualTransform, CALLOUT_TYPES } from '@/lib/mdTransforms'
import { isMusicLang, type MusicLang } from '@/lib/music/types'
import { isScoreFence, renderScoreSvgs } from '@/lib/music/exportMusic'

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/**
 * Markdown → HTML 片段。獨立於編輯器，所以源碼模式下也能匯出。
 * 公式輸出 MathML（Chromium 原生渲染），避免匯出檔還要附帶字型檔。
 */
/** 譜面收起狀態：由編輯器提供，沒給就視為「代碼與譜都輸出」 */
export type MusicHidden = (lang: string, ordinal: number) => 'code' | 'score' | null

export async function renderHtmlBody(md: string, docDir: string | null, musicHidden?: MusicHidden, live = false): Promise<string> {
  md = resolveCaptionsInMarkdown(resolveBindingsInMarkdown(md, live))
  const file = await unified()
    .use(remarkParse)
    .use(remarkFrontmatter, ['yaml'])
    .use(remarkGfm)
    .use(remarkMath)
    .use((() => (tree: unknown) => void bilingualTransform(tree)) as never)
    .use(remarkRehype, {
      allowDangerousHtml: true,
      handlers: { yaml: () => undefined }
    })
    .use(rehypeRaw)
    .use(rehypeSlug)
    .use(rehypeKatex, { output: 'mathml' as const, throwOnError: false })
    .use(rehypeHighlight, { detect: false, ignoreMissing: true, plainText: ['mermaid'] })
    .use(rehypeStringify)
    .process(applyInlineCalcs(md))

  const dom = new DOMParser().parseFromString(`<body>${String(file)}</body>`, 'text/html')
  applyInlineExtDom(dom.body)

  // > [!NOTE] → 提示框
  const coRe = new RegExp(`^\\[!(${CALLOUT_TYPES.join('|')})\\]\\s*`, 'i')
  for (const bq of Array.from(dom.querySelectorAll('blockquote'))) {
    const p0 = bq.querySelector(':scope > p')
    const m = p0 && coRe.exec(p0.textContent || '')
    if (!p0 || !m) continue
    const first = p0.firstChild
    if (first?.nodeType === 3) first.textContent = (first.textContent || '').replace(coRe, '')
    bq.classList.add('callout', `callout-${m[1].toLowerCase()}`)
    const label = dom.createElement('div')
    label.className = 'callout-title'
    label.textContent = m[1].toUpperCase()
    bq.insertBefore(label, bq.firstChild)
  }

  // [TOC] → 由標題組成的目錄（標題 id 由 rehype-slug 產生）
  for (const p of Array.from(dom.querySelectorAll('p'))) {
    if (!/^\[toc\]$/i.test((p.textContent || '').trim())) continue
    const heads = Array.from(dom.querySelectorAll('h1,h2,h3,h4,h5,h6')).filter((h) => h.id)
    if (!heads.length) {
      p.remove()
      continue
    }
    const min = Math.min(...heads.map((h) => Number(h.tagName[1])))
    const nav = dom.createElement('nav')
    nav.className = 'toc'
    nav.innerHTML =
      '<div class="toc-title">目錄</div>' +
      heads
        .map(
          (h) =>
            `<a href="#${escapeHtml(h.id)}" style="padding-left:${(Number(h.tagName[1]) - min) * 16}px">${escapeHtml(h.textContent || '')}</a>`
        )
        .join('')
    p.replaceWith(nav)
  }

  // ```chart → 內嵌 SVG（資料取自文件裡的表格）
  const charts = Array.from(dom.querySelectorAll('pre > code.language-chart'))
  if (charts.length) {
    const tables = tablesFromMarkdown(md)
    let cn = -1
    for (const code of charts) {
      cn++
      if (musicHidden?.('chart', cn) === 'score') continue // 渲染收起：只留代碼
      const r = buildChartSvg(parseChartSpec(code.textContent || ''), tables)
      if ('error' in r) continue
      const fig = dom.createElement('figure')
      fig.className = 'chart'
      if (live) fig.setAttribute('data-fw-chart', encodeURIComponent(JSON.stringify(parseChartSpec(code.textContent || ''))))
      fig.innerHTML = r.svg
      code.parentElement?.replaceWith(fig)
    }
  }

  // ```univer → HTML 表格（渲染收起時只留 JSON 代碼；預設收起代碼）
  {
    let un = -1
    for (const code of Array.from(dom.querySelectorAll('pre > code.language-univer'))) {
      un++
      if (musicHidden?.('univer', un) === 'score') continue
      const rows = univerToGrid(parseSheetJson(code.textContent || '')).sheets[0]?.rows ?? []
      if (!rows.length) continue
      const tb = dom.createElement('table')
      rows.forEach((r, i) => {
        const tr = dom.createElement('tr')
        const w = Math.max(...rows.map((x) => x.length))
        for (let c = 0; c < w; c++) {
          const cell = dom.createElement(i === 0 ? 'th' : 'td')
          cell.textContent = r[c] === null || r[c] === undefined ? '' : String(r[c])
          tr.appendChild(cell)
        }
        tb.appendChild(tr)
      })
      code.parentElement?.replaceWith(tb)
    }
  }

  // Mermaid → 內嵌 SVG
  const blocks = Array.from(dom.querySelectorAll('pre > code.language-mermaid'))
  let mn = -1
  for (const code of blocks) {
    mn++
    if (musicHidden?.('mermaid', mn) === 'score') continue // 圖表收起：只留代碼
    try {
      const svg = await renderMermaid(code.textContent || '', false)
      const holder = dom.createElement('div')
      holder.className = 'diagram'
      holder.innerHTML = svg
      code.parentElement?.replaceWith(holder)
    } catch {
      /* 語法錯誤時保留原始代碼塊 */
    }
  }

  // 樂譜 → 內嵌 SVG：收起代碼就只輸出譜；收起譜面就只保留代碼文字；兩者都顯示就先譜後碼
  const ord: Record<string, number> = {}
  for (const code of Array.from(dom.querySelectorAll('pre > code'))) {
    const lang = (/language-([\w-]+)/.exec(code.className)?.[1] ?? '').toLowerCase()
    if (!isMusicLang(lang)) continue
    const src = (code.textContent || '').replace(/\n$/, '')
    if (!isScoreFence(lang as MusicLang, src)) continue
    const n = (ord[lang] = (ord[lang] ?? -1) + 1)
    const mode = musicHidden?.(lang, n) ?? null
    if (mode === 'score') continue // 只要代碼
    const svgs = await renderScoreSvgs(lang as MusicLang, src)
    if (!svgs.length) continue // 渲染失敗：保留代碼，不要讓匯出少東西
    const holder = dom.createElement('div')
    holder.className = 'diagram score'
    holder.innerHTML = svgs.map((x) => `<div class="score-page">${x}</div>`).join('')
    const pre = code.parentElement
    if (!pre) continue
    if (mode === 'code') pre.replaceWith(holder)
    else pre.parentElement?.insertBefore(holder, pre)
  }

  // 腳註：與編輯器一致——引用顯示成藍色 [名稱]（樣式／是否顯示編號跟隨腳註面板的設定），滑過顯示內容，
  // 定義前面加「名稱.」。標籤與樣式直接寫進元素（行內 style），不依賴樣式表能否選到 remark 產生的屬性。
  const cls = typeof document !== 'undefined' ? document.body.classList : null
  const fnParen = !!cls?.contains('fn-paren')
  const fnPlain = !!cls?.contains('fn-plain')
  const fnNoNum = !!cls?.contains('fn-nonum')
  const FN_COLOR = 'color:#2f7fe0;font-weight:600;text-decoration:none'
  const fnLabel = (idOrHref: string): string => {
    const raw = idOrHref.replace(/^#/, '').replace(/^(user-content-)?fn-/, '')
    try {
      return decodeURIComponent(raw)
    } catch {
      return raw
    }
  }
  const isFnDef = (id: string) => /^(user-content-)?fn-/.test(id)
  for (const a of Array.from(dom.querySelectorAll('sup > a'))) {
    const href = a.getAttribute('href') || ''
    if (!a.hasAttribute('data-footnote-ref') && !/^#(user-content-)?fn-/.test(href)) continue
    const label = fnLabel(href)
    const li = dom.getElementById(href.replace(/^#/, ''))
    const t = (li?.textContent || '').replace(/[↩\uFE0E]/g, '').replace(/\s+/g, ' ').trim()
    if (t) a.setAttribute('title', t.length > 240 ? `${t.slice(0, 240)}…` : t)
    a.setAttribute('style', `${FN_COLOR};font-size:.78em`)
    a.textContent = fnNoNum ? '†' : fnParen ? `(${label})` : fnPlain ? label : `[${label}]`
  }
  for (const li of Array.from(dom.querySelectorAll('section.footnotes li, [data-footnotes] li'))) {
    if (!isFnDef(li.id)) continue
    const n = dom.createElement('span')
    n.setAttribute('style', `${FN_COLOR};margin-right:8px`)
    n.textContent = `${fnLabel(li.id)}.`
    const host = li.querySelector(':scope > p') ?? li
    host.insertBefore(n, host.firstChild)
  }

  // 互動網頁：每張表標上名稱（執行環境用來找表、綁定、圖表與代碼塊的 @data）
  if (live) {
    const refs = tablesFromMarkdown(md)
    Array.from(dom.querySelectorAll('table')).forEach((t, i) => t.setAttribute('data-fw-names', JSON.stringify(refs[i]?.names ?? [])))
  }

  // 本機圖片 → data URL，使匯出檔可獨立開啟
  const imgs = Array.from(dom.querySelectorAll('img'))
  await Promise.all(
    imgs.map(async (img) => {
      const abs = toAbsolutePath(docDir, img.getAttribute('src') || '')
      if (!abs) return
      const url = await window.api.readDataUrl(abs)
      if (url) img.setAttribute('src', url)
    })
  )

  return dom.body.innerHTML
}

export function buildHtmlDocument(title: string, body: string, extraCss = '', script = ''): string {
  return `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${EXPORT_CSS}${TOC_CSS}${SYNTAX_CSS}${extraCss}</style>
</head>
<body>
${body}
${script ? `<script>${script.replace(/<\/script/gi, '<\\/script')}</script>` : ''}
</body>
</html>
`
}
