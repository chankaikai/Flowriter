import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { GUIDES, type Guide } from '@/lib/guides'
import { tr } from '@/lib/i18n'
import { renderHtmlBody } from '@/export/exportHtml'
import { SYNTAX_CSS } from '@/export/exportStyles'

interface Page {
  title: string
  md: string
}

/** 把一章依「## 」切成書頁（略過代碼塊內的 ##）；第一頁含章標題與前言 */
function splitPages(md: string): Page[] {
  const lines = md.split('\n')
  const pages: Page[] = []
  let cur: string[] = []
  let title = ''
  let fence = false
  const push = () => {
    const text = cur.join('\n').trim()
    if (text) pages.push({ title: title || tr('前言'), md: text })
  }
  for (const ln of lines) {
    if (/^\s*(```|~~~)/.test(ln)) fence = !fence
    if (!fence && /^## /.test(ln)) {
      push()
      cur = [ln]
      title = ln.replace(/^##\s+/, '').trim()
    } else {
      if (!title && /^# /.test(ln)) title = ''
      cur.push(ln)
    }
  }
  push()
  return pages.length ? pages : [{ title: tr('前言'), md }]
}

const cache = new Map<string, string>()
async function html(key: string, md: string): Promise<string> {
  const hit = cache.get(key)
  if (hit !== undefined) return hit
  let out: string
  try {
    out = await renderHtmlBody(md, null)
  } catch {
    out = `<pre>${md.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>`
  }
  cache.set(key, out)
  return out
}

/** 電子書式指南：左側目錄選章節，右側書頁，換頁時有翻書動畫（←／→、PageUp／PageDown 也能翻頁）。 */
export function GuideBook({ startId, onClose, onOpenAsDoc }: { startId: string; onClose(): void; onOpenAsDoc(g: Guide): void }) {
  const chapters = useMemo(() => GUIDES.map((g) => ({ g, pages: splitPages(tr(g.md())) })), [])
  const [ci, setCi] = useState(() => Math.max(0, GUIDES.findIndex((x) => x.id === startId)))
  const [pi, setPi] = useState(0)
  const [body, setBody] = useState('')
  const [flip, setFlip] = useState<{ dir: 1 | -1; old: string } | null>(null)
  const paper = useRef<HTMLDivElement>(null)
  const bodyRef = useRef('')
  bodyRef.current = body
  const ch = chapters[ci]
  const total = chapters.reduce((n, c) => n + c.pages.length, 0)
  const before = chapters.slice(0, ci).reduce((n, c) => n + c.pages.length, 0)

  const go = useCallback(
    (nc: number, np: number) => {
      if (nc < 0 || nc >= chapters.length) return
      if (np < 0) {
        nc -= 1
        if (nc < 0) return
        np = chapters[nc].pages.length - 1
      } else if (np >= chapters[nc].pages.length) {
        nc += 1
        if (nc >= chapters.length) return
        np = 0
      }
      const dir: 1 | -1 = nc > ci || (nc === ci && np > pi) ? 1 : -1
      if (nc === ci && np === pi) return
      setFlip({ dir, old: bodyRef.current })
      setCi(nc)
      setPi(np)
    },
    [chapters, ci, pi]
  )

  useEffect(() => {
    let live = true
    const p = chapters[ci].pages[pi]
    void html(`${chapters[ci].g.id}:${pi}`, p.md).then((h) => {
      if (!live) return
      setBody(h)
      paper.current?.scrollTo({ top: 0 })
    })
    return () => {
      live = false
    }
  }, [ci, pi, chapters])

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return onClose()
      const t = e.target as HTMLElement
      if (t.matches?.('input,textarea')) return
      if (e.key === 'ArrowRight' || e.key === 'PageDown') go(ci, pi + 1)
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') go(ci, pi - 1)
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [go, ci, pi, onClose])

  return (
    <div className="gb-mask" role="dialog" aria-modal="true" aria-label={tr('指南')} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <style>{SYNTAX_CSS}</style>
      <div className="gb-book">
        <aside className="gb-toc">
          <div className="gb-toc-h">📖 {tr('指南手冊')}</div>
          <div className="gb-toc-list">
            {chapters.map((c, i) => (
              <div key={c.g.id}>
                <button className={`gb-ch${i === ci ? ' on' : ''}`} onClick={() => go(i, 0)}>
                  {tr(c.g.title)}
                </button>
                {i === ci && c.pages.length > 1 && (
                  <div className="gb-secs">
                    {c.pages.map((p, k) => (
                      <button key={k} className={`gb-sec${k === pi ? ' on' : ''}`} onClick={() => go(i, k)}>
                        {p.title}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </aside>
        <section className="gb-main">
          <div className="gb-bar">
            <span className="gb-title">{tr(ch.g.title)}</span>
            <span className="gb-actions">
              <button onClick={() => onOpenAsDoc(ch.g)} title={tr('在編輯器中打開這一章，範例可以直接修改')}>
                {tr('在編輯器中打開')}
              </button>
              <button onClick={onClose} aria-label={tr('關閉')}>✕</button>
            </span>
          </div>
          <div className="gb-stage">
            <div className="gb-spine" aria-hidden />
            <div className="gb-paper gb-under" ref={paper}>
              <div className="gb-content" dangerouslySetInnerHTML={{ __html: body }} />
            </div>
            {flip && (
              <div
                key={`${ci}-${pi}`}
                className={`gb-paper gb-flip ${flip.dir === 1 ? 'fwd' : 'back'}`}
                onAnimationEnd={() => setFlip(null)}
                aria-hidden
              >
                <div className="gb-content" dangerouslySetInnerHTML={{ __html: flip.old }} />
              </div>
            )}
          </div>
          <div className="gb-nav">
            <button onClick={() => go(ci, pi - 1)} disabled={ci === 0 && pi === 0}>
              ‹ {tr('上一頁')}
            </button>
            <span className="gb-count">
              {before + pi + 1} / {total}
            </span>
            <button onClick={() => go(ci, pi + 1)} disabled={ci === chapters.length - 1 && pi === ch.pages.length - 1}>
              {tr('下一頁')} ›
            </button>
          </div>
        </section>
      </div>
    </div>
  )
}
