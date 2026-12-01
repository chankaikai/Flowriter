// Tauri 用：把 renderer 當一般網頁建置／開發（不經 electron-vite）。
import { resolve } from 'path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { alphaTab } from '@coderline/alphatab-vite'

export default defineConfig({
  root: resolve('src/renderer'),
  plugins: [react(), alphaTab()],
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
