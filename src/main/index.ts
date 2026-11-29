import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, net, protocol, shell, nativeImage } from 'electron'
import { balanceKind } from '../shared/aiHosts'
import { zipStore } from '../shared/zip'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { existsSync, mkdirSync, readFileSync, promises as fs } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { release, tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { setupInbox } from './inbox'
import { setupUpdater } from './updater'
import { setupAmbient } from './ambient'
import { setupMusicLib } from './musicLib'
import { setupGitSync } from './gitSync'
import { setupLinkGraph } from './linkGraphMain'
import { isHttpUrl, normalizeHost, parseHeaders, pickUrl, type ImageHostCfg } from '../shared/imageHost'

const data2buf = (d: ArrayBuffer): Uint8Array => new Uint8Array(d)
import { setupDataTools } from './dataTools'
import { readSidecar, writeSidecar } from './sidecar'
import { runNative, stopNative } from './nativeRun'
import type { DirEntry, FileListItem, MaterialSupport, SearchHit } from '../shared/types'

// 改名 Inkwell → Flowiter：沿用舊的使用者資料夾，設定、歷史版本、加密抽屜才不會「不見」
app.setName('Flowiter')
{
  const legacy = ['inkwell', 'Inkwell'].map((n) => join(app.getPath('appData'), n)).find((p) => existsSync(p))
  if (legacy) app.setPath('userData', legacy)
  // 使用者自選的資料夾（安裝時或設定裡指定）：指標檔放在 appData，避免 C 槽被塞滿
  try {
    const boot = JSON.parse(readFileSync(join(app.getPath('appData'), 'Flowriter-boot.json'), 'utf8')) as { dataDir?: string }
    if (boot.dataDir) {
      if (!existsSync(boot.dataDir)) mkdirSync(boot.dataDir, { recursive: true })
      app.setPath('userData', boot.dataDir)
    }
  } catch {
    /* 沒有指標檔就用預設位置 */
  }
}

// 自訂協議：讓編輯器能顯示相對路徑的本機圖片（開發模式下 http 頁面無法直接載入 file://）
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'inkwell',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true }
  }
])

const isMac = process.platform === 'darwin'
const MD_RE = /\.(md|markdown|mdown|mkd|txt)$/i
const IMG_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif'
}

// 系統級毛玻璃：macOS vibrancy；Windows 11 22H2（build 22621）以上的 acrylic / mica
const winBuild = process.platform === 'win32' ? Number(release().split('.')[2] ?? 0) : 0
const MATERIAL: MaterialSupport = isMac ? 'vibrancy' : winBuild >= 22621 ? 'win' : 'none'

/** 每個視窗各自的狀態：是否有未儲存內容、是否略過關閉詢問、是否正在顯示關閉詢問 */
interface WinState { dirty: boolean; forceClose: boolean; closing: boolean }
const wstates = new Map<BrowserWindow, WinState>()
/** 分頁拖出時帶給新視窗的內容，新視窗啟動後用 app:initialDoc 領走（只領一次） */
export interface InitialDoc { path: string | null; name: string; md: string; saved: string }
const pendingInitial = new Map<number, InitialDoc>()
const anyDirty = () => [...wstates.values()].some((s) => s.dirty)
let lastChrome: { color: string; symbolColor: string } | null = null

function stripBom(s: string): string {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s
}

function createWindow(opts: { initial?: InitialDoc; at?: { x: number; y: number } } = {}): BrowserWindow {
  const win = new BrowserWindow({
    width: 1180,
    height: 800,
    ...(opts.at ? { x: Math.round(opts.at.x), y: Math.round(opts.at.y) } : {}),
    minWidth: 860,
    minHeight: 420,
    show: false,
    title: 'Flowiter',
    icon: join(app.getAppPath(), 'build', 'icon.png'),
    // 支援系統材質時視窗先設為透明，由渲染進程決定要不要鋪實色
    backgroundColor: MATERIAL === 'none' ? '#fbfaf7' : '#00000000',
    titleBarStyle: 'hidden',
    ...(isMac
      ? {
          trafficLightPosition: { x: 18, y: 14 },
          vibrancy: 'under-window' as const,
          visualEffectState: 'active' as const // 失去焦點時也保持毛玻璃
        }
      : {
          titleBarOverlay: {
            color: MATERIAL === 'none' ? '#fbfaf7' : '#00000000',
            symbolColor: '#26241f',
            height: 34
          },
          ...(MATERIAL === 'win' ? { backgroundMaterial: 'acrylic' as const } : {})
        }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      spellcheck: false
    }
  })

  const st: WinState = { dirty: false, forceClose: false, closing: false }
  wstates.set(win, st)
  const wid = win.webContents.id
  if (opts.initial) pendingInitial.set(wid, opts.initial)
  win.on('closed', () => {
    wstates.delete(win)
    pendingInitial.delete(wid)
  })
  win.once('ready-to-show', () => win.show())

  // 全螢幕狀態通知畫面（按鈕要顯示「退出全螢幕」）
  win.on('enter-full-screen', () => !win.isDestroyed() && win.webContents.send('win:fullscreen-state', true))
  win.on('leave-full-screen', () => !win.isDestroyed() && win.webContents.send('win:fullscreen-state', false))
  win.on('close', (e) => {
    if (st.forceClose) return
    e.preventDefault()
    if (st.closing) return
    st.closing = true
    const done = () => {
      st.closing = false
    }
    if (!st.dirty && wstates.size > 1) {
      // 還有其他視窗：直接關這一個，不必問是否退出
      done()
      st.forceClose = true
      win.close()
      return
    }
    if (!st.dirty) {
      // 沒有未儲存內容：只確認是否退出
      dialog
        .showMessageBox(win, { type: 'question', buttons: ['退出', '取消'], defaultId: 0, cancelId: 1, message: '要退出 Flowiter 嗎？' })
        .then((r) => {
          done()
          if (r.response === 0) {
            st.forceClose = true
            win.close()
          }
        })
      return
    }
    dialog
      .showMessageBox(win, {
        type: 'warning',
        buttons: ['儲存', '不儲存', '取消'],
        defaultId: 0,
        cancelId: 2,
        message: '有尚未儲存的更改，要先儲存嗎？',
        detail: '選「不儲存」會捨棄這些更改。'
      })
      .then((r) => {
        done()
        if (r.response === 0) win.webContents.send('menu', 'app.saveAllAndQuit')
        else if (r.response === 1) {
          st.forceClose = true
          win.close()
        }
      })
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win.webContents.getURL()) {
      e.preventDefault()
      openExternalSafe(url)
    }
  })

  // 開發時把渲染程序的錯誤轉到終端機，方便排查白屏
  if (!app.isPackaged) {
    // Electron 35+ 的事件改成單一事件物件；舊版是位置參數，兩種都接
    win.webContents.on('console-message', (...args: unknown[]) => {
      const first = args[0] as { level?: unknown; message?: string; lineNumber?: number; sourceId?: string } | undefined
      const p =
        first && typeof first.message === 'string'
          ? first
          : { level: args[1], message: String(args[2] ?? ''), lineNumber: args[3] as number, sourceId: args[4] as string }
      if (p.level === 'error' || p.level === 3) {
        console.error(`[renderer] ${p.message}${p.sourceId ? `\n    at ${p.sourceId}:${p.lineNumber}` : ''}`)
      }
    })
    win.webContents.on('preload-error', (_e, path, err) => console.error(`[preload] ${path}\n`, err))
    win.webContents.on('did-fail-load', (_e, code, desc, url) => console.error(`[load] ${code} ${desc} ${url}`))
    if (process.env['INKWELL_DEVTOOLS']) win.webContents.openDevTools({ mode: 'detach' })
  }

  // 渲染程序崩潰（不論開發或正式版）：自動重新載入，工作階段（分頁與未儲存內容）會從本機儲存還原；30 秒內最多重試 2 次
  let goneAt: number[] = []
  win.webContents.on('render-process-gone', (_e, d) => {
    console.error('[renderer gone]', d.reason)
    if (d.reason === 'clean-exit' || d.reason === 'killed' || win.isDestroyed()) return
    const now = Date.now()
    goneAt = goneAt.filter((t) => now - t < 30_000)
    if (goneAt.length >= 2) return
    goneAt.push(now)
    setTimeout(() => {
      if (!win.isDestroyed()) win.webContents.reload()
    }, 300)
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) win.loadURL(devUrl)
  else win.loadFile(join(__dirname, '../renderer/index.html'))
  return win
}

