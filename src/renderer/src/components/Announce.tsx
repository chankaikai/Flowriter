import { useEffect, useRef, useSyncExternalStore } from 'react'
import { tr, trf } from '@/lib/i18n'
import { Icon } from './Icon'
import type { Notice, Level } from '@/lib/announce/core'
import { getAnn, markRead, noticeText, subscribeAnn, type AnnSnapshot } from '@/lib/announce/store'

export const useAnn = (): AnnSnapshot => useSyncExternalStore(subscribeAnn, getAnn)

const LEVEL_NAME: Record<Level, string> = { red: '緊急', orange: '重要', blue: '通知', green: '提示' }
const when = (ts: number): string => (ts ? new Date(ts).toLocaleDateString() : '')

/** 狀態列上的小鈴鐺：未讀數字角標，點開就是公告列表。 */
export function BellButton({ open, onToggle }: { open: boolean; onToggle(): void }) {
  const a = useAnn()
  if (!a.enabled) return null
  const n = a.unread
  return (
    <button className={`sb-btn ann-bell${open ? ' on' : ''}`} onClick={onToggle} title={n ? trf('公告（{0} 則未讀）', n) : tr('公告')} aria-label={tr('公告')}>
      <Icon name="bell" size={15} />
      {n > 0 && <span className="ann-badge">{n > 99 ? '99+' : n}</span>}
    </button>
  )
}

/** 公告列表：打開的當下全部標為已讀，角標清零；這次新看到的那幾則會多一個「新」標記。 */
export function AnnPanel({ onClose }: { onClose(): void }) {
  const a = useAnn()
  const fresh = useRef<Set<string>>(new Set(a.notices.filter((n) => !a.read.has(n.id)).map((n) => n.id)))
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    markRead(a.notices.map((n) => n.id))
    const down = (e: MouseEvent) => {
      const t = e.target as HTMLElement
      if (!ref.current?.contains(t) && !t.closest('.ann-bell')) onClose()
    }
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('mousedown', down)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('mousedown', down)
      window.removeEventListener('keydown', key)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <div className="ann-panel" ref={ref} role="dialog" aria-label={tr('公告')}>
      <div className="ann-head">
        <Icon name="bell" size={15} />
        <b>{tr('公告')}</b>
        <span className="grow" />
        <button className="ann-x" onClick={onClose} aria-label={tr('關閉')}>×</button>
      </div>
      <div className="ann-list">
        {a.notices.length === 0 && <div className="ann-empty">{tr('目前沒有公告')}</div>}
        {a.notices.map((n) => (
          <NoticeItem key={n.id} n={n} fresh={fresh.current.has(n.id)} />
        ))}
      </div>
    </div>
  )
}

function NoticeItem({ n, fresh }: { n: Notice; fresh: boolean }) {
  const t = noticeText(n)
  return (
    <article className={`ann-item lv-${n.level}`}>
      <div className="ann-item-top">
        <span className="ann-tag">{tr(LEVEL_NAME[n.level])}</span>
        {fresh && <span className="ann-new">{tr('新')}</span>}
        <span className="grow" />
        <time>{when(n.ts)}</time>
      </div>
      <h4>{t.title}</h4>
      {t.body && <p>{t.body}</p>}
      {n.link && (
        <button className="ann-link" onClick={() => void window.api.openExternal(n.link!.url)}>
          {t.label || tr('了解詳情')} →
        </button>
      )}
    </article>
  )
}

/** 彈窗公告：只有點右上角的叉才能關掉（點背景、按 Esc 都不會關），關掉就視為已讀。 */
export function AnnPopup({ n, more }: { n: Notice; more: number }) {
  const t = noticeText(n)
  const x = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    x.current?.focus()
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [n.id])
  return (
    <div className="ann-scrim" role="presentation">
      <div className={`ann-pop lv-${n.level}`} role="alertdialog" aria-modal="true" aria-label={t.title}>
        <div className="ann-pop-band" />
        <button ref={x} className="ann-pop-x" onClick={() => markRead([n.id])} aria-label={tr('關閉')} title={tr('關閉')}>
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M2.5 2.5l9 9M11.5 2.5l-9 9" />
          </svg>
        </button>
        <div className="ann-pop-body">
          <div className="ann-pop-ico"><Icon name="bell" size={22} /></div>
          <span className="ann-tag">{tr(LEVEL_NAME[n.level])}</span>
          <h3>{t.title}</h3>
          {t.body && <p>{t.body}</p>}
          {n.link && (
            <button className="btn ann-pop-link" onClick={() => void window.api.openExternal(n.link!.url)}>
              {t.label || tr('了解詳情')}
            </button>
          )}
          {more > 0 && <div className="ann-more">{trf('關閉後還有 {0} 則公告', more)}</div>}
        </div>
      </div>
    </div>
  )
}
