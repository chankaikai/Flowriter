import { useEffect, useState } from 'react'
import { tr } from '@/lib/i18n'

/** 重新打開文件、游標跳回上次落筆處時顯示；任何按鍵或點擊後消失。 */
export function ResumeBubble({
  hint, rect: rect0, onDone, onJump, track
}: {
  hint: string | null
  rect: { left: number; top: number; bottom: number } | null
  onDone(): void
  /** 點擊氣泡：再跳回原本的游標位置 */
  onJump?(): void
  /** 取得游標目前的畫面座標，讓氣泡跟著游標（捲動後也不會飄在視窗頂端） */
  track?(): { left: number; top: number; bottom: number } | null
}) {
  const [shown, setShown] = useState(false)
  const [rect, setRect] = useState(rect0)
  useEffect(() => {
    setRect(rect0)
    if (!rect0 || !track) return
    const id = window.setInterval(() => {
      const r = track()
      if (r) setRect((o) => (o && Math.abs(o.top - r.top) < 1 && Math.abs(o.left - r.left) < 1 ? o : r))
    }, 150)
    return () => window.clearInterval(id)
  }, [rect0, track])
  useEffect(() => {
    if (!rect) return
    const show = requestAnimationFrame(() => setShown(true))
    const off = (e?: Event) => {
      if (e && (e.target as HTMLElement | null)?.closest?.('.resume-bubble')) return
      onDone()
    }
    const t = window.setTimeout(() => off(), 14_000)
    window.addEventListener('keydown', off, true)
    window.addEventListener('mousedown', off, true)
    return () => {
      cancelAnimationFrame(show)
      window.clearTimeout(t)
      window.removeEventListener('keydown', off, true)
      window.removeEventListener('mousedown', off, true)
    }
  }, [rect, onDone])
  if (!rect) return null
  const below = rect.top < 90
  return (
    <div
      className={`resume-bubble${shown ? ' in' : ''}${below ? ' below' : ''}`}
      style={{ left: Math.min(window.innerWidth - 40, Math.max(40, rect.left)), top: below ? rect.bottom + 12 : rect.top - 12 }}
    >
      <b>{tr('上次寫到這裡')}</b>
      {hint && <span>接續提示：{hint}</span>}
      {onJump && (
        <button className="resume-go" onClick={() => { onJump(); onDone() }}>
          {tr('跳到這個位置')}
        </button>
      )}
    </div>
  )
}
