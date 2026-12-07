import { tr } from '@/lib/i18n'
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyEvent } from 'react'
import { createPortal } from 'react-dom'
import type { Cmd } from '@/lib/commands'
import { formatKeys } from '@/lib/keys'
import { MENUS, type MenuItem } from '@/lib/menus'
import { Icon } from './Icon'

interface Props {
  commands: Cmd[]
  /** 開關類項目目前是否開啟：key 對應 menus.ts 的 check */
  checks: Record<string, boolean>
  /** 目前是否能對編輯器下指令（源碼模式時格式類命令停用） */
  editorEnabled: boolean
}

/** 子選單：渲染在 body 上（不被父選單的捲動區裁切、不會讓父選單冒出捲軸），並在項目與子選單之間容許短暫的滑鼠空隙。 */
function SubMenu({ it, props, close }: { it: { sub: string; items: MenuItem[] }; props: Props; close: () => void }) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ left?: number; right?: number; top: number } | null>(null)
  const host = useRef<HTMLDivElement>(null)
  const timer = useRef(0)
  const enter = () => {
    window.clearTimeout(timer.current)
    const r = host.current?.getBoundingClientRect()
    if (r) {
      const flip = r.right + 250 > window.innerWidth && r.left > 250
      setPos(flip ? { right: window.innerWidth - r.left + 2, top: Math.max(8, r.top - 6) } : { left: r.right - 2, top: Math.max(8, r.top - 6) })
    }
    setOpen(true)
  }
  const leave = () => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setOpen(false), 160)
  }
  useEffect(() => () => window.clearTimeout(timer.current), [])
  return (
    <div ref={host} className={`mn-item has-sub${open ? ' open' : ''}`} onMouseEnter={enter} onMouseLeave={leave}>
      <span className="mn-check" />
      <span className="mn-label">{tr(it.sub)}</span>
      <Icon name="chevron" size={13} />
      {open &&
        pos &&
        createPortal(
          <div className="mn-panel sub" role="menu" style={{ ...pos, maxHeight: `calc(100vh - ${pos.top}px - 12px)` }} onMouseEnter={enter} onMouseLeave={leave}>
            <Items items={it.items} props={props} close={close} />
          </div>,
          document.body
        )}
    </div>
  )
}

function Items({ items, props, close }: { items: MenuItem[]; props: Props; close: () => void }) {
  return (
    <>
      {items.map((it, i) => {
        if ('sep' in it) return <div key={i} className="mn-sep" />
        if ('sub' in it) return <SubMenu key={i} it={it} props={props} close={close} />
        const cmd = props.commands.find((c) => c.id === it.cmd)
        if (!cmd) return null
        const disabled = !!cmd.editorOnly && !props.editorEnabled
        const on = it.check ? props.checks[it.check] : false
        const keys = cmd.keys?.[0] ? formatKeys(cmd.keys[0]).join(' ') : ''
        return (
          <button
            key={i}
            role="menuitem"
            className={`mn-item${disabled ? ' off' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            disabled={disabled}
            onClick={() => {
              close()
              // 等選單收起、焦點回到編輯器後再執行，避免格式作用在選單上
              window.setTimeout(() => cmd.run(), 0)
            }}
          >
            <span className="mn-check">{on && <Icon name="check" size={13} />}</span>
            <span className="mn-label">{tr(it.label ?? cmd.title)}</span>
            <span className="mn-keys">{keys}</span>
          </button>
        )
      })}
    </>
  )
}

/** 視窗左上角的傳統選單列：檔案、編輯、插入、格式、檢視、工具、說明。 */
export function MenuBar(props: Props) {
  const [open, setOpen] = useState<string | null>(null)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement
      if (!root.current?.contains(t) && !t.closest?.('.mn-panel')) setOpen(null)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null)
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  // 鍵盤操作（Apple HIG：Keyboards）：←→ 在頂層選單間移動，↑↓ 在項目間移動，Home／End 跳首尾，Esc 關閉並把焦點還給頂層按鈕。
  const onKeyDown = (e: ReactKeyEvent<HTMLElement>) => {
    const t = e.target as HTMLElement
    const tops = [...(root.current?.querySelectorAll<HTMLButtonElement>('.mn-btn') ?? [])]
    const topIdx = tops.findIndex((b) => b === t || b.parentElement?.contains(t))
    if (topIdx < 0) return
    const panel = t.closest('.mn-panel') as HTMLElement | null
    const items = (panel ?? root.current?.querySelector<HTMLElement>(`.mn-top:nth-child(${topIdx + 1}) .mn-panel`) ?? null)?.querySelectorAll<HTMLElement>(':scope > button.mn-item:not([disabled])')
    const list = items ? [...items] : []
    const goTop = (i: number, openIt: boolean) => {
      const b = tops[(i + tops.length) % tops.length]
      b.focus()
      if (openIt && open) setOpen(MENUS[(i + tops.length) % tops.length].id)
    }
    switch (e.key) {
      case 'ArrowRight':
        if (t.closest('.mn-panel.sub')) return
        e.preventDefault()
        return goTop(topIdx + 1, true)
      case 'ArrowLeft':
        if (t.closest('.mn-panel.sub')) return
        e.preventDefault()
        return goTop(topIdx - 1, true)
      case 'ArrowDown':
      case 'ArrowUp': {
        e.preventDefault()
        if (!panel) {
          // 在頂層按鈕上：開啟選單並跳到第一／最後一項
          setOpen(MENUS[topIdx].id)
          window.setTimeout(() => {
            const l = root.current?.querySelectorAll<HTMLElement>(`.mn-top:nth-child(${topIdx + 1}) .mn-panel > button.mn-item:not([disabled])`)
            if (l?.length) (e.key === 'ArrowDown' ? l[0] : l[l.length - 1]).focus()
          }, 0)
          return
        }
        const i = list.indexOf(t)
        const next = e.key === 'ArrowDown' ? (i + 1) % list.length : (i - 1 + list.length) % list.length
        list[next]?.focus()
        return
      }
      case 'Home':
      case 'End':
        if (!panel || !list.length) return
        e.preventDefault()
        ;(e.key === 'Home' ? list[0] : list[list.length - 1]).focus()
        return
      case 'Escape':
        if (open) {
          setOpen(null)
          tops[topIdx].focus()
        }
    }
  }

  return (
    <nav className="menubar" ref={root} role="menubar" onKeyDown={onKeyDown}>
      {MENUS.map((m) => (
        <div key={m.id} className="mn-top">
          <button
            className={`mn-btn${open === m.id ? ' on' : ''}`}
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={open === m.id}
            onClick={() => setOpen(open === m.id ? null : m.id)}
            onMouseEnter={() => open && setOpen(m.id)}
          >
            {tr(m.label)}
          </button>
          {open === m.id && (
            <div className="mn-panel" role="menu">
              <Items items={m.items} props={props} close={() => setOpen(null)} />
            </div>
          )}
        </div>
      ))}
    </nav>
  )
}
