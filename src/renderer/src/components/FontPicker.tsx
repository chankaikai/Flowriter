import { useEffect, useMemo, useState } from 'react'
import { tr } from '@/lib/i18n'
import { loadCustomFonts } from '@/lib/customFonts'
import { FONT_SLOTS, filterFonts, systemFonts, type FontMap, type FontSlot } from '@/lib/fonts'

/** 逐元素字型：每一列整列都能點；點開後可搜尋系統字型。 */
export function FontMapEditor({ value, onChange }: { value: FontMap; onChange(v: FontMap): void }) {
  const [open, setOpen] = useState<FontSlot | null>(null)
  const [all, setAll] = useState<string[]>([])
  const [kw, setKw] = useState('')
  useEffect(() => {
    if (open && !all.length) void Promise.all([loadCustomFonts(), systemFonts()]).then(([c, sys]) => setAll([...c, ...sys.filter((f) => !c.includes(f))]))
  }, [open, all.length])
  const list = useMemo(() => filterFonts(all, kw).slice(0, 300), [all, kw])
  const set = (slot: FontSlot, name: string) => {
    const n = { ...value }
    if (name) n[slot] = name
    else delete n[slot]
    onChange(n)
  }
  return (
    <div className="fontmap">
      {FONT_SLOTS.map((s) => (
        <div key={s.id} className="fm-row-wrap">
          <button className={`fm-row${open === s.id ? ' on' : ''}`} onClick={() => { setOpen(open === s.id ? null : s.id); setKw('') }}>
            <span>{tr(s.label)}</span>
            <span className="fm-cur" style={value[s.id] ? { fontFamily: `"${value[s.id]}"` } : undefined}>{value[s.id] || tr('跟隨預設')}</span>
          </button>
          {open === s.id && (
            <div className="fm-pop">
              <input className="ai-input" autoFocus placeholder={tr('搜尋字型…')} value={kw} onChange={(e) => setKw(e.target.value)} />
              <div className="fm-list">
                <button className="fm-opt" onClick={() => { set(s.id, ''); setOpen(null) }}>{tr('跟隨預設')}</button>
                {list.map((f) => (
                  <button key={f} className={`fm-opt${value[s.id] === f ? ' on' : ''}`} style={{ fontFamily: `"${f}"` }} onClick={() => { set(s.id, f); setOpen(null) }}>
                    {f} <small>{tr('字型預覽 Aa 永')}</small>
                  </button>
                ))}
                {!list.length && <p className="hist-hint">{tr('沒有符合的字型')}</p>}
              </div>
            </div>
          )}
        </div>
      ))}
      <p className="hist-hint">{tr('只影響渲染模式；使用你電腦上已安裝的字型。')}</p>
    </div>
  )
}
