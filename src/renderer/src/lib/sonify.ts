// ```sonify 代碼塊：把表格裡一欄（或一列）數字變成旋律——數字越大音越高，可播放，也能複製成 abc 譜。
//   data:  銷售!B2:B13        （表名同 {{…}} 綁定；範圍內所有數字依列優先排成一串）
//   scale: pentatonic | major | minor | blues | chromatic   （預設 pentatonic，聽起來最不會走音）
//   range: C4-C6               （最低與最高音，預設 C4-C6）
//   key:   C                   （主音，預設 C）
//   tempo: 120                 （每分鐘幾拍，每個數字一拍）
//   title: 標題
import { findRef, type TableRef } from './bindings'
import type { NoteEv } from './music/player'

export type ScaleName = 'pentatonic' | 'major' | 'minor' | 'blues' | 'chromatic'

export interface SonifySpec {
  data: string
  scale: ScaleName
  low: number
  high: number
  key: number
  tempo: number
  title: string
}

const SCALES: Record<ScaleName, number[]> = {
  pentatonic: [0, 2, 4, 7, 9],
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  blues: [0, 3, 5, 6, 7, 10],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
}
const PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }

/** "C4"、"F#3"、"Bb5" → MIDI 編號；C4 = 60 */
export function noteToMidi(s: string): number | null {
  const m = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(s.trim())
  if (!m) return null
  return (Number(m[3]) + 1) * 12 + PC[m[1].toUpperCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0)
}

export function parseSonifySpec(code: string): SonifySpec {
  const kv: Record<string, string> = {}
  for (const line of code.split(/\r?\n/)) {
    const m = /^\s*(\w+)\s*[:：]\s*(.+?)\s*$/.exec(line)
    if (m) kv[m[1].toLowerCase()] = m[2]
  }
  const sc = (kv.scale ?? 'pentatonic').toLowerCase()
  const rg = /^([A-Ga-g][#b]?-?\d)\s*[-~–到]\s*([A-Ga-g][#b]?-?\d)$/.exec(kv.range ?? 'C4-C6')
  let low = rg ? noteToMidi(rg[1]) : 60
  let high = rg ? noteToMidi(rg[2]) : 84
  if (low === null || high === null) [low, high] = [60, 84]
  if (low > high) [low, high] = [high, low]
  const kp = /^([A-Ga-g])([#b]?)$/.exec(kv.key ?? 'C')
  const key = kp ? (PC[kp[1].toUpperCase()] + (kp[2] === '#' ? 1 : kp[2] === 'b' ? -1 : 0) + 12) % 12 : 0
  const tempo = Math.min(300, Math.max(30, Number(kv.tempo) || 120))
  return { data: kv.data ?? '', scale: (sc in SCALES ? sc : 'pentatonic') as ScaleName, low, high, key, tempo, title: kv.title ?? '' }
}

function colIdx(s: string): number {
  let c = 0
  for (const ch of s.toUpperCase()) c = c * 26 + (ch.charCodeAt(0) - 64)
  return c - 1
}

/** 取出範圍內的數字（非數字的格子變成 null，播放時是休止） */
export function sliceValues(spec: SonifySpec, tables: TableRef[]): (number | null)[] | string {
  const m = /^(.+?)\s*!\s*([A-Za-z]+)(\d+)\s*(?::\s*([A-Za-z]+)(\d+))?$/.exec(spec.data)
  if (!m) return '資料範圍格式：data: 表名!B2:B13'
  const t = findRef(tables, m[1])
  const rows = t?.grid.sheets[0]?.rows
  if (!t || !rows) return `找不到表「${m[1]}」`
  const c1 = colIdx(m[2])
  const r1 = Number(m[3]) - 1
  const c2 = m[4] ? colIdx(m[4]) : c1
  const r2 = m[5] ? Number(m[5]) - 1 : r1
  const out: (number | null)[] = []
  for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++)
    for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) {
      const v = rows[r]?.[c]
      const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v.replace(/,/g, '')) : NaN
      out.push(Number.isFinite(n) ? n : null)
    }
  if (!out.some((v) => v !== null)) return '範圍內沒有數字'
  if (out.length > 512) return '最多 512 個數字（範圍太大）'
  return out
}

/** 區間內屬於該音階的所有 MIDI 音，由低到高 */
export function scaleNotes(spec: SonifySpec): number[] {
  const pcs = new Set(SCALES[spec.scale].map((x) => (x + spec.key) % 12))
  const out: number[] = []
  for (let n = spec.low; n <= spec.high; n++) if (pcs.has(n % 12)) out.push(n)
  return out.length ? out : [spec.low]
}

/** 數值 → MIDI：最小值對最低音，最大值對最高音；null 是休止 */
export function mapToMidi(values: (number | null)[], spec: SonifySpec): (number | null)[] {
  const nums = values.filter((v): v is number => v !== null)
  const lo = Math.min(...nums)
  const hi = Math.max(...nums)
  const pool = scaleNotes(spec)
  return values.map((v) => {
    if (v === null) return null
    const f = hi === lo ? 0.5 : (v - lo) / (hi - lo)
    return pool[Math.round(f * (pool.length - 1))]
  })
}

export function toEvents(midis: (number | null)[], tempo: number): NoteEv[] {
  const beat = 60 / tempo
  const ev: NoteEv[] = []
  midis.forEach((m, i) => {
    if (m !== null) ev.push({ t: i * beat, d: beat * 0.92, midi: m })
  })
  return ev
}

const NAMES = ['C', '^C', 'D', '^D', 'E', 'F', '^F', 'G', '^G', 'A', '^A', 'B']
export function midiToAbc(m: number): string {
  const name = NAMES[m % 12]
  const oct = Math.floor(m / 12) - 1 // C4 = 4
  const acc = name.startsWith('^') ? '^' : ''
  const letter = name.replace('^', '')
  if (oct >= 5) return acc + letter.toLowerCase() + "'".repeat(oct - 5)
  if (oct === 4) return acc + letter
  return acc + letter + ','.repeat(4 - oct)
}

export function toAbc(midis: (number | null)[], spec: SonifySpec): string {
  const body: string[] = []
  midis.forEach((m, i) => {
    body.push(m === null ? 'z' : midiToAbc(m))
    if ((i + 1) % 4 === 0 && i + 1 < midis.length) body.push('|')
  })
  return `X:1\nT:${spec.title || '數據旋律'}\nM:4/4\nL:1/4\nQ:1/4=${Math.round(spec.tempo)}\nK:C\n${body.join(' ')} |]\n`
}

export interface SonifyResult {
  values: (number | null)[]
  midis: (number | null)[]
  events: NoteEv[]
  abc: string
}

export function buildSonify(code: string, tables: TableRef[]): SonifyResult | { error: string } {
  const spec = parseSonifySpec(code)
  const values = sliceValues(spec, tables)
  if (typeof values === 'string') return { error: values }
  const midis = mapToMidi(values, spec)
  return { values, midis, events: toEvents(midis, spec.tempo), abc: toAbc(midis, spec) }
}
