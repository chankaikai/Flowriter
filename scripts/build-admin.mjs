// 產生後台網頁：把核心庫、公開參數與命令清單內嵌到範本裡，輸出 tools/announce-admin.html。
// 用法：node scripts/build-admin.mjs（Node 22.13+，需要 module.stripTypeScriptTypes）
import { readFileSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const rd = (p) => readFileSync(join(root, p), 'utf8')

const erase = (src) => stripTypeScriptTypes(src, { mode: 'strip' }).replace(/^export\s+/gm, '')

export function catalog() {
  const out = []
  const re = /id:\s*'([^']+)',\s*title:\s*'([^']*)'(?:,\s*group:\s*'([^']*)')?/g
  let m
  const cmds = rd('src/renderer/src/lib/commands.ts')
  while ((m = re.exec(cmds))) out.push({ id: m[1], title: m[2], group: m[3] || '格式' })
  const guides = rd('src/renderer/src/lib/guides.ts')
  const gre = /\{\s*id:\s*'([^']+)',\s*title:\s*'([^']*)',\s*group:/g
  while ((m = gre.exec(guides))) out.push({ id: `guide.${m[1]}`, title: `指南：${m[2]}`, group: '指南' })
  return out
}

export function build() {
  const tpl = rd('tools/announce-admin.template.html')
  const core = erase(rd('src/renderer/src/lib/announce/core.ts'))
  const keys = erase(rd('src/renderer/src/lib/announce/keys.ts'))
  return tpl
    .replace('/*__CORE__*/', () => core)
    .replace('/*__KEYS__*/', () => keys)
    .replace('/*__CATALOG__*/[]', () => JSON.stringify(catalog()))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(join(root, 'tools/announce-admin.html'), build())
  console.log('tools/announce-admin.html 已更新')
}
