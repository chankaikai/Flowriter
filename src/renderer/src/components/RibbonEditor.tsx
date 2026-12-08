import { RIBBON } from '@/lib/menus'
import { arrangeItems, groupKey, moveInOrder } from '@/lib/ribbonLayout'
import type { Settings } from '@/lib/settings'
import type { Cmd } from '@/lib/commands'
import { tr } from '@/lib/i18n'

/** 設定裡的「工具欄」編輯器：每個群組可隱藏按鈕、上下調整順序。 */
export function RibbonEditor({ settings, update, commands }: { settings: Settings; update(p: Partial<Settings>): void; commands: Cmd[] }) {
  const hidden = settings.ribbonHidden ?? []
  const order = settings.ribbonOrder ?? {}
  const name = (it: { cmd: string; label?: string }) => (it.label ? tr(it.label) : tr(commands.find((c) => c.id === it.cmd)?.title ?? it.cmd))
  const toggle = (cmd: string) => update({ ribbonHidden: hidden.includes(cmd) ? hidden.filter((c) => c !== cmd) : [...hidden, cmd] })
  return (
    <div className="rbe">
      {RIBBON.map((t) => (
        <details key={t.id} className="ver-details">
          <summary>{tr(t.label)}</summary>
          {t.groups.map((g) => {
            const key = groupKey(t.id, g.label)
            // 編輯時看到的是「含隱藏項」的完整順序
            const full = arrangeItems(g.items, key, { hidden: [], order })
            const ids = full.map((i) => i.cmd)
            return (
              <div key={key} className="rbe-group">
                <div className="set-label">{tr(g.label)}</div>
                {full.map((it) => (
                  <div key={it.cmd} className="rbe-row">
                    <label>
                      <input type="checkbox" checked={!hidden.includes(it.cmd)} onChange={() => toggle(it.cmd)} />
                      <span>{name(it)}</span>
                    </label>
                    <span className="grow" />
                    <button className="icon-btn sm" aria-label={tr('上移')} disabled={ids[0] === it.cmd} onClick={() => update({ ribbonOrder: { ...order, [key]: moveInOrder(ids, it.cmd, -1) } })}>↑</button>
                    <button className="icon-btn sm" aria-label={tr('下移')} disabled={ids[ids.length - 1] === it.cmd} onClick={() => update({ ribbonOrder: { ...order, [key]: moveInOrder(ids, it.cmd, 1) } })}>↓</button>
                  </div>
                ))}
              </div>
            )
          })}
        </details>
      ))}
      <div className="pop-actions">
        <button className="btn ghost" onClick={() => update({ ribbonHidden: [], ribbonOrder: {} })}>{tr('還原預設')}</button>
      </div>
    </div>
  )
}
