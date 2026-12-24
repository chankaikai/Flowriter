import { useEffect, useMemo, useRef, useState } from 'react'
import adminHtml from '../../../../tools/announce-admin.html?raw'

const THEME_VARS = ['--bg', '--bg-side', '--bg-elev', '--fg', '--fg-muted', '--fg-faint', '--line', '--line-strong', '--hover', '--active', '--accent', '--danger', '--warn', '--shadow']

/** 把目前主題的顏色交給後台網頁，讓它看起來和軟體一致。 */
function themeCss(): string {
  const cs = getComputedStyle(document.documentElement)
  const decl = THEME_VARS.map((v) => `${v}:${cs.getPropertyValue(v).trim()}`).filter((d) => !d.endsWith(':')).join(';')
  const dark = document.documentElement.dataset.tone === 'dark' || /dark|night|black/i.test(document.documentElement.dataset.theme ?? '')
  return `:root{${decl};color-scheme:${dark ? 'dark' : 'light'}}`
}

/**
 * 隱藏的管理員入口：先是一個終端機風格的命令提示，輸入對的命令才會打開後台。
 * 真正的保護不在這裡：後台自己還要「帳號＋密碼＋驗證口令」才能解開本機保險箱，
 * 而簽名私鑰與 GitHub 令牌只在保險箱裡，程式碼裡沒有任何密碼。
 */
export function AdminConsole({ onClose }: { onClose(): void }) {
  const [open, setOpen] = useState(false)
  const [line, setLine] = useState('')
  const [out, setOut] = useState<string[]>(['Flowriter console'])
  const input = useRef<HTMLInputElement>(null)
  const doc = useMemo(() => (open ? adminHtml.replace('/*__THEME__*/', themeCss()) : ''), [open])

  useEffect(() => {
    input.current?.focus()
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose, open])

  const run = (): void => {
    const cmd = line.trim().toLowerCase()
    setOut((o) => [...o, `> ${line}`])
    setLine('')
    if (cmd === 'admin') setOpen(true)
    else if (cmd === 'exit' || cmd === 'quit') onClose()
    else if (cmd) setOut((o) => [...o, `${cmd.split(/\s+/)[0]}: command not found`])
  }

  if (open) {
    return (
      <div className="adm-scrim">
        <div className="adm-frame">
          <button className="adm-x" onClick={onClose} aria-label="close">×</button>
          <iframe title="admin" srcDoc={doc} sandbox="allow-scripts allow-same-origin allow-downloads" allow="clipboard-write" />
        </div>
      </div>
    )
  }
  return (
    <div className="adm-scrim" onMouseDown={onClose}>
      <div className="adm-term" onMouseDown={(e) => e.stopPropagation()} onClick={() => input.current?.focus()}>
        {out.map((l, i) => <div key={i}>{l}</div>)}
        <div className="adm-line">
          <span>&gt;</span>
          <input ref={input} value={line} spellCheck={false} autoComplete="off" onChange={(e) => setLine(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && run()} />
        </div>
      </div>
    </div>
  )
}
