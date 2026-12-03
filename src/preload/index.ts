import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { InkwellApi } from '../shared/types'

const inv = <T>(channel: string, ...args: unknown[]) =>
  ipcRenderer.invoke(channel, ...args) as Promise<T>

const api: InkwellApi = {
  platform: process.platform,
  dataBackup: (local) => inv('data:backup', local),
  dataRestore: () => inv('data:restore'),
  cacheSize: () => inv('cache:size'),
  dataLocation: () => inv('data:location'),
  dataMoveDir: () => inv('data:moveDir'),
  appRelaunch: () => inv('data:relaunch'),
  cacheClear: () => inv('cache:clear'),
  openFile: () => inv('file:open'),
  readFile: (p) => inv('file:read', p),
  saveFile: (p, c) => inv('file:save', p, c),
  saveFileAs: (s, c) => inv('file:saveAs', s, c),
  openFolder: () => inv('folder:open'),
  readDir: (p) => inv('dir:read', p),
  statFile: (p) => inv('file:stat', p),
  createFile: (d, n) => inv('file:create', d, n),
  renamePath: (p, n) => inv('path:rename', p, n),
  trashPath: (p) => inv('path:trash', p),
  listAll: (r) => inv('folder:listAll', r),
  searchFolder: (r, q) => inv('folder:search', r, q),
  askFolder: () => Promise.resolve([]),
  collabHost: () => Promise.reject(new Error('此版本不支援協作')),
  collabJoin: () => Promise.reject(new Error('此版本不支援協作')),
  collabPush: () => Promise.resolve(),
  collabPresence: () => Promise.resolve(),
  collabStop: () => Promise.resolve(),
  onCollab: () => () => undefined,
  saveImage: (d, n, data) => inv('image:save', d, n, data),
  graphBuild: (f) => inv('graph:build', f),
  gitStatus: (d) => inv('git:status', d),
  gitInit: (d) => inv('git:init', d),
  gitRemote: (r, u) => inv('git:remote', r, u),
  gitPull: (r) => inv('git:pull', r),
  gitSync: (r, m, o) => inv('git:sync', r, m, o),
  imageHostUpload: (o) => inv('imagehost:upload', o),
  readDataUrl: (p) => inv('file:dataUrl', p),
  exportFile: (o) => inv('export:save', o),
  exportPdf: (o) => inv('export:pdf', o),
  exportPrint: (o) => inv('export:print', o),
  getLaunchFile: () => inv('app:launchFile'),
  takeExternalOpen: () => inv('app:takeExternal'),
  onExternalOpen: (cb) => {
    const handler = (_e: unknown, p: string) => cb(p)
    ipcRenderer.on('app:external', handler)
    return () => ipcRenderer.removeListener('app:external', handler)
  },
  getInitialDoc: () => inv('app:initialDoc'),
  detachTab: (d, pos) => inv('win:detach', d, pos),
  dropTab: (d, pos, onlyTab) => inv('win:dropTab', d, pos, onlyTab),
  onTabAdopt: (cb) => {
    const handler = (_e: unknown, d: { path: string | null; name: string; md: string; saved: string }) => cb(d)
    ipcRenderer.on('tab:adopt', handler)
    return () => ipcRenderer.removeListener('tab:adopt', handler)
  },
  newWindow: () => ipcRenderer.send('win:new'),
  pathForFile: (f) => webUtils.getPathForFile(f),
  setSticky: (on) => inv('window:sticky', on),
  setDirty: (d) => ipcRenderer.send('doc:dirty', d),
  nativeRun: (r) => inv('native:run', r),
  nativeStop: (id) => ipcRenderer.send('native:stop', id),
  ambientList: () => inv('ambient:list'),
  ambientRead: (k) => inv('ambient:read', k),
  ambientImport: (k) => inv('ambient:import', k),
  ambientRemove: (k) => inv('ambient:remove', k),
  musicState: () => inv('music:state'),
  musicSetDir: () => inv('music:setDir'),
  musicImport: () => inv('music:import'),
  musicScan: () => inv('music:scan'),
  musicRead: (id) => inv('music:read', id),
  musicSavePlaylists: (p) => inv('music:savePlaylists', p),
  musicRemoveTrack: (id) => inv('music:removeTrack', id),
  musicCover: () => inv('music:cover'),
  musicCoverData: (r) => inv('music:coverData', r),
  setSplash: (on) => ipcRenderer.send('win:splash', on),
  appVersion: () => inv('app:version'),
  updateStatus: () => inv('update:status'),
  updateCheck: () => inv('update:check'),
  updateDownload: () => inv('update:download'),
  updateInstall: () => ipcRenderer.send('update:install'),
  onUpdate: (cb) => {
    const handler = (_e: unknown, s: import('../shared/update').UpdateStatus) => cb(s)
    ipcRenderer.on('update:status', handler)
    return () => ipcRenderer.removeListener('update:status', handler)
  },
  confirm: (o) => inv('dialog:confirm', o),
  forceClose: () => ipcRenderer.send('win:forceClose'),
  setChrome: (c) => ipcRenderer.send('chrome:set', c),
  getMaterialSupport: () => inv('window:materialSupport'),
  setMaterial: (o) => ipcRenderer.send('window:setMaterial', o),
  toggleFullscreen: () => ipcRenderer.send('win:fullscreen'),
  onFullscreenState: (cb) => {
    const h = (_e: unknown, v: boolean) => cb(!!v)
    ipcRenderer.on('win:fullscreen-state', h)
    return () => ipcRenderer.removeListener('win:fullscreen-state', h)
  },
  notesRead: (p) => inv('notes:read', p),
  notesWrite: (p, j) => inv('notes:write', p, j),
  inboxSetup: (on) => inv('inbox:setup', on),
  inboxShow: () => inv('inbox:show'),
  inboxPath: () => inv('inbox:path'),
  inboxAppend: (t) => inv('inbox:append', t),
  inboxClose: () => ipcRenderer.send('inbox:close'),
  refsRead: (p) => inv('refs:read', p),
  refsWrite: (p, j) => inv('refs:write', p, j),
  sealRead: (p) => inv('seal:read', p),
  sealWrite: (p, j) => inv('seal:write', p, j),
  replayRead: (p) => inv('replay:read', p),
  replayWrite: (p, j) => inv('replay:write', p, j),
  captureRegion: (r) => inv('clip:capture', r),
  clipboardPng: (d) => inv('clip:png', d),
  reportPaths: (list) => ipcRenderer.send('doc:paths', list),
  focusIfOpen: (p) => inv('doc:focusIfOpen', p),
  voiceRead: (p) => inv('voice:read', p),
  voiceWrite: (p, j) => inv('voice:write', p, j),
  voiceSave: (p, id, d) => inv('voice:save', p, id, d),
  voiceLoad: (p, id) => inv('voice:load', p, id),
  voiceTranscribe: (p, id, cfg) => inv('voice:transcribe', p, id, cfg),
  voiceDelete: (p, id) => inv('voice:delete', p, id),
  locksRead: (p) => inv('locks:read', p),
  locksWrite: (p, j) => inv('locks:write', p, j),
  editRole: (r) => ipcRenderer.send('win:edit', r),
  closeWindow: () => ipcRenderer.send('win:close'),
  openExternal: (u) => ipcRenderer.send('shell:external', u),
  reveal: (p) => ipcRenderer.send('shell:reveal', p),
  historySave: (p, c, o) => inv('history:save', p, c, o),
  graphWindow: (f, c) => inv('graph:window', f, c),
  graphOpen: (p) => ipcRenderer.send('graph:open', p),
  onGraphOpen: (cb) => {
    const h = (_e: unknown, p: { path?: string; ghost?: string }) => cb(p)
    ipcRenderer.on('graph:open', h)
    return () => ipcRenderer.removeListener('graph:open', h)
  },
  historyDelete: (p, t) => inv('history:delete', p, t),
  historyClear: (p) => inv('history:clear', p),
  historyDismissed: (p) => inv('history:dismissed', p),
  historyDismiss: (p, k) => inv('history:dismiss', p, k),
  historyList: (p) => inv('history:list', p),
  historyRead: (p, t) => inv('history:read', p, t),
  historyMilestone: (p, c, t) => inv('history:milestone', p, c, t),
  historyReadAll: (p, n) => inv('history:readAll', p, n),
  historyIndex: () => inv('history:index'),
  historyReadKey: (k, t) => inv('history:readKey', k, t),
  capsuleCreate: (t, x, u) => inv('capsule:create', t, x, u),
  capsuleList: () => inv('capsule:list'),
  capsuleOpen: (id) => inv('capsule:open', id),
  capsuleDelete: (id) => inv('capsule:delete', id),
  drawerRead: () => inv('drawer:read'),
  drawerWrite: (b) => inv('drawer:write', b),
  aiRewrite: (r) => inv('ai:rewrite', r),
  aiTest: (r) => inv('ai:test', r),
  aiBalance: (r) => inv('ai:balance', r),
  exportImage: (o) => inv('export:image', o),
  copyRegionImage: (r) => inv('clip:region', r),
  exportCards: (o) => inv('export:cards', o),
  clipWatch: (on) => inv('clip:watch', on),
  onClip: (cb) => {
    const handler = (_e: unknown, text: string) => cb(text)
    ipcRenderer.on('clip', handler)
    return () => ipcRenderer.removeListener('clip', handler)
  },
  onMenu: (cb) => {
    const handler = (_e: unknown, action: string) => cb(action)
    ipcRenderer.on('menu', handler)
    return () => ipcRenderer.removeListener('menu', handler)
  }
}

contextBridge.exposeInMainWorld('api', api)
