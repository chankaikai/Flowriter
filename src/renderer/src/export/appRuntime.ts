/* eslint-disable */
// @ts-nocheck
// 「文件打包成程序」的執行環境：匯出的 HTML 裡內嵌這個函式（用 toString 序列化），必須完全自包含——不能引用任何外部符號。
// 功能：表格儲存格可編輯、{{表!B3}} 綁定即時重算、chart 圖表即時重畫、JavaScript 代碼塊可執行（// @data 取表、// @out 寫回表）。
export function fwRuntime(): void {
  const PAL = ['#4c78a8', '#f58518', '#54a24b', '#e45756', '#72b7b2', '#b279a2', '#9d755d', '#bab0ac']
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
  const tables = []
  document.querySelectorAll('table[data-fw-names]').forEach((el, i) => {
    let names = []
    try { names = JSON.parse(el.getAttribute('data-fw-names') || '[]') } catch (e) {}
    tables.push({ el, index: i + 1, names })
    el.querySelectorAll('th,td').forEach((c) => c.setAttribute('contenteditable', 'plaintext-only'))
  })
  const find = (ref) => {
    ref = String(ref).trim()
    const n = /^(?:#|t)(\d+)$/i.exec(ref)
    if (n) return tables.find((t) => t.index === +n[1])
    return tables.find((t) => t.names.indexOf(ref) >= 0)
  }
  const cellVal = (s) => {
    const x = String(s).trim().replace(/,/g, '')
    return x !== '' && isFinite(Number(x)) && !/^0\d/.test(x) ? Number(x) : String(s).trim()
  }
  const rowsOf = (t) => Array.prototype.map.call(t.el.rows, (r) => Array.prototype.map.call(r.cells, (c) => cellVal(c.textContent)))
  const colIdx = (s) => { let c = 0; for (const ch of s.toUpperCase()) c = c * 26 + ch.charCodeAt(0) - 64; return c - 1 }
  const addr = (a) => { const m = /^([A-Za-z]+)(\d+)$/.exec(a); return [+m[2] - 1, colIdx(m[1])] }
  const fmt = (v) => (typeof v === 'number' ? (Number.isInteger(v) ? v.toLocaleString('en-US') : String(Math.round(v * 1e6) / 1e6)) : v == null ? '' : String(v))

  function evalBind(b) {
    const t = find(b.table)
    if (!t) return null
    const rows = rowsOf(t)
    const [r1, c1] = addr(b.a)
    if (!b.b) return fmt((rows[r1] || [])[c1])
    const [r2, c2] = addr(b.b)
    const nums = []
    for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++)
      for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) { const v = (rows[r] || [])[c]; if (typeof v === 'number') nums.push(v) }
    const sum = nums.reduce((s, x) => s + x, 0)
    switch (b.fn) {
      case 'sum': return fmt(sum)
      case 'avg': return nums.length ? fmt(sum / nums.length) : null
      case 'min': return nums.length ? fmt(Math.min.apply(null, nums)) : null
      case 'max': return nums.length ? fmt(Math.max.apply(null, nums)) : null
      case 'count': return String(nums.length)
      default: return fmt(((rows[r1] || [])[c1]))
    }
  }
  function updateBinds() {
    document.querySelectorAll('[data-fw-bind]').forEach((el) => {
      try {
        const v = evalBind(JSON.parse(decodeURIComponent(el.getAttribute('data-fw-bind'))))
        if (v !== null) el.textContent = v
      } catch (e) {}
    })
  }

  const nice = (max) => { if (max <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(max))); const f = max / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p }
  const num = (v) => (Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100))
  function chartSvg(spec) {
    const m = /^(.+?)\s*!\s*([A-Za-z]+)(\d+)\s*:\s*([A-Za-z]+)(\d+)$/.exec(spec.data || '')
    if (!m) return null
    const t = find(m[1])
    if (!t) return null
    const rows = rowsOf(t)
    const cs = [colIdx(m[2]), colIdx(m[4])].sort((a, b) => a - b)
    const rs = [+m[3] - 1, +m[5] - 1].sort((a, b) => a - b)
    const cats = []
    for (let r = rs[0] + 1; r <= rs[1]; r++) cats.push(String((rows[r] || [])[cs[0]] ?? ''))
    const series = []
    for (let c = cs[0] + 1; c <= cs[1]; c++) {
      const vals = []
      for (let r = rs[0] + 1; r <= rs[1]; r++) { const v = (rows[r] || [])[c]; vals.push(typeof v === 'number' ? v : Number(v) || 0) }
      series.push({ name: String((rows[rs[0]] || [])[c] ?? ''), vals })
    }
    if (!cats.length || !series.length) return null
    const W = 640, H = 360
    const o = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" width="100%" font-size="12">']
    if (spec.title) o.push('<text x="' + W / 2 + '" y="20" text-anchor="middle" font-size="14" font-weight="600" fill="currentColor">' + esc(spec.title) + '</text>')
    if (spec.type === 'pie') {
      const vals = series[0].vals.map((v) => Math.max(0, v))
      const total = vals.reduce((a, b) => a + b, 0) || 1
      const cx = W / 2 - 80, cy = H / 2 + 6, r = 120
      let a0 = -Math.PI / 2
      vals.forEach((v, i) => {
        const a1 = a0 + (v / total) * Math.PI * 2
        const x0 = cx + r * Math.cos(a0), y0 = cy + r * Math.sin(a0), x1 = cx + r * Math.cos(a1), y1 = cy + r * Math.sin(a1)
        o.push(v / total >= 0.9999 ? '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="' + PAL[i % 8] + '"/>' : '<path d="M' + cx + ',' + cy + ' L' + x0 + ',' + y0 + ' A' + r + ',' + r + ' 0 ' + (a1 - a0 > Math.PI ? 1 : 0) + ' 1 ' + x1 + ',' + y1 + ' Z" fill="' + PAL[i % 8] + '" stroke="#fff"/>')
        a0 = a1
      })
      cats.forEach((c, i) => o.push('<rect x="' + (W - 190) + '" y="' + (50 + i * 20) + '" width="10" height="10" fill="' + PAL[i % 8] + '"/><text x="' + (W - 174) + '" y="' + (59 + i * 20) + '" fill="currentColor">' + esc(c.slice(0, 12)) + ' ' + ((vals[i] / total) * 100).toFixed(1) + '%</text>'))
      o.push('</svg>')
      return o.join('')
    }
    const L = 52, R = 16, T = spec.title ? 34 : 14, B = 52
    const pw = W - L - R, ph = H - T - B
    let mx = 0
    series.forEach((s) => s.vals.forEach((v) => { if (v > mx) mx = v }))
    mx = nice(mx)
    const y = (v) => T + ph - (v / mx) * ph
    for (let i = 0; i <= 5; i++) { const v = (mx / 5) * i; o.push('<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="currentColor" stroke-opacity=".15"/><text x="' + (L - 6) + '" y="' + (y(v) + 4) + '" text-anchor="end" fill="currentColor" fill-opacity=".7">' + num(v) + '</text>') }
    const step = pw / cats.length
    cats.forEach((c, i) => o.push('<text x="' + (L + step * (i + 0.5)) + '" y="' + (H - B + 16) + '" text-anchor="middle" fill="currentColor" fill-opacity=".8">' + esc(c.slice(0, 8)) + '</text>'))
    if (spec.type === 'bar') {
      const bw = (step * 0.7) / series.length
      series.forEach((s, si) => s.vals.forEach((v, i) => o.push('<rect x="' + (L + step * i + step * 0.15 + bw * si) + '" y="' + y(Math.max(v, 0)) + '" width="' + bw + '" height="' + Math.abs(y(v) - y(0)) + '" fill="' + PAL[si % 8] + '"/>')))
    } else {
      series.forEach((s, si) => {
        o.push('<polyline points="' + s.vals.map((v, i) => (L + step * (i + 0.5)) + ',' + y(v)).join(' ') + '" fill="none" stroke="' + PAL[si % 8] + '" stroke-width="2"/>')
        s.vals.forEach((v, i) => o.push('<circle cx="' + (L + step * (i + 0.5)) + '" cy="' + y(v) + '" r="3" fill="' + PAL[si % 8] + '"/>'))
      })
    }
    if (series.length > 1 || series[0].name) series.forEach((s, i) => o.push('<rect x="' + (60 + i * 110) + '" y="' + (H - 16) + '" width="10" height="10" fill="' + PAL[i % 8] + '"/><text x="' + (75 + i * 110) + '" y="' + (H - 7) + '" fill="currentColor">' + esc(s.name.slice(0, 10)) + '</text>'))
    o.push('</svg>')
    return o.join('')
  }
  function updateCharts() {
    document.querySelectorAll('[data-fw-chart]').forEach((el) => {
      try { const s = chartSvg(JSON.parse(decodeURIComponent(el.getAttribute('data-fw-chart')))); if (s) el.innerHTML = s } catch (e) {}
    })
  }
  const refresh = () => { updateBinds(); updateCharts() }
  document.addEventListener('input', (e) => { if (e.target && e.target.closest && e.target.closest('table[data-fw-names]')) refresh() })

  // 代碼塊：▶ 執行（JavaScript 直接跑；Python 與 SQL 以 WebAssembly 在頁面內跑，首次需從 jsDelivr 下載引擎）
  const PYODIDE = 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/'
  const SQLJS = 'https://cdn.jsdelivr.net/npm/sql.js@1.10.3/dist/'
  const loadScript = (src) => new Promise((ok, no) => {
    const s = document.createElement('script')
    s.src = src
    s.onload = ok
    s.onerror = () => no(new Error('無法下載執行引擎（需要網路，首次約數 MB～10 MB）：' + src))
    document.head.appendChild(s)
  })
  let pyP = null, sqlP = null
  const getPy = () => (pyP = pyP || loadScript(PYODIDE + 'pyodide.js').then(() => window.loadPyodide({ indexURL: PYODIDE })).catch((e) => { pyP = null; throw e }))
  const getSql = () => (sqlP = sqlP || loadScript(SQLJS + 'sql-wasm.js').then(() => window.initSqlJs({ locateFile: (f) => SQLJS + f })).catch((e) => { sqlP = null; throw e }))

  const directives = (src) => {
    const data = [], outs = []
    src.split(/\r?\n/).forEach((l) => {
      const m = /^\s*(?:\/\/|#|--)\s*@(data|out)\s+(.+?)\s*$/.exec(l)
      if (m) (m[1] === 'data' ? data : outs).push(m[2])
    })
    return { data, out: outs[0] || null }
  }
  const writeBack = (name, grid) => {
    const t = find(name)
    if (!t || !grid || !grid.length) return false
    const tb = t.el
    while (tb.rows.length) tb.deleteRow(0)
    grid.forEach((r, ri) => { const tr = tb.insertRow(); r.forEach((v) => { const c = document.createElement(ri === 0 ? 'th' : 'td'); c.textContent = v == null ? '' : String(v); c.setAttribute('contenteditable', 'plaintext-only'); tr.appendChild(c) }) })
    refresh()
    return true
  }
  const gridOfJson = (text) => {
    let data = null
    try { data = JSON.parse(text) } catch (e) {}
    if (!Array.isArray(data) || !data.length) return null
    if (Array.isArray(data[0])) return data
    const keys = Object.keys(data[0])
    return [keys].concat(data.map((o) => keys.map((k) => o[k])))
  }
  const dataVars = (dir, log) => {
    const names = [], vals = []
    dir.data.forEach((d, i) => {
      const t = find(d)
      if (!t) return log('找不到表：' + d)
      const rows = rowsOf(t)
      const suffix = i === 0 ? '' : String(i + 1)
      const head = rows[0] || []
      names.push('DATA' + suffix, 'TABLE' + suffix)
      vals.push(rows, rows.slice(1).map((r) => { const o = {}; head.forEach((h, k) => { o[String(h)] = r[k] }); return o }))
    })
    return { names, vals }
  }
  const q = (s) => '"' + String(s).replace(/"/g, '""') + '"'

  async function runJs(src, log, dir) {
    const { names, vals } = dataVars(dir, log)
    new Function('console', ...names, src).call(null, { log, info: log, warn: log, error: log }, ...vals)
    return (lines) => gridOfJson(lines[lines.length - 1])
  }
  async function runPy(src, log, dir, status) {
    status('載入 Python 環境中（首次需下載約 10 MB）…')
    const py = await getPy()
    status('執行中…')
    const { names, vals } = dataVars(dir, log)
    const pre = ['import json as _json']
    names.forEach((n, i) => pre.push(n + ' = _json.loads(' + JSON.stringify(JSON.stringify(vals[i])) + ')'))
    py.setStdout({ batched: (t) => log(t) })
    py.setStderr({ batched: (t) => log(t) })
    const r = await py.runPythonAsync(pre.join('\n') + '\n' + src)
    if (r !== undefined && r !== null) log(String(r))
    return (lines) => gridOfJson(lines[lines.length - 1])
  }
  async function runSql(src, log, dir, status) {
    if (!/^\s*(?:(?:--[^\n]*|\/\*[\s\S]*?\*\/)\s*)*(select|with)\b/i.test(src)) throw new Error('只允許 SELECT／WITH 查詢')
    status('載入 SQL 引擎中（首次需下載約 1 MB）…')
    const SQL = await getSql()
    status('執行中…')
    const db = new SQL.Database()
    try {
      tables.forEach((t) => {
        const rows = rowsOf(t)
        if (!rows.length) return
        const seen = {}
        const head = rows[0].map((h, i) => { let n = String(h) || 'col' + (i + 1); while (seen[n]) n += '_'; seen[n] = 1; return n })
        const tn = 't' + t.index
        db.run('CREATE TABLE ' + q(tn) + ' (' + head.map(q).join(',') + ')')
        const st = db.prepare('INSERT INTO ' + q(tn) + ' VALUES (' + head.map(() => '?').join(',') + ')')
        rows.slice(1).forEach((r) => st.run(head.map((_, i) => (r[i] === undefined ? null : r[i]))))
        st.free()
        t.names.forEach((n) => { if (n && n !== tn) try { db.run('CREATE VIEW ' + q(n) + ' AS SELECT * FROM ' + q(tn)) } catch (e) {} })
      })
      const res = db.exec(src)
      const last = res[res.length - 1]
      if (!last) { log('（沒有結果）'); return () => null }
      log(last.columns.join(' | '))
      last.values.slice(0, 5000).forEach((r) => log(r.map((v) => (v === null ? 'NULL' : String(v))).join(' | ')))
      if (last.values.length > 5000) log('…（結果過多，只顯示前 5000 列）')
      return () => [last.columns].concat(last.values)
    } finally { db.close() }
  }
  const RUNNERS = [
    [/^language-(javascript|js)$/, runJs],
    [/^language-(python|python3|py)$/, runPy],
    [/^language-sql$/, runSql]
  ]
  document.querySelectorAll('pre > code').forEach((code) => {
    const cls = Array.prototype.find.call(code.classList, (c) => RUNNERS.some((r) => r[0].test(c)))
    if (!cls) return
    const run = RUNNERS.find((r) => r[0].test(cls))[1]
    const pre = code.parentElement
    const bar = document.createElement('div')
    bar.className = 'fw-run'
    const btn = document.createElement('button')
    btn.textContent = '▶ 執行'
    const out = document.createElement('pre')
    out.className = 'fw-out'
    out.hidden = true
    bar.appendChild(btn)
    pre.parentElement.insertBefore(bar, pre)
    pre.parentElement.insertBefore(out, pre.nextSibling)
    btn.addEventListener('click', async () => {
      const src = code.textContent || ''
      const lines = []
      const log = (...a) => lines.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '))
      const status = (t) => { out.hidden = false; out.textContent = t }
      const dir = directives(src)
      btn.disabled = true
      try {
        const toGrid = await run(src, log, dir, status)
        if (dir.out) {
          const g = toGrid(lines)
          if (g && writeBack(dir.out, g)) log('（已寫回表「' + dir.out + '」）')
        }
      } catch (e) { log('錯誤：' + (e && e.message ? e.message : e)) }
      btn.disabled = false
      out.hidden = false
      out.textContent = lines.join('\n') || '（沒有輸出）'
    })
  })
  // 提示列
  if (tables.length) {
    const tip = document.createElement('div')
    tip.className = 'fw-tip'
    tip.textContent = '這是可互動的文件：直接改表格裡的數字，正文數字與圖表會跟著變；程式碼區塊可按「執行」。'
    document.body.insertBefore(tip, document.body.firstChild)
  }
  refresh()
}

export const APP_CSS = `
.fw-tip{margin:0 0 18px;padding:8px 12px;border-radius:9px;background:rgba(80,130,220,.12);font-size:13px}
table[data-fw-names] td[contenteditable],table[data-fw-names] th[contenteditable]{outline:none;cursor:text}
table[data-fw-names] td:focus,table[data-fw-names] th:focus{background:rgba(80,130,220,.15)}
.fw-run{margin:12px 0 -6px}
.fw-run button{padding:6px 14px;border:0;border-radius:9px;background:rgba(128,128,128,.18);font:600 12.5px system-ui;cursor:pointer;color:inherit}
.fw-run button:hover{background:rgba(128,128,128,.3)}
.fw-out{margin:0 0 14px;padding:10px 12px;border-radius:8px;background:rgba(128,128,128,.1);white-space:pre-wrap;font:12.5px/1.6 ui-monospace,Consolas,monospace}
[data-fw-bind]{background:rgba(80,130,220,.1);border-radius:3px;padding:0 2px}
`
