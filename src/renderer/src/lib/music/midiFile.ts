/** 把音符事件寫成標準 MIDI 檔（Format 0，單軌，鋼琴音色）。純函式，不碰 DOM。 */
import type { NoteEv } from './player'

const PPQ = 480
/** 固定速度 120 BPM（每四分音符 0.5 秒），所以 1 秒 = 960 tick；事件的時間已經是秒，速度怎麼設都不影響播放結果 */
const TICKS_PER_SEC = PPQ * 2

function vlq(n: number): number[] {
  let v = Math.max(0, Math.round(n))
  const out = [v & 0x7f]
  while ((v >>= 7) > 0) out.unshift((v & 0x7f) | 0x80)
  return out
}

const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
const u16 = (n: number) => [(n >>> 8) & 255, n & 255]
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0))

export function eventsToMidi(events: NoteEv[]): Uint8Array {
  type Raw = { tick: number; order: number; bytes: number[] }
  const raw: Raw[] = []
  for (const e of events) {
    if (!Number.isFinite(e.t) || !Number.isFinite(e.d) || !Number.isFinite(e.midi)) continue
    const note = Math.min(127, Math.max(0, Math.round(e.midi)))
    const on = Math.max(0, Math.round(e.t * TICKS_PER_SEC))
    const off = on + Math.max(1, Math.round(e.d * TICKS_PER_SEC))
    raw.push({ tick: on, order: 1, bytes: [0x90, note, 90] })
    raw.push({ tick: off, order: 0, bytes: [0x80, note, 0] }) // 同一刻先收尾再起音，連續同音才不會被吃掉
  }
  raw.sort((a, b) => a.tick - b.tick || a.order - b.order)
  const body: number[] = [0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20, 0x00, 0xc0, 0x00] // 速度 500000µs、鋼琴
  let last = 0
  for (const r of raw) {
    body.push(...vlq(r.tick - last), ...r.bytes)
    last = r.tick
  }
  body.push(0x00, 0xff, 0x2f, 0x00)
  return Uint8Array.from([...ascii('MThd'), ...u32(6), ...u16(0), ...u16(1), ...u16(PPQ), ...ascii('MTrk'), ...u32(body.length), ...body])
}
