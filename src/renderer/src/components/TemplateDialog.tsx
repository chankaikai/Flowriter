import { useEffect, useMemo, useState } from 'react'
import { builtinTemplates, loadUserTemplates, removeUserTemplate, type Template } from '@/lib/templates'
import { confirmBox } from '@/lib/confirm'
import { tr, trf } from '@/lib/i18n'

/** 模板庫：左邊挑模板（內建／我的），右邊預覽，按「用這個新建」就開成一份新文件。 */
export function TemplateDialog({ onPick, onClose }: { onPick(md: string): void; onClose(): void }) {
  const [mine, setMine] = useState<Template[]>(() => loadUserTemplates())
  const builtin = useMemo(() => builtinTemplates(), [])
  const blank: Template = useMemo(() => ({ id: 'blank', name: tr('空白文件'), md: '', builtin: true }), [])
  const all = [blank, ...builtin, ...mine]
  const [sel, setSel] = useState('blank')
  const cur = all.find((t) => t.id === sel) ?? blank

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])

  const item = (t: Template) => (
    <button key={t.id} className={`tpl-item${sel === t.id ? ' on' : ''}`} onClick={() => setSel(t.id)} onDoubleClick={() => onPick(t.md)}>
      {t.name}
    </button>
  )
  return (
    <div className="prompt-scrim" onMouseDown={onClose}>
      <div className="prompt-box tpl-box" role="dialog" aria-modal="true" aria-label={tr('模板庫')} onMouseDown={(e) => e.stopPropagation()}>
        <h3>{tr('模板庫')}</h3>
        <div className="tpl-body">
          <div className="tpl-list">
            {item(blank)}
            <div className="tpl-sec">{tr('內建模板')}</div>
            {builtin.map(item)}
            <div className="tpl-sec">{tr('我的模板')}</div>
            {mine.length ? mine.map(item) : <div className="tpl-empty">{tr('還沒有自己的模板。用「檔案 → 把目前文件另存為模板」就會出現在這裡。')}</div>}
          </div>
          <pre className="tpl-preview">{cur.md || tr('（空白）')}</pre>
        </div>
        <div className="pop-actions">
          <button className="btn" onClick={() => onPick(cur.md)}>{tr('用這個新建')}</button>
          {!cur.builtin && (
            <button
              className="btn ghost"
              onClick={async () => {
                if (!(await confirmBox(trf('刪除模板「{0}」？', cur.name), tr('刪除')))) return
                removeUserTemplate(cur.id)
                setMine(loadUserTemplates())
                setSel('blank')
              }}
            >{tr('刪除')}</button>
          )}
          <button className="btn ghost" onClick={onClose}>{tr('取消')}</button>
        </div>
      </div>
    </div>
  )
}
