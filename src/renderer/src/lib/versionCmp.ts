/** 版本比較（與 Rust core::update 一致）：數字逐段比，缺的段當 0；同版本時正式版大於預覽版。 */
const parts = (v: string): [number[], boolean] => {
  const s = v.trim().replace(/^[vV]/, '')
  const i = s.indexOf('-')
  const core = i < 0 ? s : s.slice(0, i)
  return [core.split('.').map((p) => parseInt(p, 10) || 0), i >= 0]
}
export function compareVersions(a: string, b: string): number {
  const [pa, prea] = parts(a)
  const [pb, preb] = parts(b)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d < 0 ? -1 : 1
  }
  return prea === preb ? 0 : prea ? -1 : 1
}
export const isNewerVersion = (current: string, candidate: string): boolean => compareVersions(candidate, current) > 0

const KEY = 'fw.updDismissed'
export const dismissedUpdate = (): string => {
  try { return localStorage.getItem(KEY) ?? '' } catch { return '' }
}
export const dismissUpdate = (v: string): void => {
  try { localStorage.setItem(KEY, v) } catch { /* ignore */ }
}
