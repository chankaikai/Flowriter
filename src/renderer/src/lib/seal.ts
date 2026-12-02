// 執行封存：把「文件內容＋每個代碼塊的程式碼與輸出」的 SHA-256 做成清單，再用本機金鑰（ECDSA P-256）簽名。
// 之後任何人拿到文件與封存檔，都能驗證：簽名沒被改過、文件沒被改過、代碼重跑結果還是一樣。
// 注意這是「防竄改與可重現」證明：公鑰跟著封存檔走，證明的是「這份清單是同一把金鑰簽的、內容沒動過」，
// 並不證明簽名者是誰（沒有第三方憑證）。

export interface SealBlock {
  lang: string
  n: number
  codeHash: string
  /** 可執行代碼塊的輸出雜湊；不可執行或沒跑就是 null */
  outHash: string | null
}

export interface Seal {
  v: 1
  at: number
  docHash: string
  blocks: SealBlock[]
  pub: JsonWebKey
  sig: string
}

export interface BlockInput {
  lang: string
  code: string
  out: string | null
}

const enc = new TextEncoder()
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')
const b64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)))
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

export async function sha256(text: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(text)))
}

export async function summarize(md: string, blocks: BlockInput[]): Promise<{ docHash: string; blocks: SealBlock[] }> {
  const ord: Record<string, number> = {}
  const out: SealBlock[] = []
  for (const b of blocks) {
    const lang = b.lang.toLowerCase()
    const n = (ord[lang] = (ord[lang] ?? -1) + 1)
    out.push({ lang, n, codeHash: await sha256(b.code), outHash: b.out === null ? null : await sha256(b.out) })
  }
  return { docHash: await sha256(md), blocks: out }
}

const payload = (s: Pick<Seal, 'v' | 'at' | 'docHash' | 'blocks'>) => JSON.stringify({ v: s.v, at: s.at, docHash: s.docHash, blocks: s.blocks })
const ALG = { name: 'ECDSA', namedCurve: 'P-256' } as const
const SIG = { name: 'ECDSA', hash: 'SHA-256' } as const
const KEY = 'flowriter.sealKey'

async function localKey(): Promise<{ priv: CryptoKey; pub: JsonWebKey }> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (saved?.priv && saved?.pub) return { priv: await crypto.subtle.importKey('jwk', saved.priv, ALG, true, ['sign']), pub: saved.pub }
  } catch {
    /* 重新產生 */
  }
  const kp = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify'])
  const priv = await crypto.subtle.exportKey('jwk', kp.privateKey)
  const pub = await crypto.subtle.exportKey('jwk', kp.publicKey)
  try {
    localStorage.setItem(KEY, JSON.stringify({ priv, pub }))
  } catch {
    /* 存不下就是這次一次性金鑰 */
  }
  return { priv: kp.privateKey, pub }
}

export async function makeSeal(md: string, blocks: BlockInput[], now = Date.now()): Promise<Seal> {
  const s = await summarize(md, blocks)
  const { priv, pub } = await localKey()
  const base = { v: 1 as const, at: now, docHash: s.docHash, blocks: s.blocks }
  const sig = b64(await crypto.subtle.sign(SIG, priv, enc.encode(payload(base))))
  return { ...base, pub, sig }
}

export type BlockStatus = 'same' | 'code-changed' | 'output-changed' | 'missing' | 'new'

export interface VerifyResult {
  sigOk: boolean
  docSame: boolean
  blocks: { lang: string; n: number; status: BlockStatus }[]
  ok: boolean
}

/** 驗證：簽名、文件整體雜湊、逐塊比對（out 為 null 的塊只比代碼，不比輸出）。 */
export async function verifySeal(seal: Seal, md: string, blocks: BlockInput[]): Promise<VerifyResult> {
  let sigOk = false
  try {
    const key = await crypto.subtle.importKey('jwk', seal.pub, ALG, false, ['verify'])
    sigOk = await crypto.subtle.verify(SIG, key, unb64(seal.sig), enc.encode(payload(seal)))
  } catch {
    sigOk = false
  }
  const cur = await summarize(md, blocks)
  const idx = new Map(cur.blocks.map((b) => [`${b.lang}#${b.n}`, b]))
  const res: VerifyResult['blocks'] = []
  for (const b of seal.blocks) {
    const c = idx.get(`${b.lang}#${b.n}`)
    idx.delete(`${b.lang}#${b.n}`)
    let status: BlockStatus
    if (!c) status = 'missing'
    else if (c.codeHash !== b.codeHash) status = 'code-changed'
    else if (b.outHash !== null && c.outHash !== null && c.outHash !== b.outHash) status = 'output-changed'
    else status = 'same'
    res.push({ lang: b.lang, n: b.n, status })
  }
  for (const [, c] of idx) res.push({ lang: c.lang, n: c.n, status: 'new' })
  const docSame = cur.docHash === seal.docHash
  return { sigOk, docSame, blocks: res, ok: sigOk && docSame && res.every((r) => r.status === 'same') }
}

export function parseSeal(json: string): Seal | null {
  try {
    const o = JSON.parse(json)
    if (o && o.v === 1 && typeof o.docHash === 'string' && Array.isArray(o.blocks) && o.pub && typeof o.sig === 'string') return o as Seal
  } catch {
    /* 壞檔 */
  }
  return null
}
