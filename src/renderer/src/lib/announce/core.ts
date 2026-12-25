// 公告與功能開關的核心：不依賴任何模組（可被軟體、後台網頁、倉庫 Action 共用）。
// 檔案格式：{ v, iv, ct, sig }。ct 是 AES-GCM 加密後的 JSON，sig 是對 iv+ct 的 ECDSA P-256 簽名。
// 先驗簽、再解密：簽名不對的內容一律丟棄，所以沒有私鑰的人無法偽造公告或遠端關閉功能。

export const LEVELS = ['red', 'orange', 'blue', 'green'] as const
export type Level = (typeof LEVELS)[number]
export const LEVEL_RANK: Record<Level, number> = { red: 0, orange: 1, blue: 2, green: 3 }
export const LANGS = ['zh-TW', 'zh-CN', 'en', 'ja', 'ko', 'de', 'fr', 'es', 'it', 'pt', 'ru', 'ar', 'hi'] as const

export interface Notice {
  id: string
  level: Level
  popup: boolean
  ts: number
  expires?: number
  minVer?: string
  maxVer?: string
  os?: string[]
  /** 只對這個百分比（1–99）的裝置生效；省略＝全部 */
  rollout?: number
  title: Record<string, string>
  body: Record<string, string>
  link?: { url: string; label?: Record<string, string> }
}
export interface FeatureSwitch {
  id: string
  label: string
  off: boolean
  reason?: string
  /** 命令 id，支援結尾 * 萬用字元；關閉後從選單、功能區、命令面板和快捷鍵一起消失 */
  cmds: string[]
  /** 灰度：關閉只對這個百分比（1–99）的裝置生效；省略＝全部。例如 90＝90% 的用戶看不到這個功能 */
  rollout?: number
}
/** 主題市場裡的一個主題：整包（含樣式與橫幅）隨簽名檔下發，不需要任何伺服器 */
export interface ThemePalette {
  dark: boolean
  bg: string
  side: string
  elev: string
  fg: string
  accent: string
  alt: string
}
export interface ThemeEntry {
  id: string
  name: string
  author: string
  desc: Record<string, string>
  /** 上架時間（毫秒） */
  ts: number
  /** 主題 CSS（已經是本程式的選擇器；安裝時還會再過一次匯入過濾） */
  css: string
  /** 預覽橫幅：data:image/png|jpeg|webp;base64,… */
  banner?: string
  /** 調色盤；有的話安裝時一併套用成「自訂主題」 */
  palette?: ThemePalette
  /** 作者精選（好評）；stars 是作者標的星等 0–5 */
  featured?: boolean
  stars?: number
}
export const THEME_LIMITS = { css: 30_000, banner: 60_000, count: 40 }

export interface Payload {
  v: 1
  /** 單調遞增（用發布時的 Unix 秒），防止有人拿舊檔案回滾 */
  seq: number
  issued: number
  notices: Notice[]
  features: FeatureSwitch[]
  themes?: ThemeEntry[]
}
export interface Envelope {
  v: 1
  iv: string
  ct: string
  sig: string
}

/* ------------------------------ base64 ------------------------------ */
export function b64e(buf: ArrayBuffer | Uint8Array): string {
  const u = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let s = ''
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000))
  return btoa(s)
}
export function b64d(s: string): Uint8Array {
  const bin = atob(s)
  const u = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i)
  return u
}
const te = new TextEncoder()
const td = new TextDecoder()
const subtle = (): SubtleCrypto => globalThis.crypto.subtle
const cat = (a: Uint8Array, b: Uint8Array): Uint8Array => {
  const o = new Uint8Array(a.length + b.length)
  o.set(a, 0)
  o.set(b, a.length)
  return o
}
const ECDSA = { name: 'ECDSA', hash: 'SHA-256' }

async function aesKey(appKeyB64: string, usage: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
  return subtle().importKey('raw', b64d(appKeyB64) as BufferSource, 'AES-GCM', false, [usage])
}

/* ------------------------------ 校驗 ------------------------------ */
const str = (x: unknown, max: number): string => (typeof x === 'string' ? x.slice(0, max) : '')
function textMap(x: unknown, max: number): Record<string, string> {
  const out: Record<string, string> = {}
  if (x && typeof x === 'object') for (const [k, v] of Object.entries(x as Record<string, unknown>)) if (typeof v === 'string' && v.trim()) out[k.slice(0, 12)] = v.slice(0, max)
  return out
}
/** 1–99 才算灰度；100 或不合法都等於「全部」，不記。 */
const pct = (x: unknown): number | undefined => (typeof x === 'number' && x >= 1 && x < 100 ? Math.floor(x) : undefined)
const num = (x: unknown): number | undefined => (typeof x === 'number' && Number.isFinite(x) ? x : undefined)

