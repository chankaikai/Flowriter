/**
 * Tauri 版的 `window.api`（遷移中）。
 *
 * Electron 版由 preload 注入 `window.api`；在 Tauri 裡沒有 preload，這裡用 `invoke` 補上同樣形狀的物件，
 * 前端其他程式碼完全不用改。已經遷移的（檔案系統那一組）走 Rust；還沒遷移的方法一律安全地回傳「沒有結果」
 * （null／false／空陣列），並在主控台記一行，方便看到還缺哪些。遷移進度見 docs/rust-migration.md。
 */
import type { InkwellApi } from '../../../shared/types'
import type { UpdateStatus } from '../../../shared/update'
import { installWindowChrome } from './windowChrome'

type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>

function getInvoke(): Invoke | null {
  const i = (window as unknown as { __TAURI_INTERNALS__?: { invoke?: Invoke } }).__TAURI_INTERNALS__?.invoke
  return i ?? null
}

export function isTauri(): boolean {
  return getInvoke() !== null
}

/** 還沒遷移的方法：名稱 → 安全預設值 */
const PENDING_DEFAULT = (name: string): unknown => {
  if (/^(on[A-Z])/.test(name)) return () => () => {} // 事件訂閱：回傳取消函式
  if (/^update(Status|Check|Download)$/.test(name)) return { state: 'idle' } // 介面會直接讀 .state，不能是 null
  return null
}

/** 訂閱後端用 `emit` 發來的事件（不依賴 @tauri-apps/api：直接呼叫事件外掛的內部指令）。回傳取消訂閱函式 */
function listen<T>(event: string, cb: (payload: T) => void): () => void {
  const ti = (window as unknown as { __TAURI_INTERNALS__: { invoke: Invoke; metadata?: { currentWindow?: { label?: string } }; transformCallback: (f: (e: { payload: T }) => void) => number; unregisterCallback?: (id: number) => void } }).__TAURI_INTERNALS__
  // 後端用 emit_to(視窗 label) 定向發送，所以只訂閱「本視窗」的事件，避免多視窗時互相收到
  const label = ti.metadata?.currentWindow?.label
  const target = label ? { kind: 'WebviewWindow', label } : { kind: 'Any' }
  const handler = ti.transformCallback((e) => cb(e.payload))
  let eventId: number | null = null
  let cancelled = false
  void ti.invoke<number>('plugin:event|listen', { event, target, handler }).then((id) => {
    if (cancelled) void ti.invoke('plugin:event|unlisten', { event, eventId: id })
    else eventId = id
  })
  return () => {
    cancelled = true
    if (eventId !== null) void ti.invoke('plugin:event|unlisten', { event, eventId })
    ti.unregisterCallback?.(handler)
  }
}

