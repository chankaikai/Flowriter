// 書寫回放：每次文件穩定下來就記一筆「與上一版的差異」（只存改動的那一段），之後可以像影片一樣拖著看文件是怎麼寫出來的。
// 資料存在文件旁 .inkwell/replay.json（與備註同一套加密 sidecar）。純函式，不碰 DOM。

/** [時間(ms)、位置、刪掉幾個字、插入的文字] */
export type Frame = [number, number, number, string]

export interface ReplayData {
  v: 1
  /** 第一筆之前的完整文字（修剪舊紀錄時會把最舊的幾筆併進來） */
  base: string
  /** base 對應的時間 */
  t0: number
  frames: Frame[]
}

export const MAX_FRAMES = 20000
export const MAX_BYTES = 3_000_000

export const emptyData = (md: string, now = Date.now()): ReplayData => ({ v: 1, base: md, t0: now, frames: [] })

/** 兩段文字之間的單一改動（共同前綴＋共同後綴）。 */
export function diffText(a: string, b: string): { at: number; del: number; ins: string } | null {
  if (a === b) return null
  const max = Math.min(a.length, b.length)
  let p = 0
  while (p < max && a.charCodeAt(p) === b.charCodeAt(p)) p++
  // 不要把代理對（emoji、罕用字）從中間切開
  if (p > 0 && p < a.length && /[\uD800-\uDBFF]/.test(a[p - 1])) p--
  let s = 0
  while (s < max - p && a.charCodeAt(a.length - 1 - s) === b.charCodeAt(b.length - 1 - s)) s++
  if (s > 0 && /[\uDC00-\uDFFF]/.test(a[a.length - s])) s--
  return { at: p, del: a.length - p - s, ins: b.slice(p, b.length - s) }
}

export const applyFrame = (text: string, f: Frame): string => text.slice(0, f[1]) + f[3] + text.slice(f[1] + f[2])

/** 把最前面 k 筆都套上去得到的文字 */
export function textAt(d: ReplayData, k: number): string {
  let t = d.base
  const n = Math.min(Math.max(0, k), d.frames.length)
  for (let i = 0; i < n; i++) t = applyFrame(t, d.frames[i])
  return t
}

export const finalText = (d: ReplayData): string => textAt(d, d.frames.length)

/** 紀錄新的一版；內容沒變就不加。回傳是否有新增。 */
export function push(d: ReplayData, md: string, now = Date.now()): boolean {
  const cur = finalText(d)
  const df = diffText(cur, md)
  if (!df) return false
  d.frames.push([now, df.at, df.del, df.ins])
  return true
}

const sizeOf = (d: ReplayData): number => d.base.length + d.frames.reduce((s, f) => s + f[3].length + 24, 0)

/** 太大就把最舊的紀錄併進 base（丟掉最早的回放，但最新的狀態不變）。回傳併掉幾筆。 */
export function trim(d: ReplayData, maxFrames = MAX_FRAMES, maxBytes = MAX_BYTES): number {
  let n = 0
  while (d.frames.length > 1 && (d.frames.length > maxFrames || sizeOf(d) > maxBytes)) {
    const f = d.frames.shift()!
    d.base = applyFrame(d.base, f)
    d.t0 = f[0]
    n++
  }
  return n
}

export function parse(json: string): ReplayData | null {
  if (!json) return null
  try {
    const o = JSON.parse(json)
    if (o && o.v === 1 && typeof o.base === 'string' && Array.isArray(o.frames) && o.frames.every((f: unknown) => Array.isArray(f) && f.length === 4)) return o as ReplayData
  } catch {
    /* 壞檔當作沒有紀錄 */
  }
  return null
}

/** 回放時相鄰兩筆之間要等多久（ms）：實際間隔除以倍速，夾在 [12, 500]，長時間空白不會讓人乾等。 */
export function stepDelay(d: ReplayData, k: number, speed: number): number {
  const prev = k <= 1 ? d.t0 : d.frames[k - 2]?.[0] ?? d.t0
  const gap = (d.frames[k - 1]?.[0] ?? prev) - prev
  return Math.min(500, Math.max(12, gap / Math.max(1, speed)))
}

/** 某一筆之後，插入的字落在文字的 [起, 止)，給畫面標亮用 */
export function insertedRange(d: ReplayData, k: number): [number, number] | null {
  const f = d.frames[k - 1]
  return f && f[3].length ? [f[1], f[1] + f[3].length] : null
}

/** 錄影器：按文件路徑維護一份 ReplayData，負責讀、記、延遲寫回。 */
export interface ReplayIO {
  read(path: string): Promise<string>
  write(path: string, json: string): Promise<boolean>
}

export class Recorder {
  private data = new Map<string, ReplayData>()
  private loading = new Map<string, Promise<ReplayData | null>>()
  private dirty = new Set<string>()
  private timer = 0
  private io: ReplayIO
  private delay: number
  constructor(io: ReplayIO, delay = 15000) {
    this.io = io
    this.delay = delay
  }

  private async load(path: string, md: string): Promise<ReplayData> {
    const hit = this.data.get(path)
    if (hit) return hit
    let p = this.loading.get(path)
    if (!p) {
      p = this.io.read(path).then((j) => parse(j)).catch(() => null)
      this.loading.set(path, p)
    }
    const d = (await p) ?? emptyData(md)
    this.loading.delete(path)
    const again = this.data.get(path)
    if (again) return again
    this.data.set(path, d)
    return d
  }

  async record(path: string | null, md: string): Promise<void> {
    if (!path) return
    const d = await this.load(path, md)
    if (!push(d, md)) return
    trim(d)
    this.dirty.add(path)
    window.clearTimeout(this.timer)
    this.timer = window.setTimeout(() => void this.flush(), this.delay)
  }

  async flush(): Promise<void> {
    window.clearTimeout(this.timer)
    for (const path of [...this.dirty]) {
      const d = this.data.get(path)
      this.dirty.delete(path)
      if (d) await this.io.write(path, JSON.stringify(d)).catch(() => false)
    }
  }

  /** 看回放前先寫回，確保最新的一筆也在檔案裡 */
  async get(path: string, md: string): Promise<ReplayData> {
    const d = await this.load(path, md)
    if (push(d, md)) {
      trim(d)
      this.dirty.add(path)
    }
    await this.flush()
    return d
  }
}