const HEX = /^#[0-9a-f]{6}$/i
const BANNER = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/
function themeEntry(r: Record<string, unknown>): ThemeEntry | null {
  const id = str(r?.id, 64)
  const name = str(r?.name, 40).trim()
  const css = str(r?.css, THEME_LIMITS.css)
  const pal = r?.palette as Record<string, unknown> | undefined
  const palette = pal && ['bg', 'side', 'elev', 'fg', 'accent', 'alt'].every((k) => typeof pal[k] === 'string' && HEX.test(pal[k] as string)) ? ({ dark: pal.dark === true, bg: pal.bg, side: pal.side, elev: pal.elev, fg: pal.fg, accent: pal.accent, alt: pal.alt } as ThemePalette) : undefined
  if (!id || !name || (!css.trim() && !palette)) return null
  const banner = typeof r.banner === 'string' && r.banner.length <= THEME_LIMITS.banner && BANNER.test(r.banner) ? r.banner : undefined
  const stars = typeof r.stars === 'number' && r.stars >= 0 && r.stars <= 5 ? Math.round(r.stars * 10) / 10 : undefined
  return { id, name, author: str(r.author, 40) || '—', desc: textMap(r.desc, 300), ts: num(r.ts) ?? 0, css, ...(banner ? { banner } : {}), ...(palette ? { palette } : {}), ...(r.featured === true ? { featured: true } : {}), ...(stars ? { stars } : {}) }
}

/** 把未知輸入整理成安全的 Payload；欄位不合法就丟掉，整體不合法就丟出錯誤。 */
export function normalizePayload(x: unknown): Payload {
  const o = x as Record<string, unknown>
  if (!o || typeof o !== 'object' || o.v !== 1) throw new Error('格式版本不符')
  const notices: Notice[] = []
  for (const r of Array.isArray(o.notices) ? (o.notices as Record<string, unknown>[]) : []) {
    const id = str(r?.id, 64)
    const level = LEVELS.includes(r?.level as Level) ? (r.level as Level) : null
    const title = textMap(r?.title, 200)
    if (!id || !level || !Object.keys(title).length) continue
    const link = r.link as { url?: unknown; label?: unknown } | undefined
    const url = typeof link?.url === 'string' && /^https:\/\//i.test(link.url) ? link.url.slice(0, 500) : ''
    notices.push({
      id,
      level,
      popup: r.popup === true,
      ts: num(r.ts) ?? 0,
      ...(num(r.expires) ? { expires: num(r.expires) } : {}),
      ...(str(r.minVer, 20) ? { minVer: str(r.minVer, 20) } : {}),
      ...(str(r.maxVer, 20) ? { maxVer: str(r.maxVer, 20) } : {}),
      ...(pct(r.rollout) ? { rollout: pct(r.rollout) } : {}),
      ...(Array.isArray(r.os) && r.os.length ? { os: (r.os as unknown[]).map((s) => str(s, 12)).filter(Boolean) } : {}),
      title,
      body: textMap(r.body, 4000),
      ...(url ? { link: { url, label: textMap(link?.label, 60) } } : {})
    })
  }
  const features: FeatureSwitch[] = []
  for (const r of Array.isArray(o.features) ? (o.features as Record<string, unknown>[]) : []) {
    const id = str(r?.id, 64)
    if (!id) continue
    const cmds = (Array.isArray(r.cmds) ? (r.cmds as unknown[]) : []).map((s) => str(s, 80)).filter(Boolean)
    features.push({ id, label: str(r.label, 80) || id, off: r.off === true, ...(pct(r.rollout) ? { rollout: pct(r.rollout) } : {}), ...(str(r.reason, 300) ? { reason: str(r.reason, 300) } : {}), cmds })
  }
  const themes: ThemeEntry[] = []
  for (const r of Array.isArray(o.themes) ? (o.themes as Record<string, unknown>[]) : []) {
    const t = themeEntry(r)
    if (t && !themes.some((x) => x.id === t.id) && themes.length < THEME_LIMITS.count) themes.push(t)
  }
  return { v: 1, seq: num(o.seq) ?? 0, issued: num(o.issued) ?? 0, notices, features, ...(themes.length ? { themes } : {}) }
}

/* ------------------------------ 封裝 / 開封 ------------------------------ */
export async function seal(payload: Payload, appKeyB64: string, privateJwk: JsonWebKey): Promise<Envelope> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, await aesKey(appKeyB64, 'encrypt'), te.encode(JSON.stringify(payload)) as BufferSource))
  const key = await subtle().importKey('jwk', privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const sig = new Uint8Array(await subtle().sign(ECDSA, key, cat(iv, ct) as BufferSource))
  return { v: 1, iv: b64e(iv), ct: b64e(ct), sig: b64e(sig) }
}

