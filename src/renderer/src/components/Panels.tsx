import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { getWorkspace, panelMeta, setWorkspace, useWorkspace, type DockMode } from '@/lib/workspace'
import { extractLinks, sharedTargets, twoHopOut, type RelatedNote } from '@/lib/graph'
import { Icon, type IconName } from './Icon'
import { AMBIENT_LIST, ambientFiles, refreshAmbientFiles, setAmbient, setAmbientVolume, type AmbientKind } from '@/lib/ambient'
import { dayKey } from '@/lib/writing'
import type { HistoryItem, SearchHit } from '../../../shared/types'
import { basename, stripExt } from '@/lib/path'
import { AiSetup } from './AiSetup'
import { recordUsage, fmtTokens } from '@/lib/aiUsage'
import { collectTasks } from '@/lib/tasks'
import { resolveAi, type AiPrefs } from '@/lib/ai'
import { tr, trf } from '@/lib/i18n'

/**
 * 工作區面板：可停靠在右側／左側欄、或拖成自由浮動視窗；寬度、位置、大小都會記住。
 * 欄頂有「釘住的分頁」可以快速切換面板。一次顯示一個面板（切換不會遺失狀態）。
 */
export function Popover({
  open, icon, title, onClose, children, wide, name
}: { open: boolean; icon: IconName; title: string; onClose(): void; children: ReactNode; wide?: boolean; name?: string; onSwitch?(name: string): void }) {
  const [mounted, setMounted] = useState(open)
  const ws = useWorkspace()
  const id = name ?? title
  const mode: DockMode = ws.mode[id] ?? 'right'
  useEffect(() => {
    panelMeta.set(id, { title, icon })
  }, [id, title, icon])
  useEffect(() => {
    if (open) {
      setMounted(true)
      if (name && !getWorkspace().tabs.includes(name)) setWorkspace((w) => ({ ...w, tabs: [...w.tabs, name] }))
    } else {
      const t = window.setTimeout(() => setMounted(false), 260)
      return () => window.clearTimeout(t)
    }
  }, [open, name])
  useEffect(() => {
    if (!open) return
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [open, onClose])
  if (!mounted) return null

  const rect = ws.float[id] ?? { x: Math.max(40, window.innerWidth - 520), y: 90, w: 440, h: Math.min(620, window.innerHeight - 140) }
  const dragStart = (e: import('react').PointerEvent, kind: 'move' | 'size' | 'edge') => {
    if (e.button !== 0) return
    if (kind === 'move' && (e.target as HTMLElement).closest('button')) return
    e.preventDefault()
    const sx = e.clientX
    const sy = e.clientY
    const r0 = { ...rect }
    const w0 = mode === 'left' ? ws.width.left : ws.width.right
    const app = document.querySelector('.app') as HTMLElement | null
    app?.classList.add('resizing')
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - sx
      const dy = ev.clientY - sy
      if (kind === 'move') setWorkspace((w) => ({ ...w, float: { ...w.float, [id]: { ...r0, x: Math.min(window.innerWidth - 80, Math.max(-r0.w + 120, r0.x + dx)), y: Math.max(0, Math.min(window.innerHeight - 40, r0.y + dy)) } } }))
      else if (kind === 'size') setWorkspace((w) => ({ ...w, float: { ...w.float, [id]: { ...r0, w: r0.w + dx, h: r0.h + dy } } }))
      else setWorkspace((w) => ({ ...w, width: { ...w.width, [mode === 'left' ? 'left' : 'right']: w0 + (mode === 'left' ? dx : -dx) } }))
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      app?.classList.remove('resizing')
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  const dock = (m: DockMode) => setWorkspace((w) => ({ ...w, mode: { ...w.mode, [id]: m }, float: m === 'float' && !w.float[id] ? { ...w.float, [id]: rect } : w.float }))
  const w = mode === 'left' ? ws.width.left : ws.width.right
  const style: import('react').CSSProperties =
    mode === 'float' ? { left: rect.x, top: rect.y, width: rect.w, height: rect.h } : { width: wide ? Math.max(w, 460) : w }
  return (
    <div
      className={`pop dock-${mode}${open ? ' in' : ''}${wide ? ' wide' : ''}`}
      style={style}
      data-dock={mode}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {mode !== 'float' && <div className={`pop-edge ${mode}`} onPointerDown={(e) => dragStart(e, 'edge')} title={tr('拖曳調整寬度')} />}
      <div className="pop-head" onPointerDown={(e) => mode === 'float' && dragStart(e, 'move')} style={mode === 'float' ? { cursor: 'grab' } : undefined}>
        <Icon name={icon} size={16} />
        <h3>{title}</h3>
        <span className="grow" />
        <button className={`icon-btn sm${mode === 'left' ? ' on' : ''}`} onClick={() => dock('left')} title={tr('停靠到左側')}>◧</button>
        <button className={`icon-btn sm${mode === 'float' ? ' on' : ''}`} onClick={() => dock('float')} title={tr('浮動視窗（可拖曳、縮放）')}>❐</button>
        <button className={`icon-btn sm${mode === 'right' ? ' on' : ''}`} onClick={() => dock('right')} title={tr('停靠到右側')}>◨</button>
        <button className="icon-btn sm" onClick={onClose} title={tr('關閉')}>
          <Icon name="close" size={14} />
        </button>
      </div>
      <div className="pop-body">{children}</div>
      {mode === 'float' && <div className="pop-size" onPointerDown={(e) => dragStart(e, 'size')} title={tr('拖曳縮放')} />}
    </div>
  )
}

export const Ring = ({ value, size = 120, children }: { value: number; size?: number; children?: ReactNode }) => {
  const r = size / 2 - 7
  const c = 2 * Math.PI * r
  return (
    <div className="ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle cx={size / 2} cy={size / 2} r={r} className="ring-bg" />
        <circle
          cx={size / 2} cy={size / 2} r={r} className="ring-fg"
          strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(1, Math.max(0, value)))}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <div className="ring-in">{children}</div>
    </div>
  )
}

