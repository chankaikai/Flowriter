/** 讀取目前應用程式正在使用的主題與字型，轉成匯出用 CSS：匯出的 PDF／HTML／長圖就和你在畫面上看到的一致。 */
export interface AppLook {
  /** 主題顏色 */
  themeCss: string
  /** 正文／標題／清單／表格／引用／代碼的字型 */
  fontCss: string
  dark: boolean
  bg: string
}

const v = (cs: CSSStyleDeclaration, name: string, def: string): string => cs.getPropertyValue(name).trim() || def

export function readAppLook(): AppLook {
  const root = document.documentElement
  const cs = getComputedStyle(root)
  const bg = v(cs, '--bg', '#ffffff')
  const fg = v(cs, '--fg', '#26241f')
  const muted = v(cs, '--fg-muted', '#6f6b62')
  const accent = v(cs, '--accent', '#b5412c')
  const line = v(cs, '--line-strong', v(cs, '--line', '#e3dfd5'))
  const codeBg = v(cs, '--code-bg', '#f3f1ec')
  const codeFg = v(cs, '--code-fg', fg)
  const block = v(cs, '--block-bg', codeBg)
  const dark = (root.dataset.theme ?? '') !== '' ? cs.colorScheme.includes('dark') : false
  const body = v(cs, '--font-body', 'sans-serif')
  const mono = v(cs, '--font-mono', 'monospace')
  const pick = (n: string) => v(cs, n, '')
  const themeCss = [
    `html{background:${bg}}`,
    `body{background:${bg};color:${fg}}`,
    `h5,h6{color:${muted}}`,
    `a{color:${accent}}`,
    `code{background:${codeBg};color:${codeFg}}`,
    `pre{background:${block};color:${codeFg}}`,
    `pre code{background:none}`,
    `blockquote{border-left-color:${line};color:${muted}}`,
    `th,td,hr,.footnotes{border-color:${line}}`,
    `th{background:${block}}`,
    `.toc{background:${block}}`,
    `:root{--accent:${accent}}`
  ].join('\n')
  const fontCss = [
    `body{font-family:${body}}`,
    pick('--font-h') && `h1,h2,h3,h4,h5,h6{font-family:${pick('--font-h')}}`,
    pick('--font-list') && `li{font-family:${pick('--font-list')}}`,
    pick('--font-num') && `li::marker{font-family:${pick('--font-num')}}`,
    pick('--font-table') && `table,th,td{font-family:${pick('--font-table')}}`,
    pick('--font-quote') && `blockquote{font-family:${pick('--font-quote')}}`,
    `code,pre{font-family:${pick('--font-code') || mono}}`
  ]
    .filter(Boolean)
    .join('\n')
  return { themeCss, fontCss, dark, bg }
}

/** 套用在長圖／輪播卡的外框：底色、卡片色跟著目前主題 */
export function frameOverrideCss(look: AppLook): string {
  return `html,body{background:${look.bg}}
.share-card,.card-glass{background:${look.bg};border-color:rgba(128,128,128,.28);box-shadow:0 18px 44px rgba(0,0,0,${look.dark ? '.5' : '.16'})}
.share-foot,.card-no{color:rgba(128,128,128,.9)}`
}