export async function open(env: unknown, appKeyB64: string, publicJwk: JsonWebKey): Promise<Payload> {
  const e = env as Envelope
  if (!e || e.v !== 1 || typeof e.iv !== 'string' || typeof e.ct !== 'string' || typeof e.sig !== 'string') throw new Error('信封格式不對')
  const iv = b64d(e.iv)
  const ct = b64d(e.ct)
  const pub = await subtle().importKey('jwk', publicJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
  const ok = await subtle().verify(ECDSA, pub, b64d(e.sig) as BufferSource, cat(iv, ct) as BufferSource)
  if (!ok) throw new Error('簽名驗證失敗')
  const plain = await subtle().decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, await aesKey(appKeyB64, 'decrypt'), ct as BufferSource)
  return normalizePayload(JSON.parse(td.decode(plain)))
}

/* ------------------------------ 篩選與排序 ------------------------------ */
export function cmpVer(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0)
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d) return d < 0 ? -1 : 1
  }
  return 0
}
export interface Ctx {
  now: number
  version: string
  os: string
  /** 這台裝置的固定隨機編號，用來決定落在灰度的哪一邊 */
  did?: string
}
/** FNV-1a：同一台裝置、同一個項目永遠得到同一個 0–99 的桶，調大比例時只會多納入裝置，不會有人忽進忽出。 */
export function bucket(did: string, id: string): number {
  let h = 0x811c9dc5
  for (const ch of `${did}|${id}`) {
    h ^= ch.codePointAt(0) as number
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h % 100
}
export const inRollout = (did: string | undefined, id: string, pct?: number): boolean => !pct || !did || bucket(did, id) < pct
export function noticeActive(n: Notice, c: Ctx): boolean {
  if (n.expires && n.expires < c.now) return false
  if (n.ts && n.ts > c.now + 5 * 60_000) return false
  if (n.minVer && c.version && cmpVer(c.version, n.minVer) < 0) return false
  if (n.maxVer && c.version && cmpVer(c.version, n.maxVer) > 0) return false
  if (n.os && n.os.length && !n.os.includes(c.os)) return false
  if (!inRollout(c.did, n.id, n.rollout)) return false
  return true
}
/** 紅 > 橙 > 藍 > 綠；同級新的在前。 */
export function activeNotices(p: Payload | null, c: Ctx): Notice[] {
  if (!p) return []
  return p.notices.filter((n) => noticeActive(n, c)).sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level] || b.ts - a.ts)
}
/** 依介面語言挑文字：完全相同 → 同語系 → 英文 → 繁中 → 任一種。 */
export function pickText(m: Record<string, string> | undefined, lang: string): string {
  if (!m) return ''
  if (m[lang]) return m[lang]
  const base = lang.split('-')[0]
  const hit = Object.keys(m).find((k) => k.split('-')[0] === base)
  return (hit && m[hit]) || m.en || m['zh-TW'] || Object.values(m)[0] || ''
}

/* ------------------------------ 功能開關 ------------------------------ */
export function globMatch(pattern: string, id: string): boolean {
  return pattern.endsWith('*') ? id.startsWith(pattern.slice(0, -1)) : pattern === id
}
export function offSwitches(p: Payload | null, did?: string): FeatureSwitch[] {
  return p ? p.features.filter((f) => f.off && inRollout(did, f.id, f.rollout)) : []
}
export function cmdOff(p: Payload | null, id: string, did?: string): FeatureSwitch | null {
  for (const f of offSwitches(p, did)) if (f.cmds.some((g) => globMatch(g, id))) return f
  return null
}

/* ------------------------------ 後台保險箱 ------------------------------ */
export interface Vault {
  s: string
  iv: string
  it: number
  ct: string
}
async function vaultKey(account: string, pass: string, pin: string, salt: Uint8Array, iter: number): Promise<CryptoKey> {
  const base = await subtle().importKey('raw', te.encode([account.trim().toLowerCase(), pass, pin].join('\u0000')) as BufferSource, 'PBKDF2', false, ['deriveKey'])
  return subtle().deriveKey({ name: 'PBKDF2', salt: salt as BufferSource, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}
/** 帳號、密碼、驗證口令三項缺一不可；任何一項不對都只會得到「解不開」，不會透露是哪一項錯。 */
export async function vaultSeal(data: unknown, account: string, pass: string, pin: string, iter = 310_000): Promise<Vault> {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16))
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12))
  const key = await vaultKey(account, pass, pin, salt, iter)
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, te.encode(JSON.stringify(data)) as BufferSource))
  return { s: b64e(salt), iv: b64e(iv), it: iter, ct: b64e(ct) }
}
export async function vaultOpen<T>(v: Vault, account: string, pass: string, pin: string): Promise<T> {
  const key = await vaultKey(account, pass, pin, b64d(v.s), v.it)
  const plain = await subtle().decrypt({ name: 'AES-GCM', iv: b64d(v.iv) as BufferSource }, key, b64d(v.ct) as BufferSource)
  return JSON.parse(td.decode(plain)) as T
}
