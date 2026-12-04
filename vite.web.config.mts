// Tauri 用：把 renderer 當一般網頁建置／開發（不經 electron-vite）。
import { resolve } from 'path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { alphaTab } from '@coderline/alphatab-vite'

// 體積瘦身：WebView2 為新版 Chromium，只需 woff2；Univer 的 65 個多語斷字詞典（約 4MB）
// 對中英文排版無用，以空模組取代。
const slim = (): Plugin => ({
  name: 'flowriter-slim',
  enforce: 'pre',
  transform(code, id) {
    const f = id.split('?')[0].replace(/\\/g, '/')
    const m = /@univerjs\/engine-render\/lib\/es\/([a-z0-9-]+)-[\w-]{8}\.js$/.exec(f)
    if (m && /^(?:[a-z]{2,3}(?:-[a-z0-9]+)*)$/.test(m[1]) && m[1] !== 'index' && m[1] !== 'en-us' && /^const \w+=\["/.test(code.trimStart())) {
      return { code: 'export default []\n', map: null }
    }
    return null
  },
  generateBundle(_o, bundle) {
    for (const k of Object.keys(bundle)) if (/\.(ttf|woff)$/.test(k)) delete bundle[k]
  }
})

// LilyPond 的 wasm（15MB）與 runtime 資料（15.5MB）不打進安裝包：首次使用時從 jsDelivr 下載，
// 以 Cache Storage 永久快取，並用套件內固定的 SHA-256 驗證。
const LILY_VER = '0.2.0'
const lilyRemote = (): Plugin => ({
  name: 'flowriter-lilypond-remote',
  enforce: 'pre',
  transform(code, id) {
    const f = id.split('?')[0].replace(/\\/g, '/')
    if (!f.endsWith('/@sightread/lilypond-wasm/src/runtime.mjs')) return null
    const base = `https://cdn.jsdelivr.net/npm/@sightread/lilypond-wasm@${LILY_VER}/dist/`
    const rep = (from: string, to: string) => {
      if (!code.includes(from)) throw new Error('flowriter-lilypond-remote: 套件結構改變，找不到：' + from)
      code = code.replace(from, to)
    }
    for (const n of ['lilypond.wasm', 'runtime.data.bin'])
      rep(`new URL('../dist/${n}', import.meta.url)`, `new URL('${base}${n}')`)
    rep(
      'const response = await fetch(url)\n  if (!response.ok) throw new Error(`${name} download failed: ${response.status}`)',
      `let cache = null
  try { cache = await caches.open('flowriter-lilypond-${LILY_VER}') } catch {}
  let response = cache ? await cache.match(url.href) : undefined
  const fromCache = !!response
  if (!response) {
    try { response = await fetch(url) } catch (e) { throw new Error('LilyPond 引擎需要首次下載（約 30 MB），目前無法連線：' + (e && e.message || e)) }
    if (!response.ok) throw new Error('LilyPond 引擎下載失敗（' + name + '，HTTP ' + response.status + '）')
  }`
    )
    rep(
      '  return bytes\n}\n\n/** The compiled engine',
      `  const want = DIST_FILES[name][0]
  if (typeof want === 'string' && /^[0-9a-f]{64}$/.test(want)) {
    const got = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('')
    if (got !== want) {
      if (cache) try { await cache.delete(url.href) } catch {}
      throw new Error('LilyPond 引擎檔案驗證失敗（' + name + '），請重試')
    }
  }
  if (cache && !fromCache) try { await cache.put(url.href, new Response(bytes)) } catch {}
  return bytes
}

/** The compiled engine`
    )
    return { code, map: null }
  }
})

export default defineConfig({
  root: resolve('src/renderer'),
  plugins: [slim(), lilyRemote(), react(), alphaTab()],
  worker: { plugins: () => [lilyRemote()] }, // 編譯器在 Web Worker 裡，worker 另有自己的外掛清單
  resolve: { alias: { '@': resolve('src/renderer/src') } },
  server: { host: '127.0.0.1', port: 38417, strictPort: true },
  optimizeDeps: { exclude: ['@sightread/lilypond-wasm'] },
  build: {
    outDir: resolve('out/renderer'),
    emptyOutDir: true,
    chunkSizeWarningLimit: 4000,
    target: 'es2022', // WebView2 為新版 Chromium，不需降級轉譯
    sourcemap: false,
    reportCompressedSize: false,
    rollupOptions: {
      output: {
        // 大型函式庫獨立成塊：啟動時只載入用得到的部分，且利於快取
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined
          if (/mermaid|cytoscape|dagre|d3-|elkjs/.test(id)) return 'vendor-mermaid'
          if (/katex/.test(id)) return 'vendor-katex'
          if (/@codemirror|@lezer/.test(id)) return 'vendor-codemirror'
          if (/@milkdown|prosemirror|remark|rehype|unified|micromark|mdast|hast/.test(id)) return 'vendor-milkdown'
          return undefined
        }
      }
    }
  }
})