/* ------------------------------ 時光機 ------------------------------ */

export const fmtTime = (ts: number) => {
  const d = new Date(ts)
  const today = dayKey() === dayKey(d)
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  return today ? `今天 ${hm}` : `${d.getMonth() + 1}/${d.getDate()} ${hm}`
}

export function HistoryPanel({
  path, current, onRestore, onMilestone
}: { path: string | null; current: () => string; onRestore(content: string): void; onMilestone(): Promise<void> }) {
  const [items, setItems] = useState<HistoryItem[] | null>(null)
  const [idx, setIdx] = useState(0)
  const [text, setText] = useState<string | null>(null)
  const cur = useMemo(() => current(), [current, items])
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let live = true
    if (!path) {
      setItems([])
      return
    }
    window.api.historyList(path).then((l) => {
      if (!live) return
      setItems(l)
      setIdx(Math.max(0, l.length - 1))
    })
    return () => {
      live = false
    }
  }, [path, reload])

  const sel = items?.[idx]
  useEffect(() => {
    let live = true
    setText(null)
    if (path && sel) window.api.historyRead(path, sel.ts).then((t) => live && setText(t))
    return () => {
      live = false
    }
  }, [path, sel?.ts])

  if (!path) return <p className="pop-empty">{tr('先儲存檔案，才會開始記錄版本。')}</p>
  if (!items) return <p className="pop-empty">{tr('讀取中…')}</p>
  if (!items.length) return <p className="pop-empty">{tr('還沒有歷史版本。每次儲存都會留下快照（內容相同不重複記錄）。')}</p>

  const curLines = new Set(cur.split('\n'))
  const lines = (text ?? '').split('\n')
  const changed = lines.filter((l) => l.trim() && !curLines.has(l)).length
  return (
    <>
      <div className="hist-meta">
        <b>{sel ? fmtTime(sel.ts) : ''}{sel?.tag ? ` · ★ ${sel.tag}` : ''}</b>
        <span>
          第 {idx + 1} / {items.length} 版 · {sel ? Math.round(sel.size / 100) / 10 : 0} KB
        </span>
      </div>
      {items.some((x) => x.tag) && (
        <div className="chips">
          {items.map((x, i) => x.tag && (
            <button key={x.ts} className={`chip${i === idx ? ' on' : ''}`} onClick={() => setIdx(i)}>★ {x.tag}</button>
          ))}
        </div>
      )}
      <input
        type="range" className="hist-slider" min={0} max={items.length - 1} step={1} value={idx}
        onChange={(e) => setIdx(+e.target.value)}
      />
      <div className="hist-hint">{changed ? `與目前版本相比有 ${changed} 行內容不同（以綠色標出）` : '與目前版本相同'}</div>
      <pre className="hist-view">
        {text == null
          ? '…'
          : lines.slice(0, 400).map((l, i) => (
              <span key={i} className={l.trim() && !curLines.has(l) ? 'diff-add' : undefined}>
                {l}
                {'\n'}
              </span>
            ))}
      </pre>
      <div className="pop-actions">
        <button className="btn" disabled={text == null || text === cur} onClick={() => text != null && onRestore(text)}>
          {tr('還原到此版本')}
        </button>
        <button className="btn ghost" onClick={() => void onMilestone().then(() => setReload((n) => n + 1))}>
          {tr('標記目前為里程碑')}
        </button>
      </div>
    </>
  )
}

