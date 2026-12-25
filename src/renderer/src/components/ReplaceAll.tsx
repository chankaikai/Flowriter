import { useEffect, useRef, useState } from 'react'
import { confirmBox } from '@/lib/confirm'
import { basename, samePath, stripExt } from '@/lib/path'
import { buildPattern, previewChanges, replaceText, type LineChange, type ReplaceOpts } from '@/lib/replaceAll'
import { tr, trf } from '@/lib/i18n'

interface FileHit {
  path: string
  total: number
  lines: LineChange[]
  on: boolean
}

const MAX_BYTES = 2_000_000

/** 側邊欄「全域搜尋」的替換模式：掃資料夾（或只掃目前文件）→ 逐檔預覽 → 勾選 → 一次替換。 */
export function ReplaceAll({
  root,
  activePath,
  getDirtyPaths,
  onDone
}: {
  root: string | null
  activePath: string | null
  /** 目前有未儲存更改的已開啟文件（這些不會被動到） */
  getDirtyPaths(): string[]
  onDone(changed: string[], skipped: number): void
}) {
  const [q, setQ] = useState('')
  const [repl, setRepl] = useState('')
  const [opts, setOpts] = useState<ReplaceOpts>({ regex: false, caseSensitive: false })
  const [scope, setScope] = useState<'folder' | 'doc'>('folder')
  const [hits, setHits] = useState<FileHit[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [rev, setRev] = useState(0)
  const seq = useRef(0)

  useEffect(() => {
    const { re, err: e } = buildPattern(q, opts)
    setErr(e && e !== 'empty' ? e : e === 'empty' ? tr('這個式子會匹配空字串，請改寫') : '')
    if (!re || (scope === 'folder' && !root) || (scope === 'doc' && !activePath)) {
      setHits([])
      setBusy(false)
      return
    }
    setBusy(true)
    const id = ++seq.current
    const t = window.setTimeout(async () => {
      const paths = scope === 'doc' ? [activePath!] : (await window.api.listAll(root!)).map((f) => f.path)
      const found: FileHit[] = []
      for (let i = 0; i < paths.length && id === seq.current; i += 8) {
        const batch = await Promise.all(paths.slice(i, i + 8).map((p) => window.api.readFile(p)))
        batch.forEach((r, j) => {
          if (!r || r.content.length > MAX_BYTES) return
          const pv = previewChanges(r.content, re, repl, opts)
          if (pv.total) found.push({ path: paths[i + j], total: pv.total, lines: pv.lines, on: true })
        })
      }
      if (id === seq.current) {
        setHits(found)
        setBusy(false)
      }
    }, 300)
    return () => window.clearTimeout(t)
  }, [q, repl, opts, scope, root, activePath, rev])

  const picked = hits.filter((h) => h.on)
  const total = picked.reduce((n, h) => n + h.total, 0)

  const apply = async () => {
    const { re } = buildPattern(q, opts)
    if (!re || !picked.length) return
    const msg = trf('把「{0}」替換成「{1}」，共 {2} 處、{3} 個文件？\n這會直接改寫檔案；改動前每個文件都會先存一份歷史版本，可以在版本歷史裡還原。', q, repl, total, picked.length)
    if (!(await confirmBox(msg, tr('全部替換')))) return
    const dirty = getDirtyPaths()
    const changed: string[] = []
    let skipped = 0
    for (const h of picked) {
      if (dirty.some((d) => samePath(d, h.path))) {
        skipped++
        continue
      }
      const r = await window.api.readFile(h.path) // 以磁碟上最新內容為準，避免預覽之後檔案又被改過
      if (!r) continue
      const out = replaceText(r.content, re, repl, opts)
      if (!out.count) continue
      try { await window.api.historySave(h.path, r.content, { keep: 50 }) } catch { /* 歷史失敗不擋替換 */ }
      if (await window.api.saveFile(h.path, out.text)) changed.push(h.path)
    }
    onDone(changed, skipped)
    setRev((n) => n + 1) // 重新掃描
  }

  const tog = (k: keyof ReplaceOpts) => setOpts((o) => ({ ...o, [k]: !o[k] }))
  return (
    <div className="repall">
      <div className="field">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={root || scope === 'doc' ? tr('查找') : tr('請先開啟資料夾')} spellCheck={false} />
        <button className={`icon-btn sm txt${opts.caseSensitive ? ' on' : ''}`} onClick={() => tog('caseSensitive')} title={tr('區分大小寫')}>Aa</button>
        <button className={`icon-btn sm txt${opts.regex ? ' on' : ''}`} onClick={() => tog('regex')} title={tr('正規表示式（可用 $1 引用分組）')}>.*</button>
      </div>
      <div className="field" style={{ marginTop: 6 }}>
        <input value={repl} onChange={(e) => setRepl(e.target.value)} placeholder={tr('替換為')} spellCheck={false} />
      </div>
      <div className="repall-scope" role="radiogroup" aria-label={tr('範圍')}>
        {([['folder', '整個資料夾'], ['doc', '僅目前文件']] as const).map(([v, l]) => (
          <button key={v} role="radio" aria-checked={scope === v} className={scope === v ? 'on' : ''} onClick={() => setScope(v)}>{tr(l)}</button>
        ))}
      </div>
      {err && <div className="repall-err">{err}</div>}
      <div className="repall-bar">
        <span>{busy ? tr('掃描中…') : q && !err ? trf('{0} 處・{1} 個文件', hits.reduce((n, h) => n + h.total, 0), hits.length) : ''}</span>
        <button className="btn" disabled={busy || !picked.length} onClick={() => void apply()}>{trf('替換選取的 {0} 處', total)}</button>
      </div>
      <div className="fsearch-results">
        {q && !busy && !err && hits.length === 0 && <div className="side-empty">{tr('沒有找到結果')}</div>}
        {hits.map((h) => (
          <div key={h.path} className="fgroup">
            <div className="fgroup-title repall-file">
              <label>
                <input type="checkbox" checked={h.on} onChange={() => setHits((hs) => hs.map((x) => (x.path === h.path ? { ...x, on: !x.on } : x)))} />
                <span>{stripExt(basename(h.path))}</span>
              </label>
              <button className="link-btn" onClick={() => setOpen(open === h.path ? null : h.path)}>{h.total}</button>
            </div>
            {open === h.path && h.lines.map((l) => (
              <div key={l.line} className="repall-line">
                <span className="ln">{l.line}</span>
                <span className="tx"><del>{l.before}</del><ins>{l.after}</ins></span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}