function openExternalSafe(url: string): void {
  if (/^(https?:|mailto:)/i.test(url)) shell.openExternal(url)
}

function buildMenu(): void {
  if (!isMac) {
    Menu.setApplicationMenu(null)
    return
  }
  const send = (id: string) => BrowserWindow.getFocusedWindow()?.webContents.send('menu', id)
  // registerAccelerator:false → 快捷鍵事件交給頁面處理，避免選單攔截造成與編輯器衝突
  const item = (label: string, id: string, accelerator?: string) => ({
    label,
    accelerator,
    registerAccelerator: false,
    click: () => send(id)
  })
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'appMenu' },
      {
        label: '檔案',
        submenu: [
          item('新建', 'file.new', 'CmdOrCtrl+N'),
          item('開啟…', 'file.open', 'CmdOrCtrl+O'),
          item('開啟資料夾…', 'file.openFolder', 'CmdOrCtrl+Shift+O'),
          { type: 'separator' },
          item('儲存', 'file.save', 'CmdOrCtrl+S'),
          item('另存為…', 'file.saveAs', 'CmdOrCtrl+Shift+S'),
          { type: 'separator' },
          item('匯出 HTML…', 'export.html'),
          item('匯出 PDF…', 'export.pdf'),
          item('匯出 Word…', 'export.docx'),
          item('匯出 Markdown…', 'export.md')
        ]
      },
      {
        label: '編輯',
        submenu: [
          item('復原', 'edit.undo', 'CmdOrCtrl+Z'),
          item('重做', 'edit.redo', 'CmdOrCtrl+Shift+Z'),
          { type: 'separator' },
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { role: 'selectAll' }
        ]
      },
      { role: 'viewMenu' },
      { label: '視窗', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }] }
    ])
  )
}

// ---------- 檔案系統 ----------

async function walk(dir: string, out: string[], limit = 5000): Promise<void> {
  const ents = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const e of ents) {
    if (out.length >= limit) return
    if (e.name.startsWith('.') || e.name === 'node_modules') continue
    const p = join(dir, e.name)
    if (e.isDirectory()) await walk(p, out, limit)
    else if (MD_RE.test(e.name)) out.push(p)
  }
}