/* ------------------------------ 專注：番茄鐘 + 氛圍音 ------------------------------ */

const AMBIENT_ICON: Record<string, string> = {
  off: '🔇', white: '〰️', pink: '🌸', brown: '🟤', rain: '🌧️', ocean: '🌊', wind: '🍃', fire: '🔥', cafe: '☕', fan: '🌀', night: '🦗', forest: '🌲', stream: '💧'
}

type Scene = { name: string; kind: AmbientKind; volume: number }
const SCENE_KEY = 'fw-amb-scenes'
const loadScenes = (): Scene[] => {
  try {
    const v = JSON.parse(localStorage.getItem(SCENE_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x) => x && typeof x.name === 'string' && typeof x.kind === 'string' && typeof x.volume === 'number').slice(0, 24) : []
  } catch {
    return []
  }
}

export function AmbientPanel({ ambient, setAmbientKind }: { ambient: AmbientKind; setAmbientKind(k: AmbientKind): void }) {
  const [vol, setVol] = useState(0.35)
  const [files, setFiles] = useState<Record<string, 'user' | 'bundled'>>(ambientFiles)
  const [real, setReal] = useState<boolean | null>(false)
  const volRef = useRef(vol)
  volRef.current = vol
  useEffect(() => {
    let live = true
    void refreshAmbientFiles().then((f) => live && setFiles(f))
    return () => { live = false }
  }, [])
  useEffect(() => {
    let live = true
    void setAmbient(ambient, volRef.current).then((r) => live && setReal(r))
    return () => { live = false }
  }, [ambient, files])
  const has = ambient in files
  const [scenes, setScenes] = useState<Scene[]>(loadScenes)
  const saveScenes = (l: Scene[]) => {
    setScenes(l)
    try { localStorage.setItem(SCENE_KEY, JSON.stringify(l)) } catch { /* ignore */ }
  }
  return (
    <div className="snd-stack">
      <section className="snd-card">
        <div className="snd-card-h">{tr('環境音')}</div>
        <div className="amb-grid">
          {AMBIENT_LIST.map((a) => (
            <button key={a.k} className={`amb-card${ambient === a.k ? ' on' : ''}`} onClick={() => setAmbientKind(a.k)} aria-pressed={ambient === a.k}>
              <span className="amb-ico">{AMBIENT_ICON[a.k] ?? '♪'}</span>
              <span className="amb-name">{tr(a.label)}</span>
              {a.k in files && <span className="amb-dot" title={tr('有真實錄音')} />}
            </button>
          ))}
        </div>
        <div className="hist-hint">{tr('● 表示有真實錄音。沒有錄音的種類是軟體合成的，聽起來比較單調。')}</div>
      </section>
      <section className="snd-card">
        <div className="snd-card-h">{tr('我的場景')}</div>
        <div className="chips">
          {scenes.map((sc, i) => (
            <span key={i} className="chip scene-chip">
              <button className="scene-go" onClick={() => { setAmbientKind(sc.kind); setVol(sc.volume); setAmbientVolume(sc.volume) }}>{sc.name}</button>
              <button className="scene-x" aria-label={tr('刪除')} onClick={() => saveScenes(scenes.filter((_, j) => j !== i))}>×</button>
            </span>
          ))}
          {scenes.length === 0 && <span className="hist-hint">{tr('把目前的環境音和音量存成場景，之後一鍵切換。')}</span>}
        </div>
        <div className="pop-actions">
          <button className="btn ghost" disabled={ambient === 'off'} onClick={() => {
            const label = tr(AMBIENT_LIST.find((a) => a.k === ambient)?.label ?? '')
            saveScenes([...scenes, { name: `${label} ${Math.round(vol * 100)}%`, kind: ambient, volume: vol }].slice(-24))
          }}>{tr('存成場景')}</button>
        </div>
      </section>
      <section className="snd-card">
        <label className="mus-vol">{tr('音量')}
          <input
            type="range" min={0} max={1} step={0.01} value={vol}
            onChange={(e) => {
              setVol(+e.target.value)
              setAmbientVolume(+e.target.value)
            }}
          />
        </label>
        {ambient !== 'off' && real === null && <div className="hist-hint">{trf('「{0}」沒有錄音檔就不會有聲音，請按下面的「匯入錄音」。', tr(AMBIENT_LIST.find((a) => a.k === ambient)?.label ?? ''))}</div>}
        {ambient !== 'off' && (
          <div className="pop-actions">
            <button className="btn ghost" onClick={async () => { if (await window.api.ambientImport(ambient)) setFiles(await refreshAmbientFiles()) }}>{tr('匯入錄音')}</button>
            {files[ambient] === 'user' && (
              <button className="btn ghost" onClick={async () => { await window.api.ambientRemove(ambient); setFiles(await refreshAmbientFiles()) }}>{tr('移除我匯入的錄音')}</button>
            )}
          </div>
        )}
        {ambient !== 'off' && has && <div className="hist-hint">{trf('目前播放：{0}（循環）', files[ambient] === 'user' ? tr('你匯入的錄音') : tr('內建錄音'))}</div>}
      </section>
    </div>
  )
}

