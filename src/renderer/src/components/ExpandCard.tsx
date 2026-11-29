import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { GlassCard } from './GlassCard'
import { Icon, type IconName } from './Icon'
import { tr } from '@/lib/i18n'

type Phase = 'closed' | 'opening' | 'open' | 'closing'

const OPEN_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'
const CLOSE_EASE = 'cubic-bezier(0.4, 0, 0.2, 1)'

interface Rect {
  left: number
  top: number
  width: number
  height: number
}

const toRect = (r: DOMRect): Rect => ({ left: r.left, top: r.top, width: r.width, height: r.height })
const css = (r: Rect) => ({
  left: `${r.left}px`,
  top: `${r.top}px`,
  width: `${r.width}px`,
  height: `${r.height}px`
})

/**
 * 卡片：點擊按鈕後原位放大為詳情視圖（共享元素 FLIP），關閉時沿原路收回。
 * 詳情以 portal 掛到 body，避免被抽屜的 transform 影響 fixed 定位。
 */
export function ExpandCard({
  icon,
  title,
  summary,
  wide,
  active = true,
  action = '調整',
  focusKey,
  children
}: {
  icon: IconName
  title: string
  summary: ReactNode
  wide?: boolean
  /** 外層（設定抽屜）關閉時設為 false，詳情會一併立即收起 */
  active?: boolean
  /** 卡片右下角的按鈕文字（預設「調整」；純檢視的卡片用「查看」） */
  action?: string
  /** 收到 flowriter:settings-focus 事件且 detail 等於此值時自動展開 */
  focusKey?: string
  children: ReactNode
}) {
  const cardRef = useRef<HTMLDivElement>(null)
  const detailRef = useRef<HTMLDivElement>(null)
  const [phase, setPhase] = useState<Phase>('closed')
  const origin = useRef<Rect | null>(null)
  const target = useRef<Rect>({ left: 40, top: 40, width: 480, height: 600 })

  const computeTarget = (): Rect => {
    const d = cardRef.current?.closest('.drawer')?.getBoundingClientRect()
    if (!d) return { left: 40, top: 40, width: window.innerWidth - 80, height: window.innerHeight - 80 }
    // 頂端讓出 44px 給視窗的最小化 / 關閉按鈕；高度夾在可視範圍內，內容才捲得到底
    const top = Math.max(d.top + 12, 44)
    const height = Math.min(d.height - 24 - (top - (d.top + 12)), window.innerHeight - top - 12)
    return { left: d.left + 12, top, width: d.width - 24, height: Math.max(240, height) }
  }

  const open = () => {
    if (phase !== 'closed' || !cardRef.current) return
    origin.current = toRect(cardRef.current.getBoundingClientRect())
    target.current = computeTarget()
    setPhase('opening')
  }
  const close = () => {
    if (phase === 'open') setPhase('closing')
  }
  const openRef = useRef(open)
  openRef.current = open
  useEffect(() => {
    if (!focusKey) return
    const on = (e: Event) => {
      if ((e as CustomEvent).detail !== focusKey) return
      window.setTimeout(() => openRef.current(), 380)
    }
    window.addEventListener('flowriter:settings-focus', on)
    return () => window.removeEventListener('flowriter:settings-focus', on)
  }, [focusKey])

  useLayoutEffect(() => {
    const el = detailRef.current
    if (!el) return
    if (phase === 'opening' && origin.current) {
      const a = el.animate([css(origin.current), css(target.current)], {
        duration: 560,
        easing: OPEN_EASE,
        fill: 'forwards'
      })
      a.onfinish = () => {
        a.cancel()
        setPhase('open')
      }
    } else if (phase === 'closing') {
      const from = toRect(el.getBoundingClientRect())
      const back = cardRef.current ? toRect(cardRef.current.getBoundingClientRect()) : origin.current!
      const a = el.animate([css(from), css(back)], { duration: 420, easing: CLOSE_EASE, fill: 'forwards' })
      a.onfinish = () => setPhase('closed')
    }
  }, [phase])

  // 展開期間 Esc 先關閉詳情（不連帶關掉抽屜）
  useEffect(() => {
    if (phase !== 'open') return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setPhase('closing')
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [phase])

  useEffect(() => {
    if (!active && phase !== 'closed') setPhase('closed')
  }, [active, phase])

  const showDetail = phase !== 'closed'

  return (
    <>
      <GlassCard
        ref={cardRef}
        className={`xcard${wide ? ' wide' : ''}`}
        style={{ opacity: showDetail ? 0 : 1 }}
        onClick={open}
      >
        <div className="xcard-head">
          <span className="xcard-icon">
            <Icon name={icon} size={17} />
          </span>
          <span className="xcard-title">{title}</span>
        </div>
        <div className="xcard-summary">{summary}</div>
        <button
          className="xcard-btn"
          onClick={(e) => {
            e.stopPropagation()
            open()
          }}
        >
          {action}
          <Icon name="chevron" size={13} />
        </button>
      </GlassCard>

      {showDetail &&
        createPortal(
          <GlassCard
            ref={detailRef}
            tilt={false}
            className="xdetail"
            style={css(target.current)}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className={`xd-inner ${phase}`}>
              <div className="xd-head">
                <span className="xcard-icon">
                  <Icon name={icon} size={17} />
                </span>
                <h2>{title}</h2>
                <button className="icon-btn" onClick={close} title={tr('返回 (Esc)')}>
                  <Icon name="close" />
                </button>
              </div>
              <div className="xd-body">{children}</div>
            </div>
          </GlassCard>,
          document.body
        )}
    </>
  )
}