function registerIpc(): void {
  ipcMain.handle('file:open', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)!
    const r = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
      filters: [{ name: 'Markdown', extensions: ['md', 'markdown', 'mdown', 'txt'] }]
    })
    if (r.canceled || !r.filePaths[0]) return null
    const p = r.filePaths[0]
    return { path: p, content: stripBom(await fs.readFile(p, 'utf8')) }
  })

  ipcMain.handle('file:read', async (_e, p: string) => {
    try {
      return { path: p, content: stripBom(await fs.readFile(p, 'utf8')) }
    } catch {
      return null
    }
  })

  ipcMain.handle('file:save', async (_e, p: string, content: string) => {
    try {
      await fs.writeFile(p, content, 'utf8')
      return true
    } catch {
      return false
    }
  })

  ipcMain.handle('file:saveAs', async (e, suggested: string, content: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)!
    const r = await dialog.showSaveDialog(win, {
      defaultPath: suggested,
      filters: [{ name: 'Markdown', extensions: ['md'] }]
    })
    if (r.canceled || !r.filePath) return null
    await fs.writeFile(r.filePath, content, 'utf8')
    return r.filePath
  })

  ipcMain.handle('folder:open', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)!
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
    return r.canceled ? null : (r.filePaths[0] ?? null)
  })

  ipcMain.handle('dir:read', async (_e, p: string): Promise<DirEntry[]> => {
    const ents = await fs.readdir(p, { withFileTypes: true }).catch(() => [])
    const list: DirEntry[] = []
    for (const e of ents) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue
      if (e.isDirectory()) list.push({ name: e.name, path: join(p, e.name), isDir: true })
      else if (MD_RE.test(e.name)) list.push({ name: e.name, path: join(p, e.name), isDir: false })
    }
    list.sort((a, b) =>
      a.isDir === b.isDir ? a.name.localeCompare(b.name, 'zh-Hant') : a.isDir ? -1 : 1
    )
    return list
  })

  ipcMain.handle('file:stat', async (_e, p: string) => {
    try {
      return (await fs.stat(p)).mtimeMs
    } catch {
      return null
    }
  })

  const safeName = (n: string) => n.trim().replace(/[\\/:*?"<>|]/g, '-')

  ipcMain.handle('file:create', async (_e, dir: string, name: string) => {
    let n = safeName(name)
    if (!n) return null
    if (!extname(n)) n += '.md'
    const p = join(dir, n)
    try {
      await fs.writeFile(p, '', { flag: 'wx' }) // 已存在則失敗，避免覆蓋
      return p
    } catch {
      return null
    }
  })

  ipcMain.handle('path:rename', async (_e, p: string, newName: string) => {
    const n = safeName(newName)
    if (!n) return null
    const target = join(dirname(p), n)
    if (target === p) return p
    try {
      await fs.access(target)
      return null // 目標已存在
    } catch {
      /* 不存在才可改名 */
    }
    try {
      await fs.rename(p, target)
      return target
    } catch {
      return null
    }
  })

  ipcMain.handle('path:trash', async (_e, p: string) => {
    try {
      await shell.trashItem(p)
      return true
    } catch {
      return false
    }
  })

  ipcMain.handle('folder:listAll', async (_e, root: string): Promise<FileListItem[]> => {
    const files: string[] = []
    await walk(root, files)
    return files.map((p) => ({
      name: basename(p),
      path: p,
      rel: relative(root, p).split(sep).join('/')
    }))
  })

  ipcMain.handle('folder:search', async (_e, root: string, query: string): Promise<SearchHit[]> => {
    const q = query.trim().toLowerCase()
    if (!q) return []
    const files: string[] = []
    await walk(root, files, 3000)
    const hits: SearchHit[] = []
    for (const p of files) {
      if (hits.length >= 300) break
      let text: string
      try {
        text = await fs.readFile(p, 'utf8')
      } catch {
        continue
      }
      const lines = text.split(/\r?\n/)
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].toLowerCase().includes(q)) {
          hits.push({ path: p, name: basename(p), line: i + 1, text: lines[i].trim().slice(0, 200) })
          if (hits.length >= 300) break
        }
      }
    }
    return hits
  })

  ipcMain.handle('image:save', async (_e, docPath: string, fileName: string, data: ArrayBuffer) => {
    try {
      const dir = join(dirname(docPath), 'assets')
      await fs.mkdir(dir, { recursive: true })
      const ext = extname(fileName) || '.png'
      const stem = basename(fileName, ext).replace(/[\\/:*?"<>|\s]+/g, '-') || 'image'
      let name = `${stem}${ext}`
      for (let i = 1; ; i++) {
        try {
          await fs.access(join(dir, name))
          name = `${stem}-${i}${ext}`
        } catch {
          break
        }
      }
      await fs.writeFile(join(dir, name), Buffer.from(data))
      return `assets/${name}`
    } catch {
      return null
    }
  })

  /** 圖床上傳：PicGo／PicList 本機介面，或自訂 HTTP（multipart）。在主程序發請求，避開前端的跨來源限制。 */
  ipcMain.handle('imagehost:upload', async (_e, o: { cfg: ImageHostCfg; name: string; data: ArrayBuffer }): Promise<{ ok: true; url: string } | { ok: false; error: string }> => {
    const cfg = normalizeHost(o.cfg)
    const safe = basename(String(o.name || 'image.png')).replace(/[\\/:*?"<>|\s]+/g, '-') || 'image.png'
    try {
      if (cfg.kind === 'picgo') {
        if (!isHttpUrl(cfg.picgoUrl)) return { ok: false, error: 'PicGo 網址不正確' }
        // PicGo 的介面吃「本機檔案路徑」，所以先寫一個暫存檔，用完就刪
        const tmp = join(tmpdir(), `flowriter-${Date.now()}-${safe}`)
        await fs.writeFile(tmp, Buffer.from(o.data))
        try {
          const r = await fetch(cfg.picgoUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ list: [tmp] }), signal: AbortSignal.timeout(60_000) })
          const j: any = await r.json().catch(() => ({}))
          const url = Array.isArray(j?.result) ? j.result[0] : undefined
          if (j?.success && typeof url === 'string' && isHttpUrl(url)) return { ok: true, url }
          return { ok: false, error: String(j?.message || `PicGo 回應 ${r.status}`).slice(0, 160) }
        } finally {
          fs.unlink(tmp).catch(() => {})
        }
      }
      if (cfg.kind === 'custom') {
        if (!isHttpUrl(cfg.customUrl)) return { ok: false, error: '上傳網址不正確' }
        const fd = new FormData()
        fd.append(cfg.customField, new Blob([data2buf(o.data)]), safe)
        const r = await fetch(cfg.customUrl, { method: 'POST', headers: parseHeaders(cfg.customHeaders), body: fd, signal: AbortSignal.timeout(60_000) })
        const text = await r.text()
        const url = pickUrl(text, cfg.customPath)
        if (r.ok && url) return { ok: true, url }
        return { ok: false, error: r.ok ? '回應裡找不到圖片網址（檢查「網址路徑」）' : `伺服器回應 ${r.status}` }
      }
      return { ok: false, error: '未啟用圖床' }
    } catch (err) {
      return { ok: false, error: String((err as Error)?.message ?? err).slice(0, 160) }
    }
  })

  ipcMain.handle('file:dataUrl', async (_e, p: string) => {
    const mime = IMG_MIME[extname(p).toLowerCase()]
    if (!mime) return null
    try {
      const buf = await fs.readFile(p)
      return `data:${mime};base64,${buf.toString('base64')}`
    } catch {
      return null
    }
  })

  ipcMain.handle(
    'export:save',
    async (
      e,
      o: { name: string; ext: string; filterName: string; data: Uint8Array | string }
    ) => {
      const win = BrowserWindow.fromWebContents(e.sender)!
      const r = await dialog.showSaveDialog(win, {
        defaultPath: `${o.name}.${o.ext}`,
        filters: [{ name: o.filterName, extensions: [o.ext] }]
      })
      if (r.canceled || !r.filePath) return null
      await fs.writeFile(r.filePath, typeof o.data === 'string' ? o.data : Buffer.from(o.data))
      return r.filePath
    }
  )

  ipcMain.handle('export:pdf', async (e, o: { name: string; html: string; header?: string; footer?: string }) => {
    const win = BrowserWindow.fromWebContents(e.sender)!
    const r = await dialog.showSaveDialog(win, {
      defaultPath: `${o.name}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (r.canceled || !r.filePath) return null
    const tmp = join(tmpdir(), `inkwell-${Date.now()}.html`)
    await fs.writeFile(tmp, o.html, 'utf8')
    const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
    try {
      await w.loadFile(tmp)
      await w.webContents.executeJavaScript('document.fonts.ready.then(() => true)')
      const pdf = await w.webContents.printToPDF({
        preferCSSPageSize: true,
        printBackground: true,
        ...(o.header !== undefined || o.footer !== undefined ? { displayHeaderFooter: true, headerTemplate: String(o.header ?? '<div></div>'), footerTemplate: String(o.footer ?? '<div></div>') } : {})
      })
      await fs.writeFile(r.filePath, pdf)
      return r.filePath
    } finally {
      w.destroy()
      fs.unlink(tmp).catch(() => {})
    }
  })

  /** 列印：用隱藏視窗載入匯出用 HTML，交給系統列印對話框（印表機、份數、頁範圍在那裡選） */
  ipcMain.handle('export:print', async (_e, o: { html: string }) => {
    const tmp = join(tmpdir(), `inkwell-print-${Date.now()}.html`)
    await fs.writeFile(tmp, String(o.html), 'utf8')
    const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
    try {
      await w.loadFile(tmp)
      await w.webContents.executeJavaScript('document.fonts.ready.then(() => true)')
      return await new Promise<{ ok: boolean; reason: string }>((resolve) => {
        w.webContents.print({ silent: false, printBackground: true }, (ok, reason) => resolve({ ok, reason: reason || '' }))
      })
    } finally {
      w.destroy()
      fs.unlink(tmp).catch(() => {})
    }
  })

  /* ---------- 版本快照（時光機） ---------- */
  const histDir = (p: string) =>
    join(app.getPath('userData'), 'history', createHash('sha1').update(p).digest('hex').slice(0, 16))
  const HIST_KEEP = 200

  const tagOf = async (dir: string, ts: number): Promise<string | undefined> => {
    try {
      return (await fs.readFile(join(dir, `${ts}.tag`), 'utf8')).trim() || undefined
    } catch {
      return undefined
    }
  }

  interface HistOpts {
    keep?: number
    overwrite?: boolean
    retainDays?: number
  }
  /** 回傳 'full'＝已達版本上限且尚未取得覆蓋同意（此時不寫入） */
  const histWrite = async (p: string, content: string, force: boolean, o: HistOpts = {}): Promise<number | null | 'full'> => {
    const keep = Math.max(10, Math.min(2000, Math.floor(o.keep || HIST_KEEP)))
    const dir = histDir(p)
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(join(dir, 'name.txt'), basename(p), 'utf8').catch(() => {})
    const names = (await fs.readdir(dir)).filter((n) => /^\d+\.md$/.test(n)).sort()
    if (names.length) {
      const last = names[names.length - 1]
      const prev = await fs.readFile(join(dir, last), 'utf8')
      if (prev === content) return force ? Number(last.slice(0, -3)) : null
    }
    // 保留天數：超過的非里程碑版本直接清掉（只有「版本」這一項會提示覆蓋，保留期限是使用者自己設的，不另外提示）
    let all = [...names]
    if (o.retainDays && o.retainDays > 0) {
      const cutoff = Date.now() - o.retainDays * 86_400_000
      for (const n of [...all]) {
        const t = Number(n.slice(0, -3))
        if (t < cutoff && !(await tagOf(dir, t))) {
          all = all.filter((x) => x !== n)
          await fs.unlink(join(dir, n)).catch(() => {})
        }
      }
    }
    if (all.length >= keep && !o.overwrite) {
      let deletable = false
      for (const n of all) if (!(await tagOf(dir, Number(n.slice(0, -3))))) { deletable = true; break }
      if (deletable) return 'full'
    }
    const ts = Date.now()
    await fs.writeFile(join(dir, `${ts}.md`), content, 'utf8')
    // 只保留最近 keep 份；有標籤的里程碑不會被清掉
    all = [...all]
    for (let i = 0; all.length >= keep && i < all.length; ) {
      const n = all[i]
      if (await tagOf(dir, Number(n.slice(0, -3)))) {
        i++
        continue
      }
      all.splice(i, 1)
      await fs.unlink(join(dir, n)).catch(() => {})
    }
    return ts
  }

  ipcMain.handle('history:save', async (_e, p: string, content: string, o?: HistOpts) => {
    try {
      const r = await histWrite(p, content, false, o)
      return r === 'full' ? 'full' : r != null
    } catch {
      return false
    }
  })

  /** 刪除指定版本（連同標籤），不可復原。 */
  ipcMain.handle('history:delete', async (_e, p: string, tss: number[]) => {
    try {
      const dir = histDir(p)
      let n = 0
      for (const t of tss) {
        const ts = Math.floor(Number(t))
        if (!Number.isFinite(ts) || ts <= 0) continue
        await fs.unlink(join(dir, `${ts}.md`)).then(() => n++).catch(() => {})
        await fs.unlink(join(dir, `${ts}.tag`)).catch(() => {})
      }
      return n
    } catch {
      return 0
    }
  })

  /** 清空這份文件的所有版本。 */
  ipcMain.handle('history:clear', async (_e, p: string) => {
    try {
      const dir = histDir(p)
      let n = 0
      for (const f of await fs.readdir(dir)) {
        if (/^\d+\.(md|tag)$/.test(f)) {
          await fs.unlink(join(dir, f)).catch(() => {})
          if (f.endsWith('.md')) n++
        }
      }
      return n
    } catch {
      return 0
    }
  })

  /** 「段落回滾／垃圾桶」中被使用者刪除（隱藏）的項目；以內容雜湊記錄。 */
  ipcMain.handle('history:dismissed', async (_e, p: string) => {
    try {
      return JSON.parse(await fs.readFile(join(histDir(p), 'dismissed.json'), 'utf8')) as string[]
    } catch {
      return []
    }
  })
  ipcMain.handle('history:dismiss', async (_e, p: string, keys: string[]) => {
    try {
      const dir = histDir(p)
      await fs.mkdir(dir, { recursive: true })
      let cur: string[] = []
      try {
        cur = JSON.parse(await fs.readFile(join(dir, 'dismissed.json'), 'utf8'))
      } catch { /* 第一次 */ }
      const set = new Set([...cur, ...keys.filter((k) => typeof k === 'string').slice(0, 5000)])
      await fs.writeFile(join(dir, 'dismissed.json'), JSON.stringify([...set]), 'utf8')
      return true
    } catch {
      return false
    }
  })

  /** 把目前內容存成有名字的里程碑（內容與最近一版相同時，直接替那一版加標籤）。 */
  ipcMain.handle('history:milestone', async (_e, p: string, content: string, tag: string) => {
    try {
      const ts = await histWrite(p, content, true, { overwrite: true })
      if (ts == null || ts === 'full') return false
      await fs.writeFile(join(histDir(p), `${ts}.tag`), tag.trim().slice(0, 60), 'utf8')
      return true
    } catch {
      return false
    }
  })

  ipcMain.handle('history:list', async (_e, p: string) => {
    try {
      const dir = histDir(p)
      const names = (await fs.readdir(dir)).filter((n) => /^\d+\.md$/.test(n)).sort()
      return await Promise.all(
        names.map(async (n) => {
          const ts = Number(n.slice(0, -3))
          return { ts, size: (await fs.stat(join(dir, n))).size, tag: await tagOf(dir, ts) }
        })
      )
    } catch {
      return []
    }
  })

  ipcMain.handle('history:read', async (_e, p: string, ts: number) => {
    try {
      return await fs.readFile(join(histDir(p), `${Math.floor(ts)}.md`), 'utf8')
    } catch {
      return null
    }
  })

  /** 這份文件最近 limit 版的全文（新到舊），供段落回滾 / 垃圾桶 / 章節演進使用。 */
  ipcMain.handle('history:readAll', async (_e, p: string, limit: number) => {
    try {
      const dir = histDir(p)
      const names = (await fs.readdir(dir)).filter((n) => /^\d+\.md$/.test(n)).sort().reverse().slice(0, Math.min(limit, 120))
      return await Promise.all(
        names.map(async (n) => ({ ts: Number(n.slice(0, -3)), md: await fs.readFile(join(dir, n), 'utf8') }))
      )
    } catch {
      return []
    }
  })

  /** 所有文件的快照索引（不含內容），給「那年今天」用。 */
  ipcMain.handle('history:index', async () => {
    try {
      const root = join(app.getPath('userData'), 'history')
      const out: { key: string; name: string; ts: number; size: number }[] = []
      for (const key of await fs.readdir(root)) {
        const dir = join(root, key)
        const name = await fs.readFile(join(dir, 'name.txt'), 'utf8').catch(() => '未命名')
        for (const n of await fs.readdir(dir).catch(() => [] as string[])) {
          if (!/^\d+\.md$/.test(n)) continue
          out.push({ key, name, ts: Number(n.slice(0, -3)), size: (await fs.stat(join(dir, n))).size })
        }
      }
      return out
    } catch {
      return []
    }
  })

  ipcMain.handle('history:readKey', async (_e, key: string, ts: number) => {
    if (!/^[0-9a-f]{16}$/.test(key)) return null
    try {
      return await fs.readFile(join(app.getPath('userData'), 'history', key, `${Math.floor(ts)}.md`), 'utf8')
    } catch {
      return null
    }
  })

  /* ---------- 剪貼簿收集（使用者手動開啟才會輪詢；內容只送到視窗、不落地） ---------- */
  let clipTimer: ReturnType<typeof setInterval> | null = null
  let clipLast = ''
  const clipStop = () => {
    if (clipTimer) clearInterval(clipTimer)
    clipTimer = null
  }
  ipcMain.handle('clip:watch', (e, on: boolean) => {
    clipStop()
    if (!on) return true
    const wc = e.sender
    clipLast = clipboard.readText() // 開啟當下已在剪貼簿的內容不收，避免把舊的機密收進來
    clipTimer = setInterval(() => {
      if (wc.isDestroyed()) return clipStop()
      const t = clipboard.readText()
      if (t && t !== clipLast) {
        clipLast = t
        wc.send('clip', t.slice(0, 20000))
      }
    }, 700)
    return true
  })
  app.on('before-quit', clipStop)

  /* ---------- 時間膠囊（軟鎖：依本機時鐘，到期前不回傳內容） ---------- */
  const capDir = () => join(app.getPath('userData'), 'capsules')
  ipcMain.handle('capsule:create', async (_e, title: string, text: string, unlockAt: number) => {
    try {
      await fs.mkdir(capDir(), { recursive: true })
      const id = `${Date.now()}`
      await fs.writeFile(
        join(capDir(), `${id}.json`),
        JSON.stringify({ id, title: String(title).slice(0, 80), text, createdAt: Date.now(), unlockAt }),
        'utf8'
      )
      return id
    } catch {
      return null
    }
  })
  ipcMain.handle('capsule:list', async () => {
    try {
      const out = []
      for (const n of await fs.readdir(capDir())) {
        if (!/^\d+\.json$/.test(n)) continue
        const o = JSON.parse(await fs.readFile(join(capDir(), n), 'utf8'))
        out.push({ id: o.id, title: o.title, createdAt: o.createdAt, unlockAt: o.unlockAt })
      }
      return out.sort((a, b) => a.unlockAt - b.unlockAt)
    } catch {
      return []
    }
  })
  ipcMain.handle('capsule:open', async (_e, id: string) => {
    if (!/^\d+$/.test(id)) return { ok: false as const }
    try {
      const o = JSON.parse(await fs.readFile(join(capDir(), `${id}.json`), 'utf8'))
      if (Date.now() < o.unlockAt) return { ok: false as const, unlockAt: o.unlockAt as number }
      return { ok: true as const, title: o.title as string, text: o.text as string }
    } catch {
      return { ok: false as const }
    }
  })
  ipcMain.handle('capsule:delete', async (_e, id: string) => {
    if (!/^\d+$/.test(id)) return false
    return fs.unlink(join(capDir(), `${id}.json`)).then(() => true, () => false)
  })

  /* ---------- 加密抽屜（主程序只存取密文；加解密在渲染端用 WebCrypto） ---------- */
  const drawerFile = () => join(app.getPath('userData'), 'drawer.enc')
  ipcMain.handle('drawer:read', async () => fs.readFile(drawerFile(), 'utf8').catch(() => null))
  ipcMain.handle('drawer:write', async (_e, blob: string) => {
    try {
      const tmp = drawerFile() + '.tmp'
      await fs.writeFile(tmp, blob, 'utf8')
      await fs.rename(tmp, drawerFile())
      return true
    } catch {
      return false
    }
  })

  /* ---------- AI 改寫（金鑰只留在本機，請求由主程序直連服務商） ---------- */
  const AI_SYSTEM =
    '你是嚴謹的文字編輯。依指示處理使用者提供的 Markdown 片段，保留原有的 Markdown 語法與連結，只輸出處理後的正文，不要任何解釋、前言或程式碼圍欄。'

  type AiReq = { kind: 'anthropic' | 'openai'; baseUrl: string; apiKey: string; model: string; instruction: string; text: string; maxTokens?: number }
  type AiUsage = { in: number; out: number }

  /** 組出請求網址：容忍結尾斜線，也容忍使用者貼成完整的 /chat/completions 或 /v1/messages。 */
  const aiUrl = (kind: AiReq['kind'], base: string): string => {
    const b = base.trim().replace(/\/+$/, '')
    if (kind === 'anthropic') {
      if (/\/v1\/messages$/.test(b)) return b
      return /\/v1$/.test(b) ? `${b}/messages` : `${b}/v1/messages`
    }
    return /\/chat\/completions$/.test(b) ? b : `${b}/chat/completions`
  }
  const snippet = (raw: string) => raw.replace(/\s+/g, ' ').trim().slice(0, 200)

  /** 呼叫模型。錯誤訊息會帶上實際請求的網址與回應片段（不含金鑰），方便判斷是網址、模型名還是金鑰的問題。 */
  const callAi = async (r: AiReq, maxTokens: number, timeoutMs = 120_000): Promise<{ text: string; usage?: AiUsage } | { error: string; reasoning?: boolean }> => {
    if (!r.baseUrl.trim()) return { error: '還沒有填服務網址（Base URL）' }
    if (!r.model.trim()) return { error: '還沒有填模型名稱' }
    const url = aiUrl(r.kind, r.baseUrl)
    const where = (() => {
      try {
        const u = new URL(url)
        return `${u.host}${u.pathname}`
      } catch {
        return url
      }
    })()
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), timeoutMs)
    const user = r.text ? `${r.instruction}\n\n---\n${r.text}` : r.instruction
    try {
      let res: Response
      if (r.kind === 'anthropic') {
        res = await fetch(url, {
          method: 'POST',
          signal: ctl.signal,
          headers: { 'content-type': 'application/json', 'x-api-key': r.apiKey, 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({ model: r.model, max_tokens: maxTokens, system: AI_SYSTEM, messages: [{ role: 'user', content: user }] })
        })
      } else {
        const headers: Record<string, string> = { 'content-type': 'application/json' }
        if (r.apiKey) headers.authorization = `Bearer ${r.apiKey}`
        const body: Record<string, unknown> = {
          model: r.model,
          temperature: 0.3,
          max_tokens: maxTokens,
          messages: [
            { role: 'system', content: AI_SYSTEM },
            { role: 'user', content: user }
          ]
        }
        // 通義千問的開源 Qwen3 系列在非串流請求下必須關閉思考模式
        if (/dashscope/i.test(r.baseUrl)) body.enable_thinking = false
        res = await fetch(url, { method: 'POST', signal: ctl.signal, headers, body: JSON.stringify(body) })
      }
      const raw = await res.text()
      let j: any = null
      try {
        j = JSON.parse(raw)
      } catch {
        /* 不是 JSON，下面用片段回報 */
      }
      if (!res.ok || !j) {
        const msg = j && (typeof j.error === 'string' ? j.error : j.error?.message || j.message || j.header?.message)
        const hint =
          res.status === 404 ? '（網址或路徑不對：確認 Base URL 與服務商文件一致）'
          : res.status === 401 || res.status === 403 ? '（金鑰無效或沒有權限）'
          : res.status === 429 ? '（請求太頻繁或額度用完）'
          : ''
        return { error: `${res.status} ${where}${hint}${msg ? ` — ${msg}` : !j ? ` — 回應不是 JSON：${snippet(raw)}` : ''}` }
      }
      // 部分服務用 HTTP 200 + code != 0 回報錯誤（例如訊飛的 header.code）
      if (typeof j.code === 'number' && j.code !== 0) return { error: `${where} — ${j.message || `錯誤碼 ${j.code}`}` }
      let text = ''
      if (r.kind === 'anthropic') {
        text = (j.content || []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('')
      } else {
        text = j.choices?.[0]?.message?.content ?? ''
      }
      // 部分推理模型會把思考過程包在 <think> 裡，這裡去掉
      text = String(text).replace(/<think>[\s\S]*?<\/think>/g, '').trim()
      const u = j.usage
      const usage: AiUsage | undefined = u
        ? { in: Number(u.prompt_tokens ?? u.input_tokens ?? 0), out: Number(u.completion_tokens ?? u.output_tokens ?? 0) }
        : undefined
      if (text) return { text, usage }
      // 推理模型把額度全花在思考上（content 空、reasoning_content 有字、finish_reason=length）
      const ch = j.choices?.[0]
      if (ch?.message?.reasoning_content || ch?.finish_reason === 'length') {
        return { error: `${where} — 模型把回覆額度都用在思考上，沒有輸出正文。請換成非推理（non-thinking）的模型，或關閉該模型的思考模式。`, reasoning: true }
      }
      return { error: `${where} — 模型沒有回傳內容：${snippet(raw)}` }
    } catch (err) {
      const e = err as Error
      return { error: e.name === 'AbortError' ? `請求逾時（${Math.round(timeoutMs / 1000)} 秒）` : `網路錯誤：${e.message}（${where}）` }
    } finally {
      clearTimeout(timer)
    }
  }

  ipcMain.handle('ai:rewrite', (_e, r: AiReq) => callAi(r, Math.max(256, Math.min(32768, Math.floor(r.maxTokens || 4096)))))

  /** 查詢帳戶餘額。只有少數服務商有公開介面；其餘回報 unsupported，由介面引導到控制台。 */
  ipcMain.handle('ai:balance', async (_e, r: { baseUrl: string; apiKey: string }) => {
    const kind = balanceKind(r.baseUrl)
    if (!kind) return { ok: false as const, unsupported: true as const }
    if (!r.apiKey) return { ok: false as const, error: '請先填入 API 金鑰' }
    const origin = new URL(r.baseUrl).origin
    const url =
      kind === 'deepseek' ? 'https://api.deepseek.com/user/balance'
      : kind === 'moonshot' ? `${origin}/v1/users/me/balance`
      : kind === 'siliconflow' ? `${origin}/v1/user/info`
      : 'https://openrouter.ai/api/v1/credits'
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), 15_000)
    try {
      const res = await fetch(url, { signal: ctl.signal, headers: { authorization: `Bearer ${r.apiKey}` } })
      const raw = await res.text()
      let j: any = null
      try {
        j = JSON.parse(raw)
      } catch {
        /* 下面回報 */
      }
      if (!res.ok || !j) {
        return { ok: false as const, error: `${res.status} ${new URL(url).host} — ${raw.replace(/\s+/g, ' ').slice(0, 160)}` }
      }
      const lines: string[] = []
      if (kind === 'deepseek') {
        for (const b of j.balance_infos || []) {
          lines.push(`${b.currency} 餘額 ${b.total_balance}（儲值 ${b.topped_up_balance}，贈送 ${b.granted_balance}）`)
        }
        if (j.is_available === false) lines.push('目前餘額不足，無法呼叫')
      } else if (kind === 'moonshot') {
        const d = j.data || {}
        lines.push(`可用餘額 ${d.available_balance}（現金 ${d.cash_balance}，代金券 ${d.voucher_balance}）`)
      } else if (kind === 'siliconflow') {
        const d = j.data || {}
        lines.push(`總餘額 ${d.totalBalance}（贈送 ${d.balance}，儲值 ${d.chargeBalance}）`)
      } else {
        const d = j.data || {}
        const total = Number(d.total_credits)
        const used = Number(d.total_usage)
        lines.push(`已購點數 ${total}，已用 ${used}，剩餘 ${Math.round((total - used) * 10000) / 10000}（美元）`)
      }
      return lines.length ? { ok: true as const, lines } : { ok: false as const, error: '服務沒有回傳餘額資料' }
    } catch (err) {
      const e = err as Error
      return { ok: false as const, error: e.name === 'AbortError' ? '查詢逾時' : `網路錯誤：${e.message}` }
    } finally {
      clearTimeout(timer)
    }
  })

  /** 測試連線：送一個極短的請求，回報耗時與模型的回覆。 */
  ipcMain.handle('ai:test', async (_e, r: AiReq) => {
    const t0 = Date.now()
    // 連線測試只要確認網址、金鑰、模型能通：回覆上限壓到 32 token、逾時 20 秒，不要等推理模型想完
    const out = await callAi({ ...r, instruction: '回覆 OK', text: '' }, 32, 20_000)
    const ms = Date.now() - t0
    // 推理模型能連上、也有回應，只是正文被思考吃掉：連線本身算成功，但要提醒
    if ('error' in out && out.reasoning) return { ok: true as const, reply: '（這是推理模型，思考過程很長；改寫時建議換非推理版本）', ms }
    return 'error' in out ? { ok: false as const, error: out.error, ms } : { ok: true as const, reply: out.text.slice(0, 40), ms }
  })

  /* ---------- 長圖匯出 ---------- */
  // 把視窗裡某個區域截圖放進剪貼簿（公式複製成 PNG）。座標是 CSS px，乘上頁面縮放轉成截圖座標
  ipcMain.handle('clip:region', async (e, r: { x: number; y: number; width: number; height: number }) => {
    const ok = [r?.x, r?.y, r?.width, r?.height].every((n) => typeof n === 'number' && Number.isFinite(n))
    if (!ok || r.width < 1 || r.height < 1 || r.width > 4000 || r.height > 4000) return false
    const z = e.sender.getZoomFactor()
    const img = await e.sender.capturePage({ x: Math.round(r.x * z), y: Math.round(r.y * z), width: Math.round(r.width * z), height: Math.round(r.height * z) })
    if (img.isEmpty()) return false
    clipboard.writeImage(img)
    return true
  })
  // 只截圖不寫剪貼簿：回傳 PNG 位元組，由畫面端去底色、裁邊後再用 clip:png 放進剪貼簿
  ipcMain.handle('clip:capture', async (e, r: { x: number; y: number; width: number; height: number }) => {
    const ok = [r?.x, r?.y, r?.width, r?.height].every((n) => typeof n === 'number' && Number.isFinite(n))
    if (!ok || r.width < 1 || r.height < 1 || r.width > 4000 || r.height > 4000) return null
    const z = e.sender.getZoomFactor()
    const img = await e.sender.capturePage({ x: Math.round(r.x * z), y: Math.round(r.y * z), width: Math.round(r.width * z), height: Math.round(r.height * z) })
    if (img.isEmpty()) return null
    const b = img.toPNG()
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
  })
  ipcMain.handle('clip:png', (_e, data: ArrayBuffer) => {
    if (!(data instanceof ArrayBuffer) || data.byteLength < 8 || data.byteLength > 30_000_000) return false
    const img = nativeImage.createFromBuffer(Buffer.from(data))
    if (img.isEmpty()) return false
    clipboard.writeImage(img)
    return true
  })
  ipcMain.handle('export:image', async (e, o: { name: string; html: string; width: number }) => {
    const win = BrowserWindow.fromWebContents(e.sender)!
    const r = await dialog.showSaveDialog(win, {
      defaultPath: `${o.name}.png`,
      filters: [{ name: 'PNG', extensions: ['png'] }]
    })
    if (r.canceled || !r.filePath) return null
    const tmp = join(tmpdir(), `inkwell-img-${Date.now()}.html`)
    await fs.writeFile(tmp, o.html, 'utf8')
    const W = Math.max(320, Math.min(2400, Math.floor(o.width) || 800))
    const TILE = 1400
    // 離屏渲染：隱藏視窗用 capturePage 在 Windows 上常拿到空圖（0 位元組）。
    // 並且分段（捲動＋逐段截圖）再拼接，避開單張紋理的高度上限。
    const w = new BrowserWindow({
      show: false,
      width: W,
      height: TILE,
      useContentSize: true,
      webPreferences: { sandbox: true, offscreen: true, zoomFactor: 1, backgroundThrottling: false }
    })
    try {
      w.webContents.setFrameRate(30)
      await w.loadFile(tmp)
      await w.webContents.executeJavaScript('document.fonts.ready.then(() => true)')
      w.setContentSize(W, TILE)
      await new Promise((res) => setTimeout(res, 300))
      const total = Math.max(1, Math.min(30000, Math.ceil(Number(await w.webContents.executeJavaScript('Math.ceil(document.documentElement.scrollHeight)')) || TILE)))
      let out: Buffer | null = null
      let outW = 0
      for (let y = 0; y < total; y += TILE) {
        await w.webContents.executeJavaScript(`window.scrollTo(0, ${y})`)
        await new Promise((res) => setTimeout(res, 160))
        const sy: number = await w.webContents.executeJavaScript('Math.round(window.scrollY)')
        const img = await w.webContents.capturePage()
        const sz = img.getSize()
        if (!sz.width || !sz.height) continue
        const bmp = img.toBitmap()
        if (!out) {
          outW = sz.width
          out = Buffer.alloc(outW * total * 4)
        }
        const rowBytes = outW * 4
        // 這一段實際對應文件的 [sy, sy + sz.height)；只寫入尚未寫過的部分
        for (let r = 0; r < sz.height; r++) {
          const dy = sy + r
          if (dy < y || dy >= total) continue
          bmp.copy(out, dy * rowBytes, r * sz.width * 4, r * sz.width * 4 + Math.min(rowBytes, sz.width * 4))
        }
      }
      if (!out) throw new Error('無法擷取畫面')
      const png = nativeImage.createFromBitmap(out, { width: outW, height: total }).toPNG()
      if (!png.length) throw new Error('產生的圖片是空的')
      await fs.writeFile(r.filePath, png)
      return r.filePath
    } finally {
      w.destroy()
      fs.unlink(tmp).catch(() => {})
    }
  })

  // 輪播圖：每張卡片載入一個隱藏視窗截圖；zip 模式打包成一個檔，png 模式寫進選好的資料夾
  ipcMain.handle('export:cards', async (e, o: { name: string; cards: { html: string }[]; width: number; height: number; mode: 'zip' | 'png' }) => {
    const okNum = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 200 && n <= 2000
    if (!o || !Array.isArray(o.cards) || o.cards.length < 1 || o.cards.length > 300 || !okNum(o.width) || !okNum(o.height)) return null
    if (o.cards.some((c) => typeof c?.html !== 'string' || c.html.length > 8_000_000)) return null
    const base = String(o.name || 'cards').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || 'cards'
    const win = BrowserWindow.fromWebContents(e.sender)!
    let target: string
    if (o.mode === 'zip') {
      const r = await dialog.showSaveDialog(win, { defaultPath: `${base}-cards.zip`, filters: [{ name: 'ZIP', extensions: ['zip'] }] })
      if (r.canceled || !r.filePath) return null
      target = r.filePath
    } else {
      const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], title: '選擇要放輪播圖 PNG 的資料夾' })
      if (r.canceled || !r.filePaths[0]) return null
      target = r.filePaths[0]
    }
    const w = new BrowserWindow({ show: false, width: o.width, height: o.height, useContentSize: true, webPreferences: { sandbox: true, offscreen: false, zoomFactor: 1 } })
    const pad = String(o.cards.length).length < 2 ? 2 : String(o.cards.length).length
    const files: { name: string; data: Uint8Array }[] = []
    const overflow: number[] = []
    const tmp = join(tmpdir(), `inkwell-card-${Date.now()}.html`)
    try {
      w.setContentSize(o.width, o.height)
      for (let i = 0; i < o.cards.length; i++) {
        await fs.writeFile(tmp, o.cards[i].html, 'utf8')
        await w.loadFile(tmp)
        await w.webContents.executeJavaScript('document.fonts.ready.then(() => true)')
        await new Promise((res) => setTimeout(res, 250))
        const over: boolean = await w.webContents.executeJavaScript("(() => { const b = document.querySelector('.card-body'); return !!b && b.scrollHeight > b.clientHeight + 2 })()")
        if (over) overflow.push(i + 1)
        const img = await w.webContents.capturePage()
        files.push({ name: `${base}-${String(i + 1).padStart(pad, '0')}.png`, data: new Uint8Array(img.toPNG()) })
      }
    } finally {
      w.destroy()
      fs.unlink(tmp).catch(() => {})
    }
    if (o.mode === 'zip') await fs.writeFile(target, zipStore(files))
    else for (const f of files) await fs.writeFile(join(target, f.name), f.data)
    return { path: o.mode === 'zip' ? target : join(target, files[0].name), count: files.length, overflow }
  })

  ipcMain.handle('app:takeExternal', (e) => {
    const l = queuedExternal.get(e.sender.id) ?? []
    queuedExternal.delete(e.sender.id)
    return l
  })

  ipcMain.handle('app:launchFile', async () => {
    const args = [...earlyOpen.splice(0), ...process.argv.slice(app.isPackaged ? 1 : 2)]
    for (const a of args) {
      if (a.startsWith('-') || !MD_RE.test(a)) continue
      try {
        await fs.access(a)
        return a
      } catch {
        /* ignore */
      }
    }
    return null
  })

  // 各視窗目前開著的檔案路徑：同一個檔案只允許在一個視窗／分頁裡開啟
  const openPaths = new Map<number, Set<string>>()
  const normPath = (p: string) => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p))
  ipcMain.on('doc:paths', (e, list: unknown) => {
    if (!Array.isArray(list)) return
    openPaths.set(e.sender.id, new Set(list.filter((x): x is string => typeof x === 'string' && x.length < 1024).slice(0, 200).map(normPath)))
  })
  /** 若別的視窗已開著這個檔案：把那個視窗拉到前面並回傳 true。 */
  ipcMain.handle('doc:focusIfOpen', (e, p: string) => {
    if (typeof p !== 'string' || !p) return false
    const key = normPath(p)
    for (const [id, set] of openPaths) {
      if (id === e.sender.id || !set.has(key)) continue
      const w = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && x.webContents.id === id)
      if (!w) {
        openPaths.delete(id)
        continue
      }
      if (w.isMinimized()) w.restore()
      w.show()
      w.focus()
      return true
    }
    return false
  })

  ipcMain.on('doc:dirty', (e, d: boolean) => {
    const w = BrowserWindow.fromWebContents(e.sender)
    const st = w && wstates.get(w)
    if (st) st.dirty = !!d
  })

  // 分頁拖出成新視窗（像 WPS）：內容經主程序轉交，新視窗啟動時領取
  ipcMain.handle('win:detach', (e, doc: InitialDoc, pos?: { x: number; y: number }) => {
    if (!doc || typeof doc.md !== 'string' || typeof doc.name !== 'string') return false
    const init: InitialDoc = { path: typeof doc.path === 'string' ? doc.path : null, name: doc.name.slice(0, 260), md: doc.md, saved: typeof doc.saved === 'string' ? doc.saved : doc.md }
    const from = BrowserWindow.fromWebContents(e.sender)
    const b = from?.getBounds()
    const at = pos && Number.isFinite(pos.x) && Number.isFinite(pos.y) ? { x: pos.x - 120, y: pos.y - 18 } : b ? { x: b.x + 40, y: b.y + 40 } : undefined
    createWindow({ initial: init, at })
    return true
  })
  // 分頁拖放：放在另一個視窗的分頁列上就併進去（像 WPS，可以拖來拖去）；放在空白處就開新視窗
  ipcMain.handle('win:dropTab', (e, doc: InitialDoc, pos: { x: number; y: number } | undefined, onlyTab: boolean) => {
    if (!doc || typeof doc.md !== 'string' || typeof doc.name !== 'string') return 'none'
    const init: InitialDoc = { path: typeof doc.path === 'string' ? doc.path : null, name: doc.name.slice(0, 260), md: doc.md, saved: typeof doc.saved === 'string' ? doc.saved : doc.md }
    const from = BrowserWindow.fromWebContents(e.sender)
    const okPos = pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)
    if (okPos) {
      const target = BrowserWindow.getAllWindows().find((w) => {
        if (w === from || w.isDestroyed() || !w.isVisible() || w.isMinimized() || !wstates.has(w)) return false
        const b = w.getBounds()
        return pos!.x >= b.x && pos!.x <= b.x + b.width && pos!.y >= b.y && pos!.y <= b.y + 120 // 標題列＋分頁列的範圍
      })
      if (target) {
        target.webContents.send('tab:adopt', init)
        target.show()
        target.focus()
        if (onlyTab && from) {
          const st = wstates.get(from)
          if (st) {
            st.dirty = false // 內容已經交給對方，這個視窗直接關掉
            st.forceClose = true
          }
          setImmediate(() => !from.isDestroyed() && from.close())
        }
        return 'moved'
      }
    }
    if (onlyTab) return 'none'
    const b = from?.getBounds()
    const at = okPos ? { x: pos!.x - 120, y: pos!.y - 18 } : b ? { x: b.x + 40, y: b.y + 40 } : undefined
    createWindow({ initial: init, at })
    return 'detached'
  })
  ipcMain.handle('app:initialDoc', (e) => {
    const d = pendingInitial.get(e.sender.id) ?? null
    pendingInitial.delete(e.sender.id)
    return d
  })
  /* 連結關係圖：獨立視窗。節點點擊後轉給開啟它的主視窗處理。 */
  const graphOwner = new Map<number, number>()
  ipcMain.handle('graph:window', (e, folder: string, current: string | null) => {
    const owner = BrowserWindow.fromWebContents(e.sender)
    const gw = new BrowserWindow({
      width: 980,
      height: 700,
      minWidth: 480,
      minHeight: 360,
      title: 'Flowiter 連結關係圖',
      autoHideMenuBar: true,
      show: false,
      webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: true, contextIsolation: true, spellcheck: false }
    })
    if (owner) graphOwner.set(gw.webContents.id, owner.webContents.id)
    gw.once('ready-to-show', () => gw.show())
    gw.on('closed', () => graphOwner.delete(gw.webContents.id))
    const hash = `graph=${encodeURIComponent(JSON.stringify({ folder, current }))}`
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    if (!app.isPackaged && devUrl) void gw.loadURL(`${devUrl}#${hash}`)
    else void gw.loadFile(join(__dirname, '../renderer/index.html'), { hash })
    return true
  })
  ipcMain.on('graph:open', (e, payload: { path?: string; ghost?: string }) => {
    const oid = graphOwner.get(e.sender.id)
    const ow = BrowserWindow.getAllWindows().find((w) => w.webContents.id === oid) ?? BrowserWindow.getAllWindows().find((w) => w.webContents.id !== e.sender.id)
    if (!ow || ow.isDestroyed()) return
    if (ow.isMinimized()) ow.restore()
    ow.focus()
    ow.webContents.send('graph:open', payload)
  })

  ipcMain.on('win:new', () => {
    createWindow()
  })

  let stickyPrev: { bounds: Electron.Rectangle; min: number[]; max: boolean } | null = null
  ipcMain.handle('window:sticky', (e, on: boolean) => {
    const w = BrowserWindow.fromWebContents(e.sender)
    if (!w) return
    if (on && !stickyPrev) {
      stickyPrev = { bounds: w.getBounds(), min: w.getMinimumSize(), max: w.isMaximized() }
      if (stickyPrev.max) w.unmaximize()
      w.setMinimumSize(300, 180)
      const b = w.getBounds()
      // 縮到右上角附近，不擋住主要內容
      w.setBounds({ x: b.x + Math.max(0, b.width - 420), y: b.y, width: 400, height: 560 }, true)
      w.setAlwaysOnTop(true, 'floating')
    } else if (!on && stickyPrev) {
      w.setAlwaysOnTop(false)
      w.setMinimumSize(stickyPrev.min[0], stickyPrev.min[1])
      w.setBounds(stickyPrev.bounds, true)
      if (stickyPrev.max) w.maximize()
      stickyPrev = null
    }
  })

  ipcMain.handle('window:materialSupport', () => MATERIAL)

  ipcMain.on('window:setMaterial', (e, o: { enabled: boolean; kind: 'acrylic' | 'mica' }) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return
    try {
      if (MATERIAL === 'vibrancy') win.setVibrancy(o.enabled ? 'under-window' : null)
      else if (MATERIAL === 'win') win.setBackgroundMaterial(o.enabled ? o.kind : 'none')
    } catch {
      /* 舊版系統不支援時忽略 */
    }
  })

  ipcMain.on(
    'chrome:set',
    (
      e,
      c: { color: string; symbolColor: string; themeSource?: 'system' | 'light' | 'dark' }
    ) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return
    // 讓系統材質的明暗與 App 主題一致（跟隨系統時還原為 system）
    if (c.themeSource) nativeTheme.themeSource = c.themeSource
    lastChrome = { color: c.color, symbolColor: c.symbolColor }
    win.setBackgroundColor(c.color)
    if (!isMac) {
      try {
        win.setTitleBarOverlay({ color: c.color, symbolColor: c.symbolColor, height: 34 })
      } catch {
        /* 部分平台不支援 */
      }
    }
    }
  )

  ipcMain.on('win:fullscreen', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    win?.setFullScreen(!win.isFullScreen())
  })
  // 頁邊便條：存在文件旁的 .inkwell/notes.json，不碰 .md 本身
  const notesFile = (p: string) => join(dirname(p), '.inkwell', 'notes.json')
  ipcMain.handle('notes:read', (_e, p: string) => readSidecar(notesFile(p)))
  ipcMain.handle('notes:write', async (_e, p: string, json: string) => {
    if (typeof json !== 'string' || json.length > 2_000_000) return false
    return writeSidecar(notesFile(p), json)
  })
  // 參考資料抽屜：同樣放在文件旁的 .inkwell/refs.json
  const refsFile = (p: string) => join(dirname(p), '.inkwell', 'refs.json')
  ipcMain.handle('refs:read', (_e, p: string) => readSidecar(refsFile(p)))
  ipcMain.handle('refs:write', async (_e, p: string, json: string) => {
    if (typeof json !== 'string' || json.length > 4_000_000) return false
    return writeSidecar(refsFile(p), json)
  })
  // 語音便籤：索引 voice.json，音檔 media/<id>.webm（id 嚴格驗證，不能跳出 media 資料夾）
  const voiceFile = (p: string) => join(dirname(p), '.inkwell', 'voice.json')
  const voiceAudio = (p: string, id: string) => join(dirname(p), '.inkwell', 'media', `${id}.webm`)
  const okVoiceId = (id: unknown): id is string => typeof id === 'string' && /^[a-z0-9]{6,32}$/.test(id)
  ipcMain.handle('voice:read', (_e, p: string) => readSidecar(voiceFile(p)))
  ipcMain.handle('voice:write', async (_e, p: string, json: string) => {
    if (typeof json !== 'string' || json.length > 4_000_000) return false
    return writeSidecar(voiceFile(p), json)
  })
  ipcMain.handle('voice:save', async (_e, p: string, id: string, data: ArrayBuffer) => {
    if (!okVoiceId(id) || !(data instanceof ArrayBuffer) || data.byteLength === 0 || data.byteLength > 20_000_000) return false
    try {
      const f = voiceAudio(p, id)
      await fs.mkdir(dirname(f), { recursive: true })
      await fs.writeFile(f, Buffer.from(data), { flag: 'wx' }) // 不覆蓋既有音檔
      return true
    } catch {
      return false
    }
  })
  ipcMain.handle('voice:load', async (_e, p: string, id: string) => {
    if (!okVoiceId(id)) return null
    try {
      const b = await fs.readFile(voiceAudio(p, id))
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
    } catch {
      return null
    }
  })
  // 語音轉文字：把音檔送到使用者自己設定的 OpenAI 相容「/audio/transcriptions」服務（只要中文）。金鑰不寫進日誌。
  ipcMain.handle('voice:transcribe', async (_e, p: string, id: string, cfg: { baseUrl: string; apiKey: string; model: string }) => {
    if (!okVoiceId(id)) return { error: '無效的語音編號' }
    if (!cfg || typeof cfg.baseUrl !== 'string' || !/^https?:\/\//i.test(cfg.baseUrl)) return { error: '請先在設定裡配置支援語音轉文字的服務網址' }
    const model = typeof cfg.model === 'string' ? cfg.model.trim().slice(0, 120) : ''
    if (!model) return { error: '請先填語音轉文字的模型名稱' }
    let audio: Buffer
    try {
      audio = await fs.readFile(voiceAudio(p, id))
    } catch {
      return { error: '找不到音檔' }
    }
    let url = cfg.baseUrl.trim().replace(/\/+$/, '')
    if (!/\/audio\/transcriptions$/i.test(url)) url += '/audio/transcriptions'
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(audio)], { type: 'audio/webm' }), `${id}.webm`)
    form.append('model', model)
    form.append('language', 'zh')
    form.append('response_format', 'json')
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), 120_000)
    try {
      const res = await fetch(url, { method: 'POST', headers: cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}, body: form, signal: ctl.signal })
      const raw = await res.text()
      if (!res.ok) return { error: `服務回應 ${res.status}：${raw.slice(0, 160)}` }
      let text = ''
      try {
        text = String((JSON.parse(raw) as { text?: unknown }).text ?? '')
      } catch {
        text = raw
      }
      text = text.trim()
      return text ? { text: text.slice(0, 20000) } : { error: '沒有辨識出文字' }
    } catch (err) {
      return { error: ctl.signal.aborted ? '轉文字逾時' : `連線失敗：${String((err as Error).message ?? err).slice(0, 120)}` }
    } finally {
      clearTimeout(timer)
    }
  })
  ipcMain.handle('voice:delete', async (_e, p: string, id: string) => {
    if (!okVoiceId(id)) return false
    try {
      await fs.unlink(voiceAudio(p, id))
      return true
    } catch {
      return false
    }
  })
  // 段落上鎖清單：.inkwell/locks.json
  const locksFile = (p: string) => join(dirname(p), '.inkwell', 'locks.json')
  ipcMain.handle('locks:read', (_e, p: string) => readSidecar(locksFile(p)))
  ipcMain.handle('locks:write', async (_e, p: string, json: string) => {
    if (typeof json !== 'string' || json.length > 2_000_000) return false
    return writeSidecar(locksFile(p), json)
  })
  ipcMain.on('win:edit', (e, role: string) => {
    const w = e.sender
    if (role === 'cut') w.cut()
    else if (role === 'copy') w.copy()
    else if (role === 'paste') w.paste()
    else if (role === 'selectAll') w.selectAll()
  })
  ipcMain.on('win:close', (e) => BrowserWindow.fromWebContents(e.sender)?.close())
  // 用主程序的原生對話框取代 window.confirm：Electron 的 window.confirm 關閉後常讓輸入框失去焦點、無法編輯
  ipcMain.handle('dialog:confirm', async (e, o: { message: string; detail?: string; ok?: string; cancel?: string }) => {
    const w = BrowserWindow.fromWebContents(e.sender)
    const opts = { type: 'question' as const, buttons: [String(o.ok || '確定'), String(o.cancel || '取消')], defaultId: 0, cancelId: 1, message: String(o.message ?? '').slice(0, 400), detail: o.detail ? String(o.detail).slice(0, 1600) : undefined }
    const r = w ? await dialog.showMessageBox(w, opts) : await dialog.showMessageBox(opts)
    w?.webContents.focus()
    return r.response === 0
  })
  ipcMain.handle('native:run', (_e, req) => runNative(req))
  ipcMain.on('native:stop', (_e, id: string) => stopNative(String(id)))
  ipcMain.on('win:splash', (e, on: boolean) => {
    const w = BrowserWindow.fromWebContents(e.sender)
    if (!w) return
    w.setMinimizable(!on)
    w.setClosable(!on)
    if (isMac) w.setWindowButtonVisibility(!on)
    else {
      try {
        // 歡迎畫面期間把視窗按鈕畫成透明；結束後還原成目前主題的顏色
        w.setTitleBarOverlay(on ? { color: '#00000000', symbolColor: '#00000000', height: 34 } : { color: lastChrome?.color ?? '#00000000', symbolColor: lastChrome?.symbolColor ?? '#26241f', height: 34 })
      } catch {
        /* 部分平台不支援 */
      }
    }
  })
  ipcMain.on('win:forceClose', (e) => {
    const w = BrowserWindow.fromWebContents(e.sender)
    const st = w && wstates.get(w)
    if (st) st.forceClose = true
    w?.close()
  })
  ipcMain.on('shell:external', (_e, url: string) => openExternalSafe(url))
  ipcMain.on('shell:reveal', (_e, p: string) => shell.showItemInFolder(p))
}

