import { tr } from '../locales'

// 代碼塊語言下拉：在英文名後面補上中文說明（只改畫面，不改存進檔案的語言名）。
// Crepe 的語言清單是它自己渲染的，名稱就是寫進 Markdown 圍欄的值，所以不能直接改名；
// 這裡給選單項目加上 data-zh 屬性，由 CSS 的 ::after 顯示。
export const LANG_ZH: Record<string, string> = {
  text: '純文字',
  mermaid: '流程圖／圖表',
  abc: 'ABC 五線譜',
  jianpu: '簡譜',
  tab: '六線吉他譜',
  mei: 'MEI 樂譜',
  univer: '試算表',
  chart: '圖表',
  sonify: '數據轉音樂',
  lilypond: 'LilyPond 五線譜',
  gongche: '工尺譜',
  html: '網頁',
  css: '樣式表',
  json: '資料格式',
  markdown: 'Markdown 文件',
  sql: '資料庫查詢',
  shell: '命令列',
  yaml: '設定檔',
  xml: '標記語言'
}

let installed = false

function apply(): void {
  document.querySelectorAll<HTMLElement>('.milkdown-code-block .language-list li, .milkdown-code-block .language-button').forEach((el) => {
    const raw = LANG_ZH[(el.textContent ?? '').trim().toLowerCase()]
    const zh = raw ? tr(raw) : ''
    if (zh) {
      if (el.dataset.zh !== zh) el.dataset.zh = zh
    } else if (el.dataset.zh) delete el.dataset.zh
  })
}

/** 只需呼叫一次；之後每秒與每次點擊／輸入時補上標註（成本只是兩個 querySelectorAll） */
export function installLangZh(): void {
  if (installed || typeof document === 'undefined') return
  installed = true
  let raf = 0
  const soon = () => {
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(apply)
  }
  document.addEventListener('click', soon, true)
  document.addEventListener('keyup', soon, true)
  window.setInterval(() => {
    if (!document.hidden) apply()
  }, 1500)
}
