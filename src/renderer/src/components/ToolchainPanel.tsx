import { useCallback, useEffect, useState } from 'react'
import type { NativeSource, ToolchainProgress, ToolchainStatus } from '../../../shared/native'
import { NATIVE_LANGS, loadSources, saveSources } from '@/lib/nativeSource'
import { nativeLang } from '../../../shared/native'
import { tr } from '@/lib/i18n'

const mb = (n: number) => `${(n / 1048576).toFixed(0)} MB`

/**
 * 設定 → 程式碼執行：每種語言選「用本機已裝的」或「用下載的免安裝工具包」，
 * 工具包可以在這裡一鍵下載（GitHub Release）、移除，也可以自己下載 zip 後解壓到指定資料夾。
 */
export function ToolchainPanel() {
  const api = window.api
  const [st, setSt] = useState<ToolchainStatus | null>(null)
  const [src, setSrc] = useState(loadSources)
  const [prog, setProg] = useState<ToolchainProgress | null>(null)
  const [err, setErr] = useState('')

  const refresh = useCallback(() => {
    void api.toolchainStatus?.().then(setSt).catch(() => setSt(null))
  }, [api])
  useEffect(() => {
    refresh()
    return api.onToolchainProgress?.((p) => {
      setProg(p)
      if (p.phase === 'done' || p.phase === 'error') refresh()
    })
  }, [api, refresh])

  if (!api.toolchainStatus) {
    return <div className="hist-hint">{tr('這個版本的程式碼執行使用本機已安裝的編譯器／解釋器（Electron 版）。免安裝工具包只在新版（Tauri）提供。')}</div>
  }

  const setSource = (lang: string, v: NativeSource) => {
    const n = { ...src, [lang]: v }
    setSrc(n)
    saveSources(n)
  }
  const install = async (id: string) => {
    setErr('')
    setProg({ id, phase: 'download', done: 0, total: 0 })
    try {
      await api.toolchainInstall?.(id)
    } catch (e) {
      setErr(String((e as Error)?.message ?? e))
    }
    refresh()
  }
  const remove = async (id: string) => {
    setErr('')
    try {
      await api.toolchainRemove?.(id)
    } catch (e) {
      setErr(String((e as Error)?.message ?? e))
    }
    refresh()
  }
  const toolFor = (lang: string) => st?.tools.find((t) => t.langs.includes(lang))
  const busy = !!st?.busy || (prog != null && prog.phase !== 'done' && prog.phase !== 'error')

  return (
    <>
      <div className="hist-hint">
        {tr('JavaScript、Python 不需要這些。其餘語言每種可以選：用你電腦上已裝好的，或用下載的免安裝版（解壓即用、不改系統、可隨時刪除）。')}
      </div>
      {NATIVE_LANGS.map((l) => {
        const t = toolFor(l)
        const label = nativeLang(l)?.label ?? l
        return (
          <div className="row" key={l}>
            <span>{label}</span>
            <select className="ai-input" value={src[l] ?? 'auto'} onChange={(e) => setSource(l, e.target.value as NativeSource)}>
              <option value="auto">{tr('自動（先用本機，找不到再用下載的）')}</option>
              <option value="system">{tr('只用本機已安裝的')}</option>
              <option value="bundled">{tr('只用下載的免安裝版')}</option>
            </select>
            <span className="hist-hint" style={{ minWidth: 70 }}>{t ? (t.installed ? `${tr('已下載')}${t.version ? ' ' + t.version : ''}` : tr('未下載')) : ''}</span>
          </div>
        )
      })}
      {st && !st.supported && <div className="hist-hint">{tr('免安裝工具包目前只提供 Windows（x64）；其他系統請安裝本機編譯器。')}</div>}
      {st?.supported && (
        <>
          <div className="xgroup" style={{ marginTop: 10 }}>{tr('免安裝工具包')}</div>
          {st.tools.map((t) => {
            const p = prog && prog.id === t.id && prog.phase !== 'done' ? prog : null
            const pct = p && p.phase === 'download' && p.total > 0 ? Math.min(100, Math.round((p.done / p.total) * 100)) : null
            return (
              <div className="row" key={t.id}>
                <span>
                  {t.name}
                  {t.requires.length > 0 && <span className="hist-hint"> {tr('（會一併下載 Zig）')}</span>}
                </span>
                <span className="hist-hint">
                  {p ? (p.phase === 'unpack' ? tr('解壓中…') : pct != null ? `${pct}%（${mb(p.done)} / ${mb(p.total)}）` : tr('下載中…')) : t.installed ? `${tr('已下載')}${t.version ? ' ' + t.version : ''}` : tr('未下載')}
                </span>
                {t.installed ? (
                  <button className="btn" disabled={busy} onClick={() => void remove(t.id)}>{tr('移除')}</button>
                ) : (
                  <button className="btn" disabled={busy} onClick={() => void install(t.id)}>{tr('下載')}</button>
                )}
              </div>
            )
          })}
          {err && <div className="hist-hint" style={{ color: 'var(--danger, #c0392b)' }}>{err}</div>}
          <div className="hist-hint">
            {tr('下載不順（例如連不上 GitHub）時，可以手動去發佈頁下載對應的 zip，解壓到下面這個資料夾裡、資料夾名稱用工具代號（zig、go、java、rust、ruby、php、perl、lua），重新打開這個設定就會顯示「已下載」。')}
          </div>
          <div className="row">
            <button className="btn" onClick={() => api.openExternal(st.page)}>{tr('打開 GitHub 下載頁')}</button>
            <button className="btn" onClick={() => void api.toolchainDir?.().then((d) => api.reveal(d))}>{tr('打開工具資料夾')}</button>
            <button className="btn" onClick={refresh}>{tr('重新檢查')}</button>
          </div>
          <div className="hist-hint" style={{ userSelect: 'text' }}>{st.dir}</div>
        </>
      )}
    </>
  )
}