/* ------------------------------ AI 改寫 ------------------------------ */

const AI_PRESETS: { label: string; prompt: string; cont?: boolean }[] = [
  { label: '潤色', prompt: '潤色以下文字，使表達更流暢自然，保持原意與語言。' },
  { label: '精簡', prompt: '把以下文字精簡到原來約一半的長度，保留關鍵資訊。' },
  { label: '續寫', prompt: '接著以下文字繼續往下寫一段（約 150～300 字），語氣、人稱與語言保持一致；只輸出新寫的內容，不要重複原文。', cont: true },
  { label: '擴寫', prompt: '在不編造事實的前提下，把以下文字擴寫得更充實。' },
  { label: '修正錯字語法', prompt: '只修正以下文字的錯字、標點與語法錯誤，不改變用詞與風格。' },
  { label: '翻成英文', prompt: '把以下文字翻譯成自然的英文。' },
  { label: '翻成中文', prompt: '把以下文字翻譯成自然的繁體中文。' }
]

export function AiPanel({
  selection, before, prefs, update, onApply, onAppend
}: {
  selection: string
  /** 游標前的文字，沒選取時續寫用它當上文 */
  before: string
  prefs: AiPrefs
  update(patch: Partial<AiPrefs>): void
  onApply(md: string): void
  /** 插在選取內容（或游標）之後，不取代原文 */
  onAppend(md: string): void
}) {
  const [custom, setCustom] = useState('')
  const [busy, setBusy] = useState(false)
  const [out, setOut] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [last, setLast] = useState<{ in: number; out: number } | null>(null)
  const cfg = resolveAi(prefs)

  const source = selection || before
  const run = async (instruction: string, useBefore = false) => {
    if (!instruction.trim() || busy || cfg.missing) return
    const text = selection || (useBefore ? before : '')
    if (!text.trim()) return
    setBusy(true)
    setErr(null)
    setOut(null)
    const r = await window.api.aiRewrite({
      kind: cfg.kind, baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, maxTokens: cfg.maxTokens, instruction, text
    })
    setBusy(false)
    if ('error' in r) setErr(r.error)
    else {
      setOut(r.text.trim())
      if (r.usage && (r.usage.in || r.usage.out)) {
        recordUsage(cfg.provider.id, r.usage, dayKey())
        setLast(r.usage)
      }
    }
  }

  return (
    <>
      <AiSetup s={prefs} update={update} compact />
      {cfg.missing && <p className="pop-empty">{cfg.missing}。</p>}
      {!source ? (
        <p className="pop-empty">{tr('先在編輯器中選取一段文字（或把游標放在想續寫的地方），再打開這個面板。')}</p>
      ) : (
        <>
          <div className="ai-src">
            {selection ? '' : '（未選取：以游標前的文字當上文，只能用「續寫」）\n'}
            {source.length > 260 ? `${selection ? source.slice(0, 260) : '…' + source.slice(-260)}${selection ? '…' : ''}` : source}
          </div>
          <div className="chips">
            {AI_PRESETS.filter((p) => selection || p.cont).map((p) => (
              <button key={p.label} className="chip" disabled={busy || !!cfg.missing} onClick={() => void run(p.prompt, !!p.cont)}>
                {tr(p.label)}
              </button>
            ))}
          </div>
          {selection && (
            <div className="ai-row">
              <input
                className="ai-input" placeholder={tr('或輸入自訂指示，Enter 送出')} value={custom}
                onChange={(e) => setCustom(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && void run(custom)}
              />
            </div>
          )}
          {cfg.missing && <div className="ai-err">需要先設定 AI：{cfg.missing}</div>}
          {busy && <div className="ai-busy"><i /><span>{trf('{0} 正在處理…', cfg.provider.label)}</span></div>}
          {err && <div className="ai-err">{err}</div>}
          {out && (
            <>
              <div className="ai-out">{out}</div>
              {last && <div className="hist-hint">本次用量：輸入 {fmtTokens(last.in)}、輸出 {fmtTokens(last.out)} tokens</div>}
              <div className="pop-actions">
                {selection && <button className="btn" onClick={() => onApply(out)}>{tr('取代選取內容')}</button>}
                <button className={`btn${selection ? ' ghost' : ''}`} onClick={() => onAppend(out)}>{tr('接在後面插入')}</button>
                <button className="btn ghost" onClick={() => void navigator.clipboard.writeText(out)}>{tr('複製')}</button>
              </div>
            </>
          )}
        </>
      )}
    </>
  )
}

/* ------------------------------ 連結與反向連結 ------------------------------ */

export function LinksPanel({
  folder, docPath, md, onOpenLink, onOpenHit, onGraph, onInsert
}: {
  folder: string | null
  docPath: string | null
  md: string
  onOpenLink(name: string): void
  onOpenHit(path: string): void
  onGraph(): void
  onInsert(): void
}) {
  const [hits, setHits] = useState<SearchHit[] | null>(null)
  const [hop, setHop] = useState<{ shared: RelatedNote[]; out: RelatedNote[] } | null>(null)
  const stem = docPath ? stripExt(basename(docPath)) : null
  const outgoing = useMemo(() => {
    const set = new Set<string>()
    for (const m of md.matchAll(/\[\[([^[\]\n]{1,120})\]\]/g)) set.add(m[1].split('|')[0].trim())
    return [...set]
  }, [md])

  useEffect(() => {
    let live = true
    setHits(null)
    if (!folder || !stem) return
    window.api.searchFolder(folder, `[[${stem}`).then((h) => {
      if (!live) return
      // 同一檔案只列一次，排除自己
      const seen = new Set<string>()
      setHits(h.filter((x) => x.path !== docPath && !seen.has(x.path) && !!seen.add(x.path)))
    })
    return () => {
      live = false
    }
  }, [folder, stem, docPath])

  // 二跳：只讀有限數量的檔案，避免大型資料夾卡住
  useEffect(() => {
    let live = true
    setHop(null)
    if (!folder || !stem) return
    void (async () => {
      const direct = extractLinks(md)
      const byTarget: Record<string, string[]> = {}
      for (const t of direct.slice(0, 12)) {
        const h = await window.api.searchFolder(folder, `[[${t}`)
        byTarget[t] = h.map((x) => stripExt(x.name))
      }
      const back = (await window.api.searchFolder(folder, `[[${stem}`)).filter((x) => x.path !== docPath)
      const backlinks: Record<string, string[]> = {}
      for (const b of [...new Map(back.map((x) => [x.path, x])).values()].slice(0, 20)) {
        const f = await window.api.readFile(b.path)
        if (f) backlinks[stripExt(b.name)] = extractLinks(f.content)
      }
      if (live) setHop({ shared: sharedTargets(stem, byTarget).slice(0, 12), out: twoHopOut(stem, direct, backlinks).slice(0, 12) })
    })()
    return () => {
      live = false
    }
  }, [folder, stem, docPath, md])

  return (
    <>
      <div className="link-intro">
        <b>{tr('這是什麼？')}</b>
        <p>{tr('在文中寫 [[筆記名稱]]，就能連到同一個資料夾裡的另一篇筆記；點擊即可開啟，不存在會自動建立。')}</p>
        <p>{tr('反過來，別的筆記只要連到本文，就會出現在下方的「反向連結」。它和插入頁籤的「鏈接」（網址超連結）不同：筆記連結只在你的筆記之間跳轉。')}</p>
        <p>{tr('小提示：在編輯區選取文字，按「插入筆記連結」，就會把選取的文字變成連結。')}</p>
      </div>
      <div className="pop-actions">
        <button className="btn" onClick={onInsert}>{tr('插入筆記連結 [[ ]]')}</button>
        <button className="btn ghost" onClick={onGraph}>{tr('開啟關係圖')}</button>
      </div>
      <div className="hist-hint">{tr('本文連出（點擊開啟，不存在則建立）')}</div>
      <div className="link-list">
        {outgoing.length ? (
          outgoing.map((n) => (
            <button key={n} onClick={() => onOpenLink(n)}>[[{n}]]</button>
          ))
        ) : (
          <span className="pop-empty">{tr('在文中輸入 [[筆記名稱]] 即可建立連結。')}</span>
        )}
      </div>
      <div className="set-sep" />
      <div className="hist-hint">{tr('反向連結（其他筆記指向本文）')}</div>
      {!folder || !stem ? (
        <p className="pop-empty">{tr('開啟資料夾並儲存檔案後可用。')}</p>
      ) : hits == null ? (
        <p className="pop-empty">{tr('搜尋中…')}</p>
      ) : hits.length ? (
        <div className="link-list col">
          {hits.map((h) => (
            <button key={h.path} onClick={() => onOpenHit(h.path)}>
              <b>{stripExt(h.name)}</b>
              <small>{h.text.trim().slice(0, 80)}</small>
            </button>
          ))}
        </div>
      ) : (
        <p className="pop-empty">{tr('目前沒有其他筆記連到這裡。')}</p>
      )}
      {folder && stem && (
        <>
          <div className="set-sep" />
          <div className="hist-hint">{tr('二跳關係：與本文引用相同對象的筆記')}</div>
          {hop == null ? (
            <p className="pop-empty">{tr('計算中…')}</p>
          ) : hop.shared.length ? (
            <div className="link-list col">
              {hop.shared.map((r) => (
                <button key={r.stem} onClick={() => onOpenLink(r.stem)}>
                  <b>{r.stem}</b>
                  <small>共同連到 {r.via.map((v) => `[[${v}]]`).join('、')}</small>
                </button>
              ))}
            </div>
          ) : (
            <p className="pop-empty">{tr('沒有找到。')}</p>
          )}
          <div className="hist-hint">{tr('二跳關係：經由反向連結再連出的筆記')}</div>
          {hop && hop.out.length > 0 && (
            <div className="link-list col">
              {hop.out.map((r) => (
                <button key={r.stem} onClick={() => onOpenLink(r.stem)}>
                  <b>[[{r.stem}]]</b>
                  <small>經由 {r.via.map((v) => `[[${v}]]`).join('、')}</small>
                </button>
              ))}
            </div>
          )}
          {hop && hop.out.length === 0 && <p className="pop-empty">{tr('沒有找到。')}</p>}
        </>
      )}
    </>
  )
}

export function TasksPanel({ md, onJump }: { md: string; onJump(text: string): void }) {
  const tasks = useMemo(() => collectTasks(md), [md])
  const open = tasks.filter((t) => !t.checked)
  const done = tasks.length - open.length
  return (
    <>
      <div className="hist-hint">
        {tasks.length ? `待辦 ${open.length} 項，已完成 ${done} 項（點擊跳到該行）` : '這份文件還沒有 - [ ] 任務'}
      </div>
      <div className="link-list task-list">
        {open.map((t) => (
          <button key={t.line} onClick={() => onJump(t.text)}>{t.text}</button>
        ))}
      </div>
    </>
  )
}