export function createTauriApi(): InkwellApi {
  const invoke = getInvoke()!
  const implemented: Partial<InkwellApi> = {
    platform: /Mac/i.test(navigator.platform) ? 'darwin' : /Win/i.test(navigator.platform) ? 'win32' : 'linux',
    openFile: () => invoke('file_open'),
    readFile: (path) => invoke('file_read', { path }),
    saveFile: (path, content) => invoke('file_save', { path, content }),
    saveFileAs: (suggested, content) => invoke('file_save_as', { suggested, content }),
    openFolder: () => invoke('folder_open'),
    readDir: (path) => invoke('dir_read', { path }),
    statFile: (path) => invoke('file_stat', { path }),
    createFile: (dir, name) => invoke('file_create', { dir, name }),
    createBundle: (dir, name) => invoke('file_create_bundle', { dir, name }),
    createFolder: (dir, name) => invoke('folder_create', { dir, name }),
    renamePath: (path, newName) => invoke('path_rename', { path, newName }),
    trashPath: (path) => invoke('path_trash', { path }),
    removePath: (path) => invoke('path_remove', { path }),
    movePath: (path, destDir) => invoke('path_move', { path, destDir }),
    copyPath: (path, destDir) => invoke('path_copy', { path, destDir }),
    mergeDocs: (dir, name, paths) => invoke('docs_merge', { dir, name, paths }),
    listAll: (root) => invoke('folder_list_all', { root }),
    searchFolder: (root, query) => invoke('folder_search', { root, query }),
    askFolder: (root, question) => invoke('folder_ask', { root, question }),
    collabHost: (name, md) => invoke('collab_host', { name, md }),
    collabJoin: (name, addr, code) => invoke('collab_join', { name, addr, code }),
    collabPush: (md, block) => invoke('collab_push', { md, block }),
    collabPresence: (block) => invoke('collab_presence', { block }),
    collabStop: () => invoke('collab_stop'),
    onCollab: (cb) => listen('collab:event', cb),
    saveImage: (docPath, fileName, data) =>
      invoke('image_save', { docPath, fileName, data: Array.from(new Uint8Array(data as ArrayBuffer)) }),
    readDataUrl: (path) => invoke('file_data_url', { path }),
    historySave: (path, content, opts) => invoke('history_save', { path, content, opts: opts ?? null }),
    historyDelete: (path, tss) => invoke('history_delete', { path, tss }),
    historyClear: (path) => invoke('history_clear', { path }),
    historyDismissed: (path) => invoke('history_dismissed', { path }),
    historyDismiss: (path, keys) => invoke('history_dismiss', { path, keys }),
    historyList: (path) => invoke('history_list', { path }),
    historyRead: (path, ts) => invoke('history_read', { path, ts }),
    historyMilestone: (path, content, tag) => invoke('history_milestone', { path, content, tag }),
    historyReadAll: (path, limit) => invoke('history_read_all', { path, limit }),
    historyIndex: () => invoke('history_index'),
    historyReadKey: (key, ts) => invoke('history_read_key', { key, ts }),
    dataBackup: (local) => invoke('data_backup', { local }),
    dataRestore: () => invoke('data_restore'),
    dataLocation: () => invoke('data_location'),
    dataMoveDir: () => invoke('data_move_dir'),
    appRelaunch: () => invoke('data_relaunch'),
    gitStatus: (dir) => invoke('git_status', { dir }),
    gitInit: (dir) => invoke('git_init', { dir }),
    gitRemote: (root, url) => invoke('git_remote', { root, url }),
    gitPull: (root) => invoke('git_pull', { root }),
    gitSync: (root, message, onlyDocs) => invoke('git_sync', { root, message, onlyDocs }),
    musicState: () => invoke('music_state'),
    musicSetDir: () => invoke('music_set_dir'),
    musicImport: () => invoke('music_import'),
    musicScan: () => invoke('music_scan'),
    musicFetchPlaylist: (source, input) => invoke('music_fetch_playlist', { source, input }),
    musicRead: (id) => invoke<ArrayBuffer>('music_read', { id }).then((b) => new Uint8Array(b), () => null),
    musicSavePlaylists: (playlists) => invoke('music_save_playlists', { playlists }),
    musicRemoveTrack: (id) => invoke('music_remove_track', { id }),
    musicCover: () => invoke('music_cover'),
    musicCoverData: (rel) => invoke('music_cover_data', { rel }),
    ambientList: () => invoke('ambient_list'),
    ambientRead: (kind) => invoke<ArrayBuffer>('ambient_read', { kind }).then((b) => new Uint8Array(b), () => null),
    ambientImport: (kind) => invoke('ambient_import', { kind }),
    ambientRemove: (kind) => invoke('ambient_remove', { kind }),
    inboxSetup: (enabled) => invoke('inbox_setup', { enabled }),
    inboxShow: () => invoke('inbox_show'),
    inboxPath: () => invoke('inbox_path'),
    inboxAppend: (text) => invoke('inbox_append', { text }),
    inboxClose: () => void invoke('inbox_close'),
    graphBuild: (folder) => invoke('graph_build', { folder }),
    exportFile: (o) => invoke('export_save', { name: o.name, ext: o.ext, filterName: o.filterName, data: typeof o.data === 'string' ? o.data : Array.from(o.data) }),
    sqlQuery: (tables, query) => invoke('sql_query', { tables, query }),
    sheetFetch: (source) => invoke('sheet_fetch', { source }),
    sheetPickPath: () => invoke('sheet_pick_path'),
    sheetImport: (path) => invoke('sheet_import', { path: path ?? null }),
    sheetExport: (suggested, grid) => invoke('sheet_export', { suggested, grid }),
    exportPdf: (o) => invoke('export_pdf', { name: o.name, html: o.html, header: o.header, footer: o.footer, dir: o.dir }),
    exportPrint: (o) => invoke<{ ok: boolean; reason: string }>('export_print', { html: o.html }).catch((e) => ({ ok: false, reason: String(e) })),
    exportImage: (o) => invoke('export_image', { name: o.name, html: o.html, width: o.width, dir: o.dir }),
    exportWrite: (dir, name, ext, data) => invoke('export_write', { dir, name, ext, data: data instanceof Uint8Array ? Array.from(data) : data }),
    exportCards: (o) => invoke('export_cards', { name: o.name, cards: o.cards, width: o.width, height: o.height, mode: o.mode }),
    captureRegion: (r) => invoke<ArrayBuffer>('clip_capture', r).then((b) => (b && b.byteLength ? b : null)).catch(() => null),
    copyRegionImage: (r) => invoke<boolean>('clip_region', r).catch(() => false),
    clipboardPng: (data) => invoke<boolean>('clip_png', { data: Array.from(new Uint8Array(data)) }).catch(() => false),
    clipWatch: (on) => invoke<boolean>('clip_watch', { on }).catch(() => false),
    onClip: (cb) => listen('clip', cb),
    nativeRun: (req) => invoke('native_run', { id: req.id, lang: req.lang, code: req.code, source: req.source }),
    toolchainStatus: () => invoke('toolchain_status'),
    toolchainInstall: (id) => invoke('toolchain_install', { id }),
    toolchainRemove: (id) => invoke('toolchain_remove', { id }),
    toolchainDir: () => invoke('toolchain_dir'),
    onToolchainProgress: (cb) => listen('toolchain:progress', cb),
    nativeStop: (id) => void invoke('native_stop', { id }),
    cacheSize: () => invoke('cache_size'),
    cacheClear: () => invoke('cache_clear'),
    // 自動更新（GitHub Releases）
    updateStatus: () => invoke<UpdateStatus>('update_status').catch(() => ({ state: 'idle' }) as UpdateStatus),
    updateCheck: () => invoke<UpdateStatus>('update_check').catch(() => ({ state: 'idle' }) as UpdateStatus),
    updateDownload: () => invoke<UpdateStatus>('update_download').catch(() => ({ state: 'idle' }) as UpdateStatus),
    updateInstall: () => void invoke('update_install'),
    onUpdate: (cb) => listen('update:status', cb),
    // 多視窗
    newWindow: () => void invoke('win_new'),
    detachTab: (doc, pos) => invoke('win_detach', { doc, pos: pos ?? null }),
    dropTab: (doc, pos, onlyTab) => invoke('win_drop_tab', { doc, pos: pos ?? null, onlyTab }),
    onTabAdopt: (cb) => listen('tab:adopt', cb),
    getInitialDoc: () => invoke('app_initial_doc'),
    takeExternalOpen: () => invoke('app_take_external'),
    onExternalOpen: (cb) => listen<string>('app:external', cb),
    getLaunchFile: () => invoke('app_launch_file'),
    reportPaths: (list) => void invoke('doc_paths', { list }),
    focusIfOpen: (path) => invoke('doc_focus_if_open', { path }),
    graphWindow: (folder, current) => invoke('graph_window', { folder, current }),
    graphOpen: (payload) => void invoke('graph_open', { payload }),
    onGraphOpen: (cb) => listen('graph:open', cb),
    // 視窗與系統
    appVersion: () => invoke('app_version'),
    deviceId: () => invoke<string>('device_id').catch(() => ''),
    ask3: (o) => invoke<'yes' | 'no' | 'cancel'>('dialog_ask3', o).catch(() => 'cancel' as const),
    confirm: (o) => invoke('dialog_confirm', { message: o.message, detail: o.detail ?? null, ok: o.ok ?? null, cancel: o.cancel ?? null }),
    forceClose: () => void invoke('win_force_close'),
    closeWindow: () => void invoke('win_close'),
    setDirty: (d) => void invoke('doc_dirty', { dirty: d }),
    setUiLang: (lang) => void invoke('set_ui_lang', { lang }),
    setAppIcon: (pngB64) => invoke('set_app_icon', { pngB64 }),
    setFileIcon: (pngB64) => invoke('set_file_icon', { pngB64 }),
    setSticky: (on) => invoke('window_sticky', { on }),
    setSplash: (on) => void invoke('win_splash', { on }),
    toggleFullscreen: () => void invoke('win_fullscreen'),
    onFullscreenState: (cb) => listen<boolean>('win:fullscreen-state', cb),
    onMenu: (cb) => listen<string>('menu', cb),
    openExternal: (url) => void invoke('shell_external', { url }),
    reveal: (path) => void invoke('shell_reveal', { path }),
    getMaterialSupport: () => invoke('material_support'),
    setMaterial: (o) => void invoke('window_set_material', { enabled: o.enabled, kind: o.kind }),
    setChrome: (c) => void invoke('chrome_set', { color: c.color, themeSource: c.themeSource ?? null }),
    editRole: (role) => {
      if (role === 'paste') void navigator.clipboard.readText().then((t) => document.execCommand('insertText', false, t))
      else document.execCommand(role)
    },
    capsuleCreate: (title, text, unlockAt) => invoke('capsule_create', { title, text, unlockAt }),
    capsuleList: () => invoke('capsule_list'),
    capsuleOpen: (id) => invoke('capsule_open', { id }),
    capsuleDelete: (id) => invoke('capsule_delete', { id }),
    drawerRead: () => invoke('drawer_read'),
    drawerWrite: (blob) => invoke('drawer_write', { blob }),
    notesRead: (docPath) => invoke('notes_read', { docPath }),
    notesWrite: (docPath, json) => invoke('notes_write', { docPath, json }),
    refsRead: (docPath) => invoke('refs_read', { docPath }),
    refsWrite: (docPath, json) => invoke('refs_write', { docPath, json }),
    sealRead: (docPath) => invoke('seal_read', { docPath }),
    sealWrite: (docPath, json) => invoke('seal_write', { docPath, json }),
    replayRead: (docPath) => invoke('replay_read', { docPath }),
    replayWrite: (docPath, json) => invoke('replay_write', { docPath, json }),
    locksRead: (docPath) => invoke('locks_read', { docPath }),
    locksWrite: (docPath, json) => invoke('locks_write', { docPath, json }),
    voiceRead: (docPath) => invoke('voice_read', { docPath }),
    voiceWrite: (docPath, json) => invoke('voice_write', { docPath, json }),
    voiceSave: (docPath, id, data) => invoke('voice_save', { docPath, id, data: Array.from(new Uint8Array(data)) }),
    voiceLoad: async (docPath, id) => {
      const arr = await invoke<number[] | null>('voice_load', { docPath, id })
      return arr ? new Uint8Array(arr).buffer : null
    },
    voiceDelete: (docPath, id) => invoke('voice_delete', { docPath, id }),
    voiceTranscribe: (docPath, id, cfg) => invoke('voice_transcribe', { docPath, id, cfg }),
    aiRewrite: (req) => invoke('ai_rewrite', { req }),
    aiTest: (req) => invoke('ai_test', { req }),
    aiBalance: (req) => invoke('ai_balance', { req }),
    imageHostUpload: (o) => invoke('imagehost_upload', { o: { cfg: o.cfg, name: o.name, data: Array.from(new Uint8Array(o.data)) } })
  }
  const warned = new Set<string>()
  return new Proxy(implemented as InkwellApi, {
    get(target, prop: string) {
      if (prop in target) return (target as unknown as Record<string, unknown>)[prop]
      const fallback = PENDING_DEFAULT(prop)
      return typeof fallback === 'function'
        ? fallback
        : async () => {
            if (!warned.has(prop)) {
              warned.add(prop)
              console.warn(`[tauri] api.${prop} 尚未遷移到 Rust，回傳空結果`)
            }
            return fallback
          }
    }
  })
}

/** 在沒有 preload 的環境（Tauri）裡補上 window.api；Electron 裡什麼都不做。 */
export function installTauriApi(): void {
  const w = window as unknown as { api?: InkwellApi }
  if (!w.api && isTauri()) {
    w.api = createTauriApi()
    installWindowChrome(getInvoke()!, w.api.platform)
  }
}
