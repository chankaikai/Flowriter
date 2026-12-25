// 公告與功能開關的軟體端：定時拉取 → 驗簽解密 → 本機快取 → 已讀記錄。
import { getLang } from '@/lib/i18n'
import { activeNotices, cmdOff, offSwitches, open, pickText, type FeatureSwitch, type Notice, type Payload, type ThemeEntry } from './core'
import { APP_KEY_B64, DEFAULT_SOURCES, PUBLIC_JWK } from './keys'

const K_ENV = 'fw.ann.env'
const K_SEQ = 'fw.ann.seq'
const K_READ = 'fw.ann.read'
const K_SRC = 'fw.ann.sources'
const K_OFF = 'fw.ann.off'
/** 這台裝置的固定隨機編號（只存在本機，不上傳）：灰度發布靠它決定誰先看到。 */
export function getDeviceId(): string {
  let d = ls.get('fw.did')
  if (!d || d.length < 12) {
    d = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('')
    ls.set('fw.did', d)
  }
  return d
}
const REFRESH_MS = 4 * 3600_000

const ls = {
  get: (k: string): string | null => {
    try {
      return localStorage.getItem(k)
    } catch {
      return null
    }
  },
  set: (k: string, v: string): void => {
    try {
      localStorage.setItem(k, v)
    } catch {
      /* ignore */
    }
  }
}

export interface AnnSnapshot {
  payload: Payload | null
  /** 目前適用於這台機器、未過期的公告（紅→綠排序） */
  notices: Notice[]
  unread: number
  read: ReadonlySet<string>
  lastCheck: number
  lastOk: boolean | null
  enabled: boolean
}

let payload: Payload | null = null
let read = new Set<string>(safeArr(ls.get(K_READ)))
let lastCheck = 0
let lastOk: boolean | null = null
let version = ''
let started = false
let snap: AnnSnapshot | null = null
const subs = new Set<() => void>()

function safeArr(raw: string | null): string[] {
  try {
    const a = JSON.parse(raw ?? '[]')
    return Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}
const osName = (): string => (/Windows/i.test(navigator.userAgent) ? 'windows' : /Mac/i.test(navigator.userAgent) ? 'mac' : 'linux')
const enabled = (): boolean => ls.get(K_OFF) !== '1'

function build(): AnnSnapshot {
  const notices = enabled() ? activeNotices(payload, { now: Date.now(), version, os: osName(), did: getDeviceId() }) : []
  return { payload, notices, unread: notices.filter((n) => !read.has(n.id)).length, read, lastCheck, lastOk, enabled: enabled() }
}
function emit(): void {
  snap = build()
  subs.forEach((f) => f())
}
export const subscribeAnn = (f: () => void): (() => void) => {
  subs.add(f)
  return () => subs.delete(f)
}
export const getAnn = (): AnnSnapshot => (snap ??= build())

export function getSources(): string[] {
  const own = safeArr(ls.get(K_SRC)).filter((u) => /^https:\/\//i.test(u))
  return [...own, ...DEFAULT_SOURCES]
}
export const getCustomSources = (): string[] => safeArr(ls.get(K_SRC))
export function setCustomSources(list: string[]): void {
  ls.set(K_SRC, JSON.stringify(list.map((s) => s.trim()).filter((s) => /^https:\/\//i.test(s)).slice(0, 5)))
}
export function setAnnEnabled(on: boolean): void {
  ls.set(K_OFF, on ? '0' : '1')
  emit()
}

async function accept(env: unknown): Promise<boolean> {
  const p = await open(env, APP_KEY_B64, PUBLIC_JWK as JsonWebKey)
  const seq = Number(ls.get(K_SEQ) ?? 0)
  if (p.seq < seq) return false // 比已經看過的舊：視為回滾，丟掉
  payload = p
  ls.set(K_SEQ, String(p.seq))
  ls.set(K_ENV, JSON.stringify(env))
  // 已讀記錄只留還存在的公告，避免無限增長
  read = new Set([...read].filter((id) => p.notices.some((n) => n.id === id)))
  ls.set(K_READ, JSON.stringify([...read]))
  return true
}

export async function refreshAnn(): Promise<boolean> {
  lastCheck = Date.now()
  for (const url of getSources()) {
    try {
      const ctl = new AbortController()
      const t = window.setTimeout(() => ctl.abort(), 8000)
      const r = await fetch(`${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}`, { cache: 'no-store', signal: ctl.signal })
      window.clearTimeout(t)
      if (!r.ok) continue
      if (await accept(JSON.parse(await r.text()))) {
        lastOk = true
        emit()
        return true
      }
    } catch {
      /* 換下一個來源 */
    }
  }
  lastOk = false
  emit()
  return false
}

/** 啟動：先用上次驗證過的快取（功能開關在斷網時也要生效），再背景更新。 */
export function startAnn(appVersion: string): void {
  version = appVersion
  if (started) {
    emit()
    return
  }
  started = true
  const cached = ls.get(K_ENV)
  const go = (): void => {
    void refreshAnn()
    window.setInterval(() => void refreshAnn(), REFRESH_MS)
  }
  if (cached) {
    try {
      void open(JSON.parse(cached), APP_KEY_B64, PUBLIC_JWK as JsonWebKey).then((p) => {
        payload = p
        emit()
      }, () => ls.set(K_ENV, ''))
    } catch {
      /* 快取壞了就當沒有 */
    }
  }
  window.setTimeout(go, 3000)
  emit()
}

export function markRead(ids: string[]): void {
  let changed = false
  for (const id of ids) if (!read.has(id)) (read.add(id), (changed = true))
  if (!changed) return
  ls.set(K_READ, JSON.stringify([...read]))
  emit()
}

/** 下一則該彈窗的公告：未讀、要求彈窗、優先級最高的一則。 */
export function nextPopup(s: AnnSnapshot): Notice | null {
  return s.notices.find((n) => n.popup && !s.read.has(n.id)) ?? null
}

/** 這個命令是否被後台遠端關閉。 */
const PROTECTED = new Set(['nav.commands', 'app.settings', 'app.about', 'app.checkUpdate', 'file.save', 'file.open', 'file.new'])
export function offFeatureForCmd(id: string): FeatureSwitch | null {
  if (PROTECTED.has(id)) return null // 就算後台誤設，也要保證還能存檔、開啟、更新
  return cmdOff(payload, id, getDeviceId())
}
/** 主題市場的目錄（簽名檔裡的 themes；沒有就是空的） */
export const getThemeCatalog = (): ThemeEntry[] => payload?.themes ?? []
export const offFeatureList = (): FeatureSwitch[] => offSwitches(payload, getDeviceId())
export const noticeText = (n: Notice): { title: string; body: string; label: string } => {
  const lang = getLang()
  return { title: pickText(n.title, lang), body: pickText(n.body, lang), label: pickText(n.link?.label, lang) }
}
