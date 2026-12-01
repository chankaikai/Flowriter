// ```chart 代碼塊：從文件裡的表格畫柱狀圖／折線圖／圓餅圖（純 SVG，不依賴圖表庫）。
//   type: bar | line | pie
//   data: 表名!A1:C6   （第一列＝系列名，第一欄＝類別；表名同 {{…}} 綁定）
//   title: 標題（可省略）
import { findRef, type TableRef } from './bindings'
import type { GridCell } from './sheetGrid'

export interface ChartSpec {
  type: 'bar' | 'line' | 'pie'
  data: string
  title: string
}

export function parseChartSpec(code: string): ChartSpec {
  const kv: Record<string, string> = {}
  for (const line of code.split(/\r?\n/)) {
    const m = /^\s*(\w+)\s*[:：]\s*(.+?)\s*$/.exec(line)
    if (m) kv[m[1].toLowerCase()] = m[2]
  }
  const t = (kv.type ?? 'bar').toLowerCase()
  return { type: t === 'line' || t === 'pie' ? t : 'bar', data: kv.data ?? '', title: kv.title ?? '' }
}

const PALETTE = ['#4c78a8', '#f58518', '#54a24b', '#e45756', '#72b7b2', '#b279a2', '#9d755d', '#bab0ac']
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

function colIdx(s: string): number {
  let c = 0
  for (const ch of s) c = c * 26 + (ch.charCodeAt(0) - 64)
  return c - 1
}

function slice(spec: ChartSpec, tables: TableRef[]): { cats: string[]; series: { name: string; vals: number[] }[] } | string {
  const m = /^(.+?)\s*!\s*([A-Za-z]+)(\d+)\s*:\s*([A-Za-z]+)(\d+)$/.exec(spec.data)
  if (!m) return '資料範圍格式：data: 表名!A1:C6'
  const t = findRef(tables, m[1])
  const rows = t?.grid.sheets[0]?.rows
  if (!t || !rows) return `找不到表「${m[1]}」`
  const [c1, c2] = [colIdx(m[2].toUpperCase()), colIdx(m[4].toUpperCase())].sort((a, b) => a - b)
  const [r1, r2] = [Number(m[3]) - 1, Number(m[5]) - 1].sort((a, b) => a - b)
  const get = (r: number, c: number): GridCell => rows[r]?.[c] ?? null
  const cats: string[] = []
  for (let r = r1 + 1; r <= r2; r++) cats.push(String(get(r, c1) ?? ''))
  const series = []
  for (let c = c1 + 1; c <= c2; c++) {
    const vals: number[] = []
    for (let r = r1 + 1; r <= r2; r++) {
      const v = get(r, c)
      vals.push(typeof v === 'number' ? v : Number(v) || 0)
    }
    series.push({ name: String(get(r1, c) ?? ''), vals })
  }
  if (!cats.length || !series.length) return '範圍內沒有資料（至少要有表頭列與一個數值欄）'
  return { cats, series }
}

const nice = (max: number): number => {
  if (max <= 0) return 1
  const p = Math.pow(10, Math.floor(Math.log10(max)))
  const f = max / p
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p
}
const num = (v: number) => (Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100))

export function buildChartSvg(spec: ChartSpec, tables: TableRef[]): { svg: string } | { error: string } {
  const d = slice(spec, tables)
  if (typeof d === 'string') return { error: d }
  const W = 640
  const H = 360
  const out: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="100%" font-family="inherit" font-size="12" role="img">`]
  if (spec.title) out.push(`<text x="${W / 2}" y="20" text-anchor="middle" font-size="14" font-weight="600" fill="currentColor">${esc(spec.title)}</text>`)
  const legend = (items: string[]) =>
    items.map((n, i) => `<rect x="${60 + i * 110}" y="${H - 16}" width="10" height="10" fill="${PALETTE[i % 8]}"/><text x="${75 + i * 110}" y="${H - 7}" fill="currentColor">${esc(n.slice(0, 10))}</text>`).join('')
  if (spec.type === 'pie') {
    const vals = d.series[0].vals.map((v) => Math.max(0, v))
    const total = vals.reduce((a, b) => a + b, 0) || 1
    const [cx, cy, r] = [W / 2 - 80, H / 2 + 6, 120]
    let a0 = -Math.PI / 2
    vals.forEach((v, i) => {
      const a1 = a0 + (v / total) * Math.PI * 2
      const [x0, y0, x1, y1] = [cx + r * Math.cos(a0), cy + r * Math.sin(a0), cx + r * Math.cos(a1), cy + r * Math.sin(a1)]
      out.push(v / total >= 0.9999 ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${PALETTE[i % 8]}"/>` : `<path d="M${cx},${cy} L${x0},${y0} A${r},${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1},${y1} Z" fill="${PALETTE[i % 8]}" stroke="#fff" stroke-width="1"/>`)
      a0 = a1
    })
    d.cats.forEach((c, i) => out.push(`<rect x="${W - 190}" y="${50 + i * 20}" width="10" height="10" fill="${PALETTE[i % 8]}"/><text x="${W - 174}" y="${59 + i * 20}" fill="currentColor">${esc(c.slice(0, 12))} ${((vals[i] / total) * 100).toFixed(1)}%</text>`))
    out.push('</svg>')
    return { svg: out.join('') }
  }
  const [L, R, T, B] = [52, 16, spec.title ? 34 : 14, 52]
  const pw = W - L - R
  const ph = H - T - B
  const max = nice(Math.max(...d.series.flatMap((s) => s.vals), 0))
  const y = (v: number) => T + ph - (v / max) * ph
  for (let i = 0; i <= 5; i++) {
    const v = (max / 5) * i
    out.push(`<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="currentColor" stroke-opacity=".15"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" fill="currentColor" fill-opacity=".7">${num(v)}</text>`)
  }
  const n = d.cats.length
  const step = pw / n
  d.cats.forEach((c, i) => out.push(`<text x="${L + step * (i + 0.5)}" y="${H - B + 16}" text-anchor="middle" fill="currentColor" fill-opacity=".8">${esc(c.slice(0, 8))}</text>`))
  if (spec.type === 'bar') {
    const k = d.series.length
    const bw = (step * 0.7) / k
    d.series.forEach((s, si) => s.vals.forEach((v, i) => out.push(`<rect x="${L + step * i + step * 0.15 + bw * si}" y="${y(Math.max(v, 0))}" width="${bw}" height="${Math.abs(y(v) - y(0))}" fill="${PALETTE[si % 8]}"/>`)))
  } else {
    d.series.forEach((s, si) => {
      const pts = s.vals.map((v, i) => `${L + step * (i + 0.5)},${y(v)}`).join(' ')
      out.push(`<polyline points="${pts}" fill="none" stroke="${PALETTE[si % 8]}" stroke-width="2"/>`)
      s.vals.forEach((v, i) => out.push(`<circle cx="${L + step * (i + 0.5)}" cy="${y(v)}" r="3" fill="${PALETTE[si % 8]}"/>`))
    })
  }
  if (d.series.length > 1 || d.series[0].name) out.push(legend(d.series.map((s) => s.name)))
  out.push('</svg>')
  return { svg: out.join('') }
}
