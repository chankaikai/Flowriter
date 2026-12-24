// 倉庫 Action 用：把明文草稿 .github/.cache/src.json 簽名並加密成 .github/.cache/fw-n.dat。
// 私鑰來自環境變數 ANNOUNCE_SIGN_KEY（GitHub Secret，私鑰 JWK 的 JSON 字串）。
// 用法：node --experimental-strip-types scripts/announce-build.ts
import { readFileSync, writeFileSync } from 'node:fs'
import { webcrypto } from 'node:crypto'
import { normalizePayload, seal } from '../src/renderer/src/lib/announce/core.ts'
import { APP_KEY_B64, DEFAULT_PATH } from '../src/renderer/src/lib/announce/keys.ts'

if (!globalThis.crypto?.subtle) (globalThis as { crypto: unknown }).crypto = webcrypto
const key = process.env.ANNOUNCE_SIGN_KEY
if (!key) throw new Error('缺少 ANNOUNCE_SIGN_KEY（到倉庫 Settings → Secrets 新增）')
const src = JSON.parse(readFileSync('.github/.cache/src.json', 'utf8'))
const payload = normalizePayload({ v: 1, ...src })
payload.seq = Math.floor(Date.now() / 1000)
payload.issued = Date.now()
const env = await seal(payload, APP_KEY_B64, JSON.parse(key))
writeFileSync(DEFAULT_PATH, JSON.stringify(env))
console.log(`已產生 ${DEFAULT_PATH}：${payload.notices.length} 則公告、${payload.features.length} 個功能開關`)
