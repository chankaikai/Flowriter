import { useEffect, useState } from 'react'
import { tr, trf } from '@/lib/i18n'
import { confirmBox } from '@/lib/confirm'
import { fmtTime } from './Panels'

export const HIST_MIN = 10
export const HIST_MAX = 2000
export const clampKeep = (n: number): number => Math.max(HIST_MIN, Math.min(HIST_MAX, Math.floor(Number.isFinite(n) ? n : 200)))

/** 版本數量達到上限、即將覆蓋最舊版本時的警告（三個按鈕）；「調整容量」會再開一個顯示目前值與新值的小視窗。 */
export function CapacityDialog({
  keep, onAdjust, onConfirm, onCancel
}: { keep: number; onAdjust(next: number): void; onConfirm(): void; onCancel(): void }) {
  const [adjusting, setAdjusting] = useState(false)
  const [val, setVal] = useState(String(Math.min(HIST_MAX, keep + 100)))
  const next = clampKeep(Number(val))
  if (adjusting) {
    return (
      <div className="prompt-scrim" onMouseDown={() => setAdjusting(false)}>
        <div className="prompt-box" onMouseDown={(e) => e.stopPropagation()}>
          <h3>{tr('調整版本容量')}</h3>
          <p className="hist-hint">{trf('目前容量：{0} 個版本（可設 {1}–{2}）', keep, HIST_MIN, HIST_MAX)}</p>
          <label className="ai-grid" style={{ display: 'block' }}>
            <span>{tr('新的容量')}</span>
            <input
              className="ai-input" type="number" min={HIST_MIN} max={HIST_MAX} autoFocus value={val}
              onChange={(e) => setVal(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return
                if (e.key === 'Enter') onAdjust(next)
                if (e.key === 'Escape') setAdjusting(false)
              }}
            />
          </label>
          <p className="hist-hint">{trf('{0} → {1}', keep, next)}</p>
          <div className="pop-actions">
            <button className="btn" onClick={() => onAdjust(next)}>{tr('確定')}</button>
            <button className="btn ghost" onClick={() => setAdjusting(false)}>{tr('取消')}</button>
          </div>
        </div>
      </div>
    )
  }
  return (
    <div className="prompt-scrim" onMouseDown={onCancel}>
      <div className="prompt-box" onMouseDown={(e) => e.stopPropagation()}>
        <h3>{tr('版本數量已達上限')}</h3>
        <p className="hist-hint">{trf('這份文件已有 {0} 個版本。繼續儲存快照會覆蓋最舊的版本（標了星號的里程碑不會被覆蓋）。', keep)}</p>
        <div className="pop-actions">
          <button className="btn ghost" onClick={() => setAdjusting(true)}>{tr('調整容量')}</button>
          <button className="btn" onClick={onConfirm}>{tr('確認覆蓋')}</button>
          <button className="btn ghost" onClick={onCancel}>{tr('取消')}</button>
        </div>
      </div>
    </div>
  )
}

/** 版本管理：勾選刪除、全選、清空這份文件的所有版本（皆不可復原，需二次確認）。 */
export function VersionManager({ path, onChanged }: { path: string | null; onChanged?(): void }) {
  const [items, setItems] = useState<{ ts: number; size: number; tag?: string }[] | null>(null)
  const [pick, setPick] = useState<Set<number>>(new Set())
  const [rev, setRev] = useState(0)
  useEffect(() => {
    let live = true
    setPick(new Set())
    if (!path) return setItems([])
    void window.api.historyList(path).then((l) => live && setItems([...l].reverse()))
    return () => {
      live = false
    }
  }, [path, rev])
  if (!path) return <p className="hist-hint">{tr('先儲存檔案，才會開始記錄版本。')}</p>
  if (!items) return <p className="hist-hint">{tr('讀取中…')}</p>
  const done = () => {
    setRev((n) => n + 1)
    onChanged?.()
    window.dispatchEvent(new Event('flowriter:history-changed'))
  }
  const del = async () => {
    if (!pick.size) return
    if (!(await confirmBox(trf('要刪除選取的 {0} 個版本嗎？\n刪除後無法復原。', pick.size), tr('繼續')))) return
    if (!(await confirmBox(tr('再確認一次：這些版本會永久刪除。'), tr('永久刪除')))) return
    await window.api.historyDelete(path, [...pick])
    done()
  }
  const clearAll = async () => {
    if (!items.length) return
    if (!(await confirmBox(trf('要清空這份文件的全部 {0} 個版本嗎？\n目前的文件內容不受影響，但所有歷史快照（含里程碑）都會消失。', items.length), tr('繼續')))) return
    if (!(await confirmBox(tr('再確認一次：清空後無法復原。'), tr('全部清空')))) return
    await window.api.historyClear(path)
    done()
  }
  const toggle = (ts: number) =>
    setPick((s) => {
      const n = new Set(s)
      if (n.has(ts)) n.delete(ts)
      else n.add(ts)
      return n
    })
  return (
    <div className="ver-admin">
      <div className="pop-actions">
        <button className="btn ghost" onClick={() => setPick(pick.size === items.length ? new Set() : new Set(items.map((x) => x.ts)))}>
          {pick.size === items.length && items.length ? tr('取消全選') : tr('全選')}
        </button>
        <button className="btn" disabled={!pick.size} onClick={() => void del()}>{trf('刪除選取（{0}）', pick.size)}</button>
        <button className="btn ghost" disabled={!items.length} onClick={() => void clearAll()}>{tr('清空這份文件的版本')}</button>
      </div>
      <div className="ver-list">
        {items.length === 0 && <p className="hist-hint">{tr('還沒有歷史版本。')}</p>}
        {items.map((x) => (
          <label key={x.ts} className="clip-pick">
            <input type="checkbox" checked={pick.has(x.ts)} onChange={() => toggle(x.ts)} />
            {fmtTime(x.ts)} · {Math.round(x.size / 100) / 10} KB{x.tag ? ` · ★ ${x.tag}` : ''}
          </label>
        ))}
      </div>
    </div>
  )
}

/** 「頁面」小工具：數字輸入＋說明（0 表示不限） */
export function DaysField({ label, value, onChange }: { label: string; value: number; onChange(v: number): void }) {
  return (
    <label>
      <span>{label}</span>
      <input
        className="ai-input" type="number" min={0} max={3650} value={value}
        onChange={(e) => onChange(Math.max(0, Math.min(3650, Math.floor(+e.target.value || 0))))}
      />
    </label>
  )
}
