/**
 * LilyPond 簡易語法：給不想學反斜線和大括號的人。寫法像 abc，一行一個聲部，
 * 轉成標準 LilyPond 原始碼再交給排版引擎。原始碼只要含 `\` 或 `{` 就當成正式 LilyPond，原樣放行。
 *
 *   標題: 小星星          作曲: 傳統
 *   調: C   拍: 4/4   速度: 100   長度: 1/4
 *   右手: C C G G | A A G2 | F F E E | D D C2 |
 *   左手: C,2 E,2 | F,2 C,2 |
 *   詞: 一 閃 一 閃 亮 晶 晶
 */

export class EasyError extends Error {}

export const isFormalLily = (src: string): boolean => /[\\{]/.test(src)

const KEYS: Record<string, string> = {
  標題: 'title', 题目: 'title', title: 'title', t: 'title',
  作曲: 'composer', composer: 'composer', c: 'composer',
  調: 'key', 调: 'key', key: 'key', k: 'key',
  拍: 'time', 拍號: 'time', 拍号: 'time', time: 'time', m: 'time',
  速度: 'tempo', tempo: 'tempo', q: 'tempo',
  長度: 'len', 长度: 'len', 預設音長: 'len', len: 'len', l: 'len',
  右手: 'treble', 高音: 'treble', 譜: 'treble', 谱: 'treble', 旋律: 'treble', 主旋律: 'treble', rh: 'treble', melody: 'treble', treble: 'treble',
  左手: 'bass', 低音: 'bass', 伴奏: 'bass', lh: 'bass', bass: 'bass',
  詞: 'lyrics', 词: 'lyrics', 歌詞: 'lyrics', 歌词: 'lyrics', lyrics: 'lyrics', w: 'lyrics'
}

function keySig(k: string): string {
  const m = /^([A-Ga-g])([#b♯♭]?)\s*(m|min|minor|小調|小调|maj|major|大調|大调)?$/.exec(k.trim())
  if (!m) throw new EasyError(`看不懂調號「${k}」，例如 C、G、Bb、F#、Am、Em`)
  const acc = m[2] === '#' || m[2] === '♯' ? 'is' : m[2] ? 'es' : ''
  const minor = !!m[3] && /^(m|min|minor|小調|小调)$/.test(m[3])
  return `\\key ${m[1].toLowerCase()}${acc} ${minor ? '\\minor' : '\\major'}`
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)

function frac(s: string, what: string): [number, number] {
  const m = /^(\d+)\s*\/\s*(\d+)$/.exec(s.trim())
  if (!m || +m[1] === 0 || +m[2] === 0) throw new EasyError(`${what}要寫成分數，例如 1/4`)
  return [+m[1], +m[2]]
}

function durationOf(len: [number, number], mul: [number, number], tok: string): string {
  let n = len[0] * mul[0]
  let d = len[1] * mul[1]
  const g = gcd(n, d)
  n /= g
  d /= g
  const pow2 = (x: number) => x > 0 && (x & (x - 1)) === 0
  if (n === 1 && pow2(d)) return String(d)
  if (n === 2 && d === 1) return '\\breve'
  if (n === 4 && d === 1) return '\\longa'
  if (n === 3 && d >= 2 && pow2(d)) return `${d / 2}.`
  if (n === 7 && d >= 4 && pow2(d)) return `${d / 4}..`
  throw new EasyError(`「${tok}」的時值算不成音符（用 2、4、/2、3/2 這類倍數；預設音長可用「長度: 1/8」改）`)
}

function pitch(acc: string, letter: string, marks: string): string {
  const upper = letter === letter.toUpperCase()
  const base = letter.toLowerCase()
  let oct = upper ? 1 : 2
  for (const c of marks) oct += c === "'" ? 1 : -1
  let name = base
  for (const a of acc) name += a === '^' ? 'is' : a === '_' ? 'es' : ''
  return name + (oct >= 0 ? "'".repeat(oct) : ','.repeat(-oct))
}

const NOTE = /^([\^_=]*)([A-Ga-g])([',]*)$/
const TOKEN = /^(\()?(?:\[([^\]]+)\]|([\^_=]*[A-Ga-g][',]*|z|Z|x))(\d*(?:\/\d*)?)(-)?(\))*$/

function notes(line: string, len: [number, number], ln: number): string {
  const out: string[] = []
  const bars = line.replace(/\|\]/g, ' |] ').replace(/\|\|/g, ' || ').replace(/(^|[^\]|])\|(?![\]|])/g, '$1 | ')
  for (const tok of bars.split(/\s+/).filter(Boolean)) {
    if (tok === '|') continue
    if (tok === '||') { out.push('\\bar "||"'); continue }
    if (tok === '|]') { out.push('\\bar "|."'); continue }
    const m = TOKEN.exec(tok)
    if (!m) throw new EasyError(`第 ${ln} 行：看不懂「${tok}」（音名 C D E F G A B，小寫高八度，' 升八度，, 降八度，z 休止）`)
    const closing = (tok.match(/\)+$/)?.[0].length ?? 0)
    let mul: [number, number] = [1, 1]
    const ds = m[4] ?? ''
    if (ds) {
      const p = /^(\d*)(\/(\d*))?$/.exec(ds)!
      const a = p[1] ? +p[1] : 1
      const b = p[2] ? (p[3] ? +p[3] : 2) : 1
      mul = [a, b]
    }
    const dur = durationOf(len, mul, tok)
    let body: string
    if (m[2] !== undefined) {
      const ps = m[2].match(/[\^_=]*[A-Ga-g][',]*/g)
      if (!ps || ps.join('') !== m[2].replace(/\s+/g, '')) throw new EasyError(`第 ${ln} 行：和弦「${tok}」寫法不對，例如 [CEG]2`)
      body = '<' + ps.map((p) => { const mm = NOTE.exec(p)!; return pitch(mm[1], mm[2], mm[3]) }).join(' ') + '>' + dur
    } else if (/^[zZx]$/.test(m[3])) body = 'r' + dur
    else {
      const mm = NOTE.exec(m[3])!
      body = pitch(mm[1], mm[2], mm[3]) + dur
    }
    if (m[5]) body += '~'
    if (m[1]) body += '('
    body += ')'.repeat(closing)
    out.push(body)
  }
  return out.join(' ')
}

export function easyToLily(src: string): string {
  const h: Record<string, string> = {}
  const voices: { kind: 'treble' | 'bass'; text: string; ln: number }[] = []
  src.replace(/^﻿/, '').split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim()
    if (!line || line.startsWith('%') || line.startsWith('//')) return
    const m = /^([^:：\s]{1,8})\s*[:：]\s*(.*)$/.exec(line)
    const key = m ? KEYS[m[1].toLowerCase()] ?? KEYS[m[1]] : undefined
    if (!m || !key) throw new EasyError(`第 ${i + 1} 行：不認得「${line.slice(0, 12)}」。每行用「右手:」「左手:」「標題:」「調:」「拍:」「速度:」「詞:」開頭`)
    if (key === 'treble' || key === 'bass') voices.push({ kind: key, text: m[2], ln: i + 1 })
    else h[key] = m[2].trim()
  })
  if (!voices.length) throw new EasyError('至少要有一行音符，例如「右手: C D E F | G2 G2 |」')
  const len = h.len ? frac(h.len, '長度') : ([1, 4] as [number, number])
  const time = h.time ? frac(h.time, '拍號') : ([4, 4] as [number, number])
  const key = keySig(h.key ?? 'C')
  const tempo = h.tempo && /^\d+$/.test(h.tempo) ? `\\tempo 4 = ${h.tempo}` : ''
  const q = (s: string) => s.replace(/\\/g, '').replace(/"/g, "'")
  const staves = voices.map((v, i) => {
    const body = notes(v.text, len, v.ln)
    const inner = i === 0 && h.lyrics ? `\\new Voice = "mel" { ${body} \\bar "|." }` : `${body} \\bar "|."`
    return `    \\new Staff { \\clef ${v.kind} ${key} \\time ${time[0]}/${time[1]} ${i === 0 ? tempo : ''} ${inner} }`
  })
  const group = voices.length > 1 ? `  \\new PianoStaff <<\n${staves.join('\n')}\n  >>` : staves[0]
  const lyr = h.lyrics ? `\n  \\new Lyrics \\lyricsto "mel" { ${h.lyrics.replace(/\s+-\s+/g, ' -- ')} }` : ''
  const hd = [h.title ? `title = "${q(h.title)}"` : '', h.composer ? `composer = "${q(h.composer)}"` : '', 'tagline = ##f'].filter(Boolean).join(' ')
  return `\\version "2.24.0"\n\\header { ${hd} }\n\\score {\n<<\n${group}${lyr}\n>>\n  \\layout { }\n}\n`
}

/** 正式 LilyPond 原樣；簡易語法轉成 LilyPond */
export function toLilySource(src: string): string {
  const t = src.replace(/^﻿/, '')
  return isFormalLily(t) ? t : easyToLily(t)
}
