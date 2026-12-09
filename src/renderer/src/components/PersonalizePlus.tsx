import { useEffect, useRef, useState } from 'react'
import type { Settings } from '@/lib/settings'
import type { Cmd } from '@/lib/commands'
import { tr, trf } from '@/lib/i18n'
import { addCustomFont, loadCustomFonts, removeCustomFont } from '@/lib/customFonts'
import { clearBackground, saveBackground } from '@/lib/background'
import { buildSettingsFile, parseSettingsFile } from '@/lib/settingsIO'
import { findConflict, specFromEvent } from '@/lib/keyMap'
import { formatKeys } from '@/lib/keys'

type U = (p: Partial<Settings>) => void

/** 字型檔：選一個 .ttf/.otf/.woff2，載入後可在「逐元素字型」裡選用 */
function FontFiles() {
  const [names, setNames] = useState<string[]>([])
  const [msg, setMsg] = useState('')
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { void loadCustomFonts().then(setNames) }, [])
  return (
    <div className="pp-block">
      <div className="set-label">{tr('自訂字型檔')}</div>
      <div className="chips">
        {names.map((n) => (
          <span key={n} className="chip scene-chip" style={{ fontFamily: `"${n}"` }}>
            {n}
            <button className="scene-x" aria-label={tr('刪除')} onClick={async () => { await removeCustomFont(n); setNames(names.filter((x) => x !== n)); setMsg(tr('已移除；重新啟動後完全生效')) }}>×</button>
          </span>
        ))}
      </div>
      <div className="pop-actions">
        <button className="btn ghost" onClick={() => ref.current?.click()}>{tr('加入字型檔…')}</button>
        <input ref={ref} type="file" accept=".ttf,.otf,.woff,.woff2" hidden onChange={async (e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (!f) return
          try {
            const n = await addCustomFont(f)
            setNames((l) => (l.includes(n) ? l : [...l, n]))
            setMsg(trf('已加入「{0}」，到「逐元素字型」就能選它', n))
          } catch (er) {
            setMsg((er as Error).message === 'big' ? tr('檔案太大（上限 30 MB）') : tr('這個字型檔讀不了'))
          }
        }} />
      </div>
      {msg && <div className="hist-hint">{msg}</div>}
    </div>
  )
}

function Background({ settings, update }: { settings: Settings; update: U }) {
  const ref = useRef<HTMLInputElement>(null)
  const [msg, setMsg] = useState('')
  return (
    <div className="pp-block">
      <div className="set-label">{tr('背景圖片')}</div>
      <div className="pop-actions wrap">
        <button className="btn ghost" onClick={() => ref.current?.click()}>{tr('選擇圖片…')}</button>
        <button className="btn ghost" disabled={!settings.bgOn} onClick={async () => { await clearBackground(); update({ bgOn: false }) }}>{tr('移除背景')}</button>
        <input ref={ref} type="file" accept=".png,.jpg,.jpeg,.webp,.gif,.bmp,.avif" hidden onChange={async (e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (!f) return
          try {
            await saveBackground(f)
            // bgOn 先關再開，強制重新套用
            update({ bgOn: false })
            window.setTimeout(() => update({ bgOn: true }), 30)
            setMsg('')
          } catch (er) {
            setMsg((er as Error).message === 'big' ? tr('圖片太大（上限 20 MB）') : tr('這不是圖片檔'))
          }
        }} />
      </div>
      {msg && <div className="hist-hint warn">{msg}</div>}
      {settings.bgOn && (
        <>
          <label className="mus-vol">{tr('圖片濃度')}
            <input type="range" min={0.05} max={0.8} step={0.01} value={settings.bgOpacity} onChange={(e) => update({ bgOpacity: +e.target.value })} />
          </label>
          <label className="mus-vol">{tr('模糊')}
            <input type="range" min={0} max={30} step={1} value={settings.bgBlur} onChange={(e) => update({ bgBlur: +e.target.value })} />
          </label>
        </>
      )}
    </div>
  )
}

