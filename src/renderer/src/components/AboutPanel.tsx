import { useEffect, useRef, useState } from 'react'
import { FEEDBACK_EMAIL, REPO_URL, type UpdateStatus } from '../../../shared/update'
import { tr, trf } from '@/lib/i18n'
import { CHANGELOG } from '@/lib/changelog'
import { clearErrors, diagReport, getErrors } from '@/lib/diag'

interface Props {
  version: string
  status: UpdateStatus
}

/** 更新狀態的一句話說明 */
export function updateText(s: UpdateStatus): string {
  switch (s.state) {
    case 'dev':
      return '開發模式不檢查更新'
    case 'checking':
      return '正在檢查更新…'
    case 'none':
      return '目前已是最新版本'
    case 'available':
      return `發現新版本 ${s.version ?? ''}`
    case 'downloading':
      return `正在下載新版本 ${s.version ?? ''}… ${s.percent ?? 0}%`
    case 'downloaded':
      return `新版本 ${s.version ?? ''} 已下載完成`
    case 'error':
      return `檢查更新失敗：${s.message ?? '未知錯誤'}`
    default:
      return ''
  }
}

/** 「關於 Flowriter」：版本、檢查更新、回饋信箱。 */
export function AboutPanel({ version, status, onAdmin }: Props & { onAdmin?: () => void }) {
  const [copied, setCopied] = useState(false)
  const [devId, setDevId] = useState('')
  const [devCopied, setDevCopied] = useState(false)
  useEffect(() => {
    void window.api.deviceId().then((d) => {
      if (d) return setDevId(d)
      // 讀不到硬體識別：用本機保存的隨機碼頂替（此時重灌系統會變）
      try {
        let r = localStorage.getItem('fw.devcode')
        if (!r) { r = 'FW-' + [0, 1, 2, 3].map(() => Math.floor(Math.random() * 65536).toString(16).padStart(4, '0')).join('-').toUpperCase(); localStorage.setItem('fw.devcode', r) }
        setDevId(r)
      } catch { /* ignore */ }
    })
  }, [])
  const [diagCopied, setDiagCopied] = useState(false)
  const [errCount, setErrCount] = useState(() => getErrors().length)
  const taps = useRef<number[]>([])
  // 連點版本號 7 次（4 秒內）：打開隱藏的管理員命令提示
  const tapVersion = (): void => {
    const now = Date.now()
    taps.current = [...taps.current.filter((t) => now - t < 4000), now]
    if (taps.current.length >= 7) {
      taps.current = []
      onAdmin?.()
      window.dispatchEvent(new CustomEvent('fw-admin'))
    }
  }
  const busy = status.state === 'checking' || status.state === 'downloading'
  const copy = () => {
    void navigator.clipboard.writeText(FEEDBACK_EMAIL).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    })
  }
  return (
    <div className="about">
      <div className="about-name">Flowriter</div>
      <div className="about-ver" onClick={tapVersion}>版本 {version || '—'}</div>
      <p className="about-desc">{tr('所見即所得的 Markdown 編輯器。檔案永遠是標準 Markdown，內容存在你自己的電腦上。')}</p>

      <div className="about-sec">{tr('設備碼')}</div>
      <div className="about-mail" style={{ userSelect: 'text' }}>{devId || '…'}</div>
      <div className="about-row">
        <button className="btn ghost" disabled={!devId} onClick={() => void navigator.clipboard.writeText(devId).then(() => { setDevCopied(true); window.setTimeout(() => setDevCopied(false), 1500) })}>{devCopied ? tr('已複製') : tr('複製設備碼')}</button>
      </div>
      <p className="about-hint">{tr('這是這台電腦的唯一編號，重裝軟體或重灌系統都不變。回報問題，或請管理員針對這台電腦單獨推送設定時，把它複製給對方即可。')}</p>

      <div className="about-sec">{tr('檢查更新')}</div>
      <div className={`about-upd ${status.state}`}>{updateText(status) || '點下面的按鈕檢查是否有新版本'}</div>
      <div className="about-row">
        {status.state === 'available' ? (
          <button className="btn" onClick={() => void window.api.updateDownload()}>{tr('立即更新')}</button>
        ) : status.state === 'downloaded' ? (
          <button className="btn" onClick={() => window.api.updateInstall()}>{tr('重啟並安裝')}</button>
        ) : (
          <button className="btn" disabled={busy || status.state === 'dev'} onClick={() => void window.api.updateCheck()}>{tr('檢查更新')}</button>
        )}
      </div>

      {status.notes && (
        <>
          <div className="about-sec">{tr('新版本更新說明')}</div>
          <pre className="about-notes">{status.notes}</pre>
        </>
      )}
      <div className="about-sec">{tr('更新日誌')}</div>
      <div className="about-log">
        {CHANGELOG.map((c) => (
          <div key={c.version} className="about-log-sec">
            <ul>{c.items.map((t, i) => <li key={i}>{tr(t)}</li>)}</ul>
          </div>
        ))}
      </div>

      <div className="about-sec">{tr('說明與回饋')}</div>
      <p className="about-desc">{tr('遇到問題、想要新功能，或有任何建議，歡迎來信：')}</p>
      <div className="about-mail">{FEEDBACK_EMAIL}</div>
      <div className="about-row">
        <button
          className="btn"
          onClick={() => window.api.openExternal(`mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent('Flowriter 意見回饋')}&body=${encodeURIComponent(`版本：${version}\n系統：${navigator.userAgent}\n\n請描述你遇到的問題或建議：\n`)}`)}
        >
          {tr('寫信給我們')}
        </button>
        <button className="btn ghost" onClick={copy}>{copied ? '已複製' : '複製信箱'}</button>
      </div>
      <p className="about-hint">{tr('來信時附上版本號和操作步驟（最好附截圖），我們比較容易重現問題。')}</p>

      <div className="about-sec">{tr('診斷')}</div>
      <p className="about-desc">{trf('出問題時，複製診斷資訊貼給開發者就能快速定位。內容只存在本機，不會自動上傳。目前記錄了 {0} 筆異常。', errCount)}</p>
      <div className="about-row">
        <button
          className="btn"
          onClick={() => void navigator.clipboard.writeText(diagReport(version)).then(() => { setDiagCopied(true); window.setTimeout(() => setDiagCopied(false), 1800) })}
        >
          {diagCopied ? tr('已複製') : tr('複製診斷資訊')}
        </button>
        <button className="btn ghost" disabled={!errCount} onClick={() => { clearErrors(); setErrCount(0) }}>{tr('清除異常紀錄')}</button>
      </div>

      <div className="about-sec">{tr('專案')}</div>
      <div className="about-row">
        <button className="btn ghost" onClick={() => window.api.openExternal(REPO_URL)}>{tr('GitHub 專案頁')}</button>
        <button className="btn ghost" onClick={() => window.api.openExternal(`${REPO_URL}/releases`)}>{tr('版本紀錄')}</button>
      </div>
    </div>
  )
}

/** 發現新版本時，畫面右下角的提示條（可稍後再說） */
export function UpdateBanner({ status, onDismiss, onAbout, onInstall }: { status: UpdateStatus; onDismiss(): void; onAbout(): void; onInstall(): void }) {
  // 新版本會在背景自動下載，只在下載完成後才提示
  if (status.state !== 'downloaded') return null
  return (
    <div className="upd-banner" role="status">
      <div className="upd-text">{`新版本 ${status.version ?? ''} 已就緒`}</div>
      <div className="upd-actions">
        <button className="btn" onClick={onInstall}>{tr('重啟並安裝')}</button>
        <button className="btn ghost" onClick={onAbout}>{tr('詳情')}</button>
        <button className="btn ghost" onClick={onDismiss}>{tr('稍後')}</button>
      </div>
    </div>
  )
}
