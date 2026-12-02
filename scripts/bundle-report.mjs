// 前端體積報告：列出最大的檔案，並找出每個大檔案是被哪個檔案引用的（用來判斷哪些是用不到的語言包／字型）。
// 用法：npm run build:web && node scripts/bundle-report.mjs
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const dir = 'out/renderer/assets'
const files = readdirSync(dir).map((f) => ({ f, size: statSync(join(dir, f)).size }))
const total = files.reduce((s, x) => s + x.size, 0)
console.log(`總計 ${files.length} 個檔案，${(total / 1048576).toFixed(2)} MB`)
const byExt = {}
for (const x of files) byExt[x.f.split('.').pop()] = (byExt[x.f.split('.').pop()] ?? 0) + x.size
console.log('依副檔名：', Object.entries(byExt).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${(v / 1048576).toFixed(2)}MB`).join('  '))

const texts = files.filter((x) => /\.(js|mjs|css)$/.test(x.f)).map((x) => ({ ...x, text: readFileSync(join(dir, x.f), 'utf8') }))
const refBy = (name) => texts.filter((t) => t.f !== name && t.text.includes(name)).map((t) => t.f)
console.log('\n最大的 30 個檔案（含引用它的檔案）：')
for (const x of files.sort((a, b) => b.size - a.size).slice(0, 30)) console.log(`${(x.size / 1024).toFixed(0).padStart(7)} kB  ${x.f}  <- ${refBy(x.f).join(', ') || '(入口)'}`)

// 雙重雜湊的檔名（xx-hash1-hash2.js）通常是函式庫自帶的語言／斷字模式包
const lang = files.filter((x) => /^[a-z]{2}(-[a-z0-9]+)?-[\w-]{8}-[\w-]{8}\.js$/.test(x.f))
console.log(`\n疑似語言／斷字包：${lang.length} 個，共 ${(lang.reduce((s, x) => s + x.size, 0) / 1048576).toFixed(2)} MB`)
const importers = new Map()
for (const x of lang) for (const r of refBy(x.f)) importers.set(r, (importers.get(r) ?? 0) + 1)
console.log('被這些檔案引用：', [...importers].map(([k, v]) => `${k}(${v})`).join(', '))
const sample = lang[0]
if (sample) {
  const imp = refBy(sample.f)[0]
  if (imp) {
    const t = texts.find((x) => x.f === imp).text
    const i = t.indexOf(sample.f)
    console.log(`\n引用處上下文（${imp}）：\n${t.slice(Math.max(0, i - 300), i + 200)}`)
  }
  console.log(`\n${sample.f} 開頭：\n${readFileSync(join(dir, sample.f), 'utf8').slice(0, 300)}`)
}
