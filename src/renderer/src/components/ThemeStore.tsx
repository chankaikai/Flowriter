import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { ThemeEntry } from '@/lib/announce/core'
import { getAnn, getThemeCatalog, refreshAnn, subscribeAnn } from '@/lib/announce/store'
import { confirmBox } from '@/lib/confirm'
import { getLang, tr, trf } from '@/lib/i18n'
import { pickText } from '@/lib/announce/core'
import type { Settings } from '@/lib/settings'
import { fmtBytes, hasUpdate, installPatch, isNew, loadInstalled, saveInstalled, sortThemes, themeBytes, uninstallPatch, type InstalledMap, type StoreTab } from '@/lib/themeStore'


const TABS: [StoreTab, string][] = [
  ['all', '全部'],
  ['new', '最新上架'],
  ['top', '精選好評'],
  ['mine', '已安裝']
]

const fmtDate = (ts: number) => {
  if (!ts) return '—'
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function Stars({ n }: { n: number }) {
  const full = Math.round(n)
  return (
    <span className="ts-stars" title={`${n} / 5`} aria-label={`${n} / 5`}>
      {'★'.repeat(full)}
      <i>{'★'.repeat(5 - full)}</i>
      <b>{n.toFixed(1)}</b>
    </span>
  )
}

/** 預覽橫幅：作者有放圖就用圖；沒有就用調色盤畫一張色塊，再不然用中性漸層 */
function Banner({ t }: { t: ThemeEntry }) {
  const p = t.palette
  const style = t.banner
    ? { backgroundImage: `url(${t.banner})` }
    : p
      ? { background: `linear-gradient(135deg, ${p.bg} 0%, ${p.bg} 45%, ${p.accent} 100%)` }
      : undefined
  return (
    <div className="ts-banner" style={style}>
      {!t.banner && p && (
        <div className="ts-sw">
          {[p.bg, p.side, p.elev, p.fg, p.accent, p.alt].map((c, i) => (
            <i key={i} style={{ background: c }} />
          ))}
        </div>
      )}
      {isNew(t) && <em className="ts-new">NEW</em>}
    </div>
  )
}

export function ThemeStore({ settings, update, onClose }: { settings: Settings; update(p: Partial<Settings>): void; onClose(): void }) {
  const snap = useSyncExternalStore(subscribeAnn, getAnn)
  const catalog = useMemo(() => getThemeCatalog(), [snap])
  const [tab, setTab] = useState<StoreTab>('all')
  const [inst, setInst] = useState<InstalledMap>(() => loadInstalled())
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const lang = getLang()

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && (open ? setOpen(null) : onClose())
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose, open])

  const list = useMemo(() => {
    const l = sortThemes(catalog, tab, inst)
    return tab === 'new' ? l.filter((t) => isNew(t)) : l
  }, [catalog, tab, inst])
  const cur = open ? catalog.find((t) => t.id === open) : null

  const doInstall = (t: ThemeEntry) => {
    const { patch, rec } = installPatch(t, settings, settings.theme)
    update(patch as Partial<Settings>)
    const m = { ...inst, [t.id]: inst[t.id] ? { ...rec, prev: inst[t.id].prev } : rec }
    setInst(m)
    saveInstalled(m)
  }
  const doRemove = async (t: ThemeEntry) => {
    if (!(await confirmBox(trf('移除主題「{0}」？', t.name), tr('移除')))) return
    update(uninstallPatch(t, settings, inst[t.id] ?? { ts: 0, prev: '' }) as Partial<Settings>)
    const m = { ...inst }
    delete m[t.id]
    setInst(m)
    saveInstalled(m)
  }
  const action = (t: ThemeEntry) => {
    const on = !!inst[t.id]
    const up = hasUpdate(t, inst)
    return (
      <div className="ts-act" onClick={(e) => e.stopPropagation()}>
        {(!on || up) && <button className="btn" onClick={() => doInstall(t)}>{up ? tr('更新') : tr('安裝')}</button>}
        {on && !up && <span className="ts-ok">{tr('已安裝')}</span>}
        {on && <button className="btn ghost" onClick={() => void doRemove(t)}>{tr('移除')}</button>}
      </div>
    )
  }

  return (
    <div className="prompt-scrim ts-scrim" onMouseDown={onClose}>
      <div className="prompt-box ts-box" role="dialog" aria-modal="true" aria-label={tr('主題市場')} onMouseDown={(e) => e.stopPropagation()}>
        <div className="ts-head">
          <h3>{tr('主題市場')}</h3>
          <div className="ts-tabs" role="tablist">
            {TABS.map(([k, l]) => (
              <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => (setTab(k), setOpen(null))}>{tr(l)}</button>
            ))}
          </div>
          <button
            className="btn ghost"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              await refreshAnn()
              setBusy(false)
            }}
          >{busy ? tr('更新中…') : tr('重新整理')}</button>
          <button className="ts-x" onClick={onClose} aria-label={tr('關閉')}>×</button>
        </div>

        {cur ? (
          <div className="ts-detail">
            <button className="link-btn" onClick={() => setOpen(null)}>← {tr('返回')}</button>
            <Banner t={cur} />
            <div className="ts-dhead">
              <div>
                <div className="ts-name">{cur.name}</div>
                <div className="ts-meta">{cur.author} · {fmtDate(cur.ts)} · {fmtBytes(themeBytes(cur))}</div>
              </div>
              {action(cur)}
            </div>
            {cur.stars ? <Stars n={cur.stars} /> : null}
            <p className="ts-desc">{pickText(cur.desc, lang) || tr('作者沒有留下簡介')}</p>
            {cur.palette && <div className="ts-note">{tr('安裝後會一併套用這組配色（變成「自訂主題」）。')}</div>}
          </div>
        ) : (
          <div className="ts-grid">
            {!catalog.length && <div className="ts-empty">{tr('目前還沒有上架的主題。上架時會有公告通知你。')}</div>}
            {catalog.length > 0 && !list.length && <div className="ts-empty">{tr('這個分類下還沒有主題')}</div>}
            {list.map((t) => (
              <div key={t.id} className="ts-card" onClick={() => setOpen(t.id)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setOpen(t.id)}>
                <Banner t={t} />
                <div className="ts-cbody">
                  <div className="ts-name">{t.name}{hasUpdate(t, inst) && <em className="ts-upd">{tr('有更新')}</em>}</div>
                  <div className="ts-meta">{t.author} · {fmtDate(t.ts)} · {fmtBytes(themeBytes(t))}</div>
                  <div className="ts-line">{pickText(t.desc, lang)}</div>
                  <div className="ts-foot">
                    {t.stars ? <Stars n={t.stars} /> : t.featured ? <span className="ts-pick">{tr('作者精選')}</span> : <span />}
                    {action(t)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="ts-note">{tr('主題隨簽名檔下發，已驗證來源；安裝時會移除外部網址以保護隱私。')}</div>
      </div>
    </div>
  )
}