function SettingsIO({ settings, update }: { settings: Settings; update: U }) {
  const ref = useRef<HTMLInputElement>(null)
  const [msg, setMsg] = useState('')
  return (
    <div className="pp-block">
      <div className="set-label">{tr('設定備份')}</div>
      <div className="pop-actions wrap">
        <button className="btn ghost" onClick={async () => {
          let scenes: unknown[] = []
          try { scenes = JSON.parse(localStorage.getItem('fw-amb-scenes') ?? '[]') } catch { /* ignore */ }
          const p = await window.api.saveFileAs('flowriter-settings.json', buildSettingsFile(settings, scenes))
          if (p) setMsg(tr('已匯出'))
        }}>{tr('匯出設定')}</button>
        <button className="btn ghost" onClick={() => ref.current?.click()}>{tr('匯入設定…')}</button>
        <input ref={ref} type="file" accept=".json,application/json" hidden onChange={async (e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (!f) return
          const r = parseSettingsFile(await f.text())
          if (!r) return setMsg(tr('這不是 Flowriter 的設定檔'))
          update(r.settings)
          if (r.scenes.length) try { localStorage.setItem('fw-amb-scenes', JSON.stringify(r.scenes)) } catch { /* ignore */ }
          setMsg(trf('已匯入 {0} 項設定', String(Object.keys(r.settings).length)))
        }} />
      </div>
      <div className="hist-hint">{tr('只包含外觀與操作習慣，不含 AI 金鑰和檔案路徑。背景圖與自訂字型檔不在裡面。')}</div>
      {msg && <div className="hist-hint">{msg}</div>}
    </div>
  )
}

/** 沒有預設快捷鍵的指令也能自己綁 */
function MoreKeys({ settings, update, commands }: { settings: Settings; update: U; commands: Cmd[] }) {
  const [kw, setKw] = useState('')
  const [listen, setListen] = useState<string | null>(null)
  const [warn, setWarn] = useState('')
  const list = commands.filter((c) => !c.keys?.length && (!kw || tr(c.title).toLowerCase().includes(kw.toLowerCase()))).slice(0, 40)
  useEffect(() => {
    if (!listen) return
    const on = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') return setListen(null)
      const spec = specFromEvent(e)
      if (!spec) return
      const hit = findConflict(commands, spec, listen)
      if (hit) return setWarn(trf('已被「{0}」使用', tr(hit.title)))
      update({ keyMap: { ...(settings.keyMap ?? {}), [listen]: [spec] } })
      setWarn('')
      setListen(null)
    }
    window.addEventListener('keydown', on, true)
    return () => window.removeEventListener('keydown', on, true)
  }, [listen, commands, settings.keyMap, update])
  return (
    <details className="ver-details">
      <summary>{tr('為其他指令新增快捷鍵')}</summary>
      <input className="ai-input" placeholder={tr('搜尋指令…')} value={kw} onChange={(e) => setKw(e.target.value)} />
      {warn && <div className="hist-hint warn">{warn}</div>}
      <div className="keylist">
        {list.map((c) => (
          <div key={c.id} className="keyrow">
            <span>{tr(c.title)}</span>
            <button className="btn ghost" onClick={() => { setWarn(''); setListen(listen === c.id ? null : c.id) }}>{listen === c.id ? tr('按下新組合鍵…') : tr('設定')}</button>
          </div>
        ))}
        {!list.length && <p className="hist-hint">{tr('沒有符合的指令')}</p>}
      </div>
    </details>
  )
}

export function PersonalizePlus({ settings, update, commands }: { settings: Settings; update: U; commands: Cmd[] }) {
  return (
    <>
      <Row2 label={tr('游標形狀')}>
        <select value={settings.cursorStyle} onChange={(e) => update({ cursorStyle: e.target.value as Settings['cursorStyle'] })}>
          <option value="line">{tr('直線')}</option>
          <option value="block">{tr('方塊')}</option>
          <option value="underscore">{tr('底線')}</option>
        </select>
      </Row2>
      <Row2 label={trf('打字機模式：游標行位置 {0}%', String(Math.round(settings.typewriterPos * 100)))}>
        <input type="range" min={0.2} max={0.7} step={0.05} value={settings.typewriterPos} onChange={(e) => update({ typewriterPos: +e.target.value })} />
      </Row2>
      <Row2 label={trf('毛玻璃模糊 {0}px', String(settings.glassBlur))}>
        <input type="range" min={0} max={48} step={2} value={settings.glassBlur} onChange={(e) => update({ glassBlur: +e.target.value })} />
      </Row2>
      <Background settings={settings} update={update} />
      <FontFiles />
      <div className="pp-block">
        <div className="set-label">{tr('自訂 CSS')}</div>
        <textarea className="ai-input pp-css" spellCheck={false} rows={5} placeholder={'.milkdown .ProseMirror h1 { letter-spacing: .04em; }'} value={settings.customCss} maxLength={20000} onChange={(e) => update({ customCss: e.target.value })} />
        <div className="hist-hint">{tr('寫進去立刻生效。寫壞了清空即可還原。')}</div>
      </div>
      <MoreKeys settings={settings} update={update} commands={commands} />
      <SettingsIO settings={settings} update={update} />
    </>
  )
}

function Row2({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="pp-row">
      <span>{label}</span>
      {children}
    </label>
  )
}
