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

export default defineConfig({
  root: resolve('src/renderer'),
  plugins: [slim(), react(), alphaTab()],
  resolve: { alias: { '@': resolve('src/renderer/src') } },
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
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
