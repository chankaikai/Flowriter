// 線上歌單 → 本機音樂庫的比對：只用歌名（與歌手，有就加分）做寬鬆比對，沒有的曲目列出來讓人自己補檔。
export interface ImportedTrack { title: string; artist: string }
export interface LocalTrack { id: string; title: string; missing?: boolean }

/** 去掉括號註記、標點與空白，英文轉小寫，方便比對 */
export function norm(s: string): string {
  return s
    .replace(/[（(\[【][^）)\]】]*[）)\]】]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')
}

export interface MatchResult { matchedIds: string[]; missing: ImportedTrack[] }

export function matchPlaylist(imported: ImportedTrack[], local: LocalTrack[]): MatchResult {
  const pool = local.filter((t) => !t.missing).map((t) => ({ id: t.id, n: norm(t.title) }))
  const used = new Set<string>()
  const matchedIds: string[] = []
  const missing: ImportedTrack[] = []
  for (const it of imported) {
    const nt = norm(it.title)
    const na = norm(it.artist.split('/')[0] ?? '')
    let best: { id: string; score: number } | null = null
    if (nt.length >= 1) {
      for (const c of pool) {
        if (used.has(c.id) || !c.n.includes(nt)) continue
        // 歌名相同比「只是包含」更準；歌手也出現在檔名裡再加分
        const score = (c.n === nt ? 3 : 1) + (na && c.n.includes(na) ? 2 : 0)
        if (!best || score > best.score) best = { id: c.id, score }
      }
    }
    if (best) {
      used.add(best.id)
      matchedIds.push(best.id)
    } else missing.push(it)
  }
  return { matchedIds, missing }
}
