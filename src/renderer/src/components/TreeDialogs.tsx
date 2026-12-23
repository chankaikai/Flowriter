import { useRef, useState } from 'react'
import { tr, trf } from '@/lib/i18n'
import { BATCH_KINDS, exportBatch, type BatchKind } from '@/lib/batchExport'
import { basename, stripExt } from '@/lib/path'

export interface MergeItem {
  path: string
}

/** 合併文件：排好順序再合併。可以拖曳列、也可以用上下箭頭調整。 */
export function MergeDialog({
  items,
  onClose,
  onMerge
}: {
  items: MergeItem[]
  onClose(): void
  onMerge(paths: string[], name: string): Promise<void>
}) {
  const [list, setList] = useState(items)
  const [name, setName] = useState(tr('合併文件'))
  const [busy, setBusy] = useState(false)
  const [drag, setDrag] = useState<number | null>(null)
  const [over, setOver] = useState<number | null>(null)
  const move = (from: number, to: number) => {
    if (to < 0 || to >= list.length || from === to) return
    const next = [...list]
    const [it] = next.splice(from, 1)
    next.splice(to, 0, it)
    setList(next)
  }
  const go = async () => {
    if (busy || !name.trim()) return
    setBusy(true)
    try {
      await onMerge(list.map((i) => i.path), name.trim())
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="xp-overlay" onMouseDown={() => !busy && onClose()}>
      <div className="td-dlg" onMouseDown={(e) => e.stopPropagation()}>
        <h3>{tr('合併文件')}</h3>
        <p className="td-hint">{tr('拖曳或用箭頭調整順序，上面的排在前面。圖片、標注、語音等資料會一起合併到新文件的 resource 資料夾。')}</p>
        <div className="td-list">
          {list.map((it, i) => (
            <div
              key={it.path}
              className={`td-item${over === i && drag !== null && drag !== i ? ' over' : ''}${drag === i ? ' drag' : ''}`}
              draggable
              onDragStart={() => setDrag(i)}
              onDragOver={(e) => { e.preventDefault(); setOver(i) }}
              onDrop={(e) => { e.preventDefault(); if (drag !== null) move(drag, i); setDrag(null); setOver(null) }}
              onDragEnd={() => { setDrag(null); setOver(null) }}
            >
              <span className="td-grip">⠿</span>
              <span className="td-no">{i + 1}</span>
              <span className="td-name" title={it.path}>{stripExt(basename(it.path))}</span>
              <button className="btn ghost sm" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={tr('上移')}>↑</button>
              <button className="btn ghost sm" onClick={() => move(i, i + 1)} disabled={i === list.length - 1} aria-label={tr('下移')}>↓</button>
            </div>
          ))}
        </div>
        <label className="td-field">{tr('合併後的檔名')}
          <input value={name} onChange={(e) => setName(e.target.value)} spellCheck={false} />
        </label>
        <div className="xp-actions">
          <span className="grow" />
          <button className="btn ghost" onClick={onClose} disabled={busy}>{tr('取消')}</button>
          <button className="btn" onClick={() => void go()} disabled={busy || !name.trim()}>{busy ? tr('處理中…') : tr('合併')}</button>
        </div>
      </div>
    </div>
  )
}

/** 分別匯出：選格式，再選輸出資料夾，每個文件各自輸出一份。 */
export function BatchExportDialog({
  paths,
  titleOn,
  onClose
}: {
  paths: string[]
  titleOn: boolean
  onClose(): void
}) {
  const [kinds, setKinds] = useState<Set<BatchKind>>(new Set(['html']))
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const alive = useRef(true)
  const toggle = (k: BatchKind) =>
    setKinds((prev) => {
      const n = new Set(prev)
      if (n.has(k)) n.delete(k)
      else n.add(k)
      return n
    })
  const go = async () => {
    const dir = await window.api.openFolder()
    if (!dir) return
    setBusy(true)
    try {
      const r = await exportBatch(paths, [...kinds], dir, titleOn, (d, t, n) => alive.current && setMsg(`${d}/${t} ${n}`))
      setMsg(trf('完成：成功 {0} 個，失敗 {1} 個', r.ok, r.fail))
      window.api.reveal(dir)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="xp-overlay" onMouseDown={() => !busy && onClose()}>
      <div className="td-dlg" onMouseDown={(e) => e.stopPropagation()}>
        <h3>{tr('分別匯出')}</h3>
        <p className="td-hint">{trf('共 {0} 個文件，每個文件各輸出一份到你選的資料夾。', paths.length)}</p>
        <div className="td-kinds">
          {BATCH_KINDS.map((k) => (
            <label key={k.kind} className="xp-check">
              <input type="checkbox" checked={kinds.has(k.kind)} onChange={() => toggle(k.kind)} disabled={busy} />
              {tr(k.label)}
            </label>
          ))}
        </div>
        {msg && <div className="hist-hint">{msg}</div>}
        <div className="xp-actions">
          <span className="grow" />
          <button className="btn ghost" onClick={() => { alive.current = false; onClose() }} disabled={busy}>{tr('關閉')}</button>
          <button className="btn" onClick={() => void go()} disabled={busy || kinds.size === 0}>{busy ? tr('處理中…') : tr('選擇資料夾並匯出')}</button>
        </div>
      </div>
    </div>
  )
}