/* ---------- 單一實例：已經開著時，雙擊 .md 直接在現有視窗開成分頁 ---------- */
const gotLock = app.requestSingleInstanceLock()
/** 已載入完成的視窗直接推送；還在載入的先排隊，等它的前端來領 */
const queuedExternal = new Map<number, string[]>()
const earlyOpen: string[] = [] // macOS 在 app ready 之前就收到的 open-file

function deliverExternal(file: string): void {
  let w = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().find((x) => !x.isDestroyed()) ?? null
  if (!w) w = createWindow()
  if (w.isMinimized()) w.restore()
  w.show()
  w.focus()
  const wc = w.webContents
  if (wc.isLoading()) queuedExternal.set(wc.id, [...(queuedExternal.get(wc.id) ?? []), file])
  else wc.send('app:external', file)
}

if (gotLock) {
  app.on('second-instance', (_e, argv, cwd) => {
    for (const a of argv) {
      if (a.startsWith('-') || !MD_RE.test(a)) continue
      const p = resolve(cwd || process.cwd(), a)
      if (existsSync(p)) deliverExternal(p)
    }
    // 沒帶檔案（例如又點了一次捷徑）：只把視窗拉到前面
    const w = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed())
    if (w) {
      if (w.isMinimized()) w.restore()
      w.show()
      w.focus()
    }
  })
  app.on('open-file', (e, p) => {
    e.preventDefault()
    if (app.isReady()) deliverExternal(p)
    else earlyOpen.push(p)
  })
} else {
  app.quit() // 第二個實例：把任務交給第一個之後立刻結束，不再啟動整套介面
}

app.whenReady().then(() => {
  if (!gotLock) return
  setupInbox()
  setupAmbient()
  setupMusicLib()
  setupGitSync()
  setupLinkGraph()
  setupDataTools()
  setupUpdater(() => {
    // 有未儲存內容時先確認，避免重啟更新把更改丟掉
    if (anyDirty()) {
      const w = BrowserWindow.getAllWindows()[0]
      const r = dialog.showMessageBoxSync(w, { type: 'warning', buttons: ['取消（我先儲存）', '不儲存並更新'], defaultId: 0, cancelId: 0, message: '有尚未儲存的更改', detail: '重啟更新會捨棄這些更改。' })
      if (r !== 1) return false
    }
    for (const st of wstates.values()) st.forceClose = true // 略過關閉視窗時的詢問，交給安裝程式收尾
    return true
  })
  protocol.handle('inkwell', (req) => {
    try {
      const u = new URL(req.url)
      const p = decodeURIComponent(u.pathname.slice(1))
      if (!IMG_MIME[extname(p).toLowerCase()]) return new Response('Forbidden', { status: 403 })
      return net.fetch(pathToFileURL(p).toString())
    } catch {
      return new Response('Bad Request', { status: 400 })
    }
  })
  registerIpc()
  buildMenu()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (!isMac) app.quit()
})
