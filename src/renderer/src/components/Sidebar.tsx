import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import { confirmBox } from '@/lib/confirm'
import type { DirEntry, SearchHit } from '../../../shared/types'
import type { OutlineItem } from '@/lib/markdown'
import type { SidebarTab } from '@/lib/settings'
import { basename, stripExt } from '@/lib/path'
import { Icon } from './Icon'
import { Segmented } from './Segmented'
import { offFeatureForCmd } from '@/lib/announce/store'
import { BatchExportDialog, MergeDialog } from './TreeDialogs'

/* ------------------------------ 文件樹 ------------------------------ */

type Editing = { kind: 'new'; dir: string } | { kind: 'folder'; dir: string } | { kind: 'rename'; entry: DirEntry }
interface Menu {
  x: number
  y: number
  entry: DirEntry | null
}

function InlineInput({
  initial,
  placeholder,
  onSubmit,
  onCancel
}: {
  initial: string
  placeholder?: string
  onSubmit(v: string): void
  onCancel(): void
}) {
  const ref = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus()
    // 重命名時只選取檔名主體，保留副檔名
    const dot = initial.lastIndexOf('.')
    el.setSelectionRange(0, dot > 0 ? dot : initial.length)
  }, [initial])
  const finish = (ok: boolean) => {
    if (done.current) return
    done.current = true
    const v = ref.current?.value.trim() ?? ''
    if (ok && v) onSubmit(v)
    else onCancel()
  }
  return (
    <input
      ref={ref}
      className="inline-input"
      defaultValue={initial}
      placeholder={placeholder}
      spellCheck={false}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') finish(true)
        else if (e.key === 'Escape') finish(false)
      }}
      onBlur={() => finish(true)}
      onClick={(e) => e.stopPropagation()}
    />
  )
}

/** 檔案樹的剪貼簿（複製／剪下），跨重繪保留 */
let fileClip: { paths: string[]; cut: boolean } | null = null

const parentOfPath = (p: string) => p.slice(0, Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')))
const sameDir = (a: string, b: string) => a.replace(/[\\/]+$/, '') === b.replace(/[\\/]+$/, '')
const under = (p: string, dir: string) => p === dir || p.startsWith(dir.replace(/[\\/]+$/, '') + '/') || p.startsWith(dir.replace(/[\\/]+$/, '') + '\\')

function FileTree({
  root,
  bundle,
  exportTitle,
  activePath,
  newSignal,
  onOpen,
  onCreated,
  onRenamed,
  onTrashed,
  onCloseFolder
}: {
  root: string
  /** 新建文件時自動建同名資料夾 */
  bundle: boolean
  exportTitle: boolean
  activePath: string | null
  newSignal: number
  onOpen(path: string, query?: string, context?: string): void
  onCreated(path: string): void
  onRenamed(from: string, to: string): void
  onTrashed(path: string): void
  onCloseFolder(): void
}) {
  const [cache, setCache] = useState<Record<string, DirEntry[]>>({})
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [editing, setEditing] = useState<Editing | null>(null)
  const [menu, setMenu] = useState<Menu | null>(null)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [anchor, setAnchor] = useState<string | null>(null)
  const [dropDir, setDropDir] = useState<string | null>(null)
  const [mergeItems, setMergeItems] = useState<{ path: string; dest: string }[] | null>(null)
  const [exportPaths, setExportPaths] = useState<string[] | null>(null)
  const dragPaths = useRef<string[]>([])
  const cacheRef = useRef(cache)
  cacheRef.current = cache
  const openRef = useRef(open)
  openRef.current = open

  const load = useCallback(async (dir: string) => {
    const list = await window.api.readDir(dir)
    setCache((c) => ({ ...c, [dir]: list }))
  }, [])

  /** 重新讀取所有展開中的資料夾；磁碟上已經不見的資料夾和選取項目一併清掉 */
  const refreshAll = useCallback(async () => {
    const next: Record<string, DirEntry[]> = {}
    const keepOpen = new Set<string>()
    const walk = async (dir: string) => {
      const list = await window.api.readDir(dir)
      next[dir] = list
      for (const e of list) {
        if (e.isDir && openRef.current.has(e.path)) {
          keepOpen.add(e.path)
          await walk(e.path)
        }
      }
    }
    await walk(root)
    setCache(next)
    setOpen(keepOpen)
    const exist = new Set<string>()
    Object.values(next).forEach((l) => l.forEach((e) => exist.add(e.path)))
    setSel((s) => {
      const n = new Set([...s].filter((p) => exist.has(p)))
      return n.size === s.size ? s : n
    })
  }, [root])

  useEffect(() => {
    setCache({})
    setOpen(new Set())
    setEditing(null)
    setSel(new Set())
    load(root)
  }, [root, load])

  // 在檔案管理器裡新增、刪除、改名之後，回到軟體時自動更新；開著的時候也每幾秒檢查一次
  useEffect(() => {
    const tick = () => { if (!document.hidden && document.hasFocus()) void refreshAll() }
    window.addEventListener('focus', tick)
    const id = window.setInterval(tick, 5000)
    return () => {
      window.removeEventListener('focus', tick)
      window.clearInterval(id)
    }
  }, [refreshAll])

  useEffect(() => {
    if (newSignal > 0) setEditing({ kind: 'new', dir: root })
  }, [newSignal, root])

  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    window.addEventListener('mousedown', close)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('blur', close)
    }
  }, [menu])

  const parentOf = parentOfPath

  const toggle = (dir: string) => {
    setOpen((prev) => {
      const next = new Set(prev)
      if (next.has(dir)) next.delete(dir)
      else {
        next.add(dir)
        if (!cacheRef.current[dir]) load(dir)
      }
      return next
    })
  }

  const startNew = (dir: string) => {
    if (offFeatureForCmd('file.new')) return // 後台已停用「新建文件」：樹裡的各個入口一律不能建
    setOpen((prev) => new Set(prev).add(dir))
    if (!cache[dir]) load(dir)
    setEditing({ kind: 'new', dir })
  }

  const startFolder = (dir: string) => {
    setOpen((prev) => new Set(prev).add(dir))
    if (!cache[dir]) load(dir)
    setEditing({ kind: 'folder', dir })
  }

  const submit = async (v: string) => {
    const ed = editing
    setEditing(null)
    if (!ed) return
    if (ed.kind === 'new') {
      const p = bundle ? await window.api.createBundle(ed.dir, v) : await window.api.createFile(ed.dir, v)
      await load(ed.dir)
      if (p) {
        if (bundle) {
          // 展開新建的資料夾，讓裡面的 md 看得到
          const folder = parentOf(p)
          setOpen((prev) => new Set(prev).add(folder))
          await load(folder)
        }
        onCreated(p)
      }
    } else if (ed.kind === 'folder') {
      const p = await window.api.createFolder(ed.dir, v)
      await load(ed.dir)
      if (p) {
        setOpen((prev) => new Set(prev).add(p))
        await load(p)
      }
    } else {
      const to = await window.api.renamePath(ed.entry.path, v)
      await refreshAll()
      if (to && to !== ed.entry.path) onRenamed(ed.entry.path, to)
    }
  }

  /* ---------------- 選取 ---------------- */

  /** 目前畫面上由上到下的可見項目（供 Shift 連選） */
  const visible = (): DirEntry[] => {
    const out: DirEntry[] = []
    const walk = (list: DirEntry[] | undefined) => {
      for (const e of list ?? []) {
        out.push(e)
        if (e.isDir && open.has(e.path)) walk(cache[e.path])
      }
    }
    walk(cache[root])
    return out
  }

  const pick = (e: DirEntry, ev: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): boolean => {
    if (ev.shiftKey && anchor) {
      const list = visible()
      const a = list.findIndex((x) => x.path === anchor)
      const b = list.findIndex((x) => x.path === e.path)
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a]
        setSel(new Set(list.slice(lo, hi + 1).map((x) => x.path)))
        return true
      }
    }
    if (ev.ctrlKey || ev.metaKey) {
      setSel((prev) => {
        const n = new Set(prev)
        if (n.has(e.path)) n.delete(e.path)
        else n.add(e.path)
        return n
      })
      setAnchor(e.path)
      return true
    }
    setSel(new Set([e.path]))
    setAnchor(e.path)
    return false
  }

  /* ---------------- 檔案操作 ---------------- */

  /** 選取項目中不是別的選取項目的子項目的那些（避免資料夾和裡面的檔案被重複處理） */
  const topLevel = (paths: string[]) => paths.filter((p) => !paths.some((q) => q !== p && under(p, q)))

  const remove = async (paths: string[]) => {
    const list = topLevel(paths)
    if (list.length === 0) return
    const hasDir = list.some((p) => Object.values(cacheRef.current).some((l) => l.some((e) => e.path === p && e.isDir)))
    const names = list.slice(0, 3).map((p) => basename(p)).join('、')
    const msg = hasDir
      ? trf('確定要刪除「{0}」等 {1} 個項目嗎？\n此操作不可逆，資料夾裡的所有文件和資料都會一起刪除，無法從回收桶救回。', names, list.length)
      : trf('確定要刪除「{0}」等 {1} 個項目嗎？\n此操作不可逆，無法從回收桶救回；資料夾式文件會連同它的整個資料夾（圖片、標注等資料）一起刪除。', names, list.length)
    if (!(await confirmBox(msg, tr('永久刪除')))) return
    for (const p of list) {
      if (await window.api.removePath(p)) onTrashed(p)
    }
    setSel(new Set())
    await refreshAll()
  }

  const copy = (paths: string[], cut: boolean) => {
    fileClip = { paths: topLevel(paths), cut }
  }

  const moveAll = async (paths: string[], destDir: string) => {
    let moved = 0
    for (const p of topLevel(paths)) {
      if (sameDir(parentOf(p), destDir) || under(destDir, p)) continue
      const to = await window.api.movePath(p, destDir)
      if (to) {
        moved++
        onRenamed(p, to)
      }
    }
    if (moved) setOpen((prev) => new Set(prev).add(destDir))
    await refreshAll()
    return moved
  }

  const paste = async (destDir: string) => {
    const clip = fileClip
    if (!clip || clip.paths.length === 0) return
    if (clip.cut) {
      await moveAll(clip.paths, destDir)
      fileClip = null
    } else {
      for (const p of clip.paths) await window.api.copyPath(p, destDir)
      setOpen((prev) => new Set(prev).add(destDir))
      await refreshAll()
    }
  }

  /** 把選取內容整理成「要合併的 .md 清單」；資料夾就展開成裡面所有 .md（依名稱排序） */
  const collectDocs = async (paths: string[]): Promise<string[]> => {
    const out: string[] = []
    for (const p of paths) {
      const isDir = Object.values(cacheRef.current).some((l) => l.some((e) => e.path === p && e.isDir))
      if (isDir) {
        const all = await window.api.listAll(p)
        all.sort((a, b) => a.rel.localeCompare(b.rel, undefined, { numeric: true }))
        out.push(...all.map((i) => i.path))
      } else out.push(p)
    }
    return [...new Set(out)]
  }

  const startMerge = async (paths: string[], destHint?: string) => {
    const docs = await collectDocs(paths)
    if (docs.length < 2) {
      await confirmBox(tr('至少要選 2 個 Markdown 文件才能合併。'), tr('知道了'), tr('關閉'))
      return
    }
    let dest = destHint
    if (!dest) {
      dest = parentOf(docs[0])
      // 資料夾式文件的 md 住在同名資料夾裡，合併結果放在這個資料夾的上一層
      if (basename(dest) === stripExt(basename(docs[0]))) dest = parentOf(dest)
    }
    setMergeItems(docs.map((path) => ({ path, dest: dest! })))
  }

  const doMerge = async (paths: string[], name: string) => {
    const dest = mergeItems?.[0]?.dest ?? root
    const md = await window.api.mergeDocs(dest, name, paths)
    setMergeItems(null)
    if (!md) {
      await confirmBox(tr('合併失敗：同名資料夾已存在，或沒有寫入權限。'), tr('知道了'), tr('關閉'))
      return
    }
    const folder = parentOf(md)
    setOpen((prev) => new Set(prev).add(dest).add(folder))
    await refreshAll()
    await load(folder)
    // 讓新文件處於「輸入新名稱」的狀態
    const entry: DirEntry = { name: basename(md), path: md, isDir: false }
    setSel(new Set([md]))
    setEditing({ kind: 'rename', entry })
  }

  const newRow = (dir: string, depth: number) =>
    (editing?.kind === 'new' || editing?.kind === 'folder') && editing.dir === dir ? (
      <div className="tree-row editing" style={{ paddingLeft: 10 + depth * 14 }}>
        <span className="chev-gap" />
        <InlineInput key={editing.kind} initial={editing.kind === 'folder' ? tr('新資料夾') : bundle ? tr('未命名') : '未命名.md'} onSubmit={submit} onCancel={() => setEditing(null)} />
      </div>
    ) : null

  const render = (entries: DirEntry[], depth: number): ReactElement[] =>
    entries.map((e) => {
      const isOpen = open.has(e.path)
      const renaming = editing?.kind === 'rename' && editing.entry.path === e.path
      const selected = sel.has(e.path)
      return (
        <div key={e.path} className={`tree-node${isOpen ? ' open' : ''}`}>
          {renaming ? (
            <div className="tree-row editing" style={{ paddingLeft: 10 + depth * 14 }}>
              <span className="chev-gap" />
              <InlineInput initial={e.name} onSubmit={submit} onCancel={() => setEditing(null)} />
            </div>
          ) : (
            <button
              className={`tree-row${e.path === activePath ? ' active' : ''}${selected ? ' selected' : ''}${dropDir === (e.isDir ? e.path : parentOf(e.path)) ? ' drop' : ''}`}
              role="treeitem"
              aria-level={depth + 1}
              aria-expanded={e.isDir ? isOpen : undefined}
              aria-selected={selected || e.path === activePath}
              data-dir={e.isDir ? '1' : undefined}
              data-path={e.path}
              style={{ paddingLeft: 10 + depth * 14 }}
              draggable
              onDragStart={(ev) => {
                const paths = sel.has(e.path) ? [...sel] : [e.path]
                dragPaths.current = paths
                ev.dataTransfer.effectAllowed = 'move'
                ev.dataTransfer.setData('text/plain', paths.join('\n'))
              }}
              onDragEnd={() => { dragPaths.current = []; setDropDir(null) }}
              onDragOver={(ev) => {
                if (dragPaths.current.length === 0) return
                ev.preventDefault()
                ev.stopPropagation()
                const target = e.isDir ? e.path : parentOf(e.path)
                if (dropDir !== target) setDropDir(target)
              }}
              onDrop={(ev) => {
                if (dragPaths.current.length === 0) return
                ev.preventDefault()
                ev.stopPropagation()
                const target = e.isDir ? e.path : parentOf(e.path)
                const paths = dragPaths.current
                dragPaths.current = []
                setDropDir(null)
                void moveAll(paths, target)
              }}
              onClick={(ev) => {
                if (pick(e, ev)) return
                if (e.isDir) toggle(e.path)
                else onOpen(e.path)
              }}
              onContextMenu={(ev) => {
                ev.preventDefault()
                ev.stopPropagation()
                if (!sel.has(e.path)) {
                  setSel(new Set([e.path]))
                  setAnchor(e.path)
                }
                setMenu({ x: ev.clientX, y: ev.clientY, entry: e })
              }}
              title={e.path}
            >
              {e.isDir ? <Icon name="chevron" size={14} className="chev" /> : <span className="chev-gap" />}
              <Icon name={e.isDir ? (isOpen ? 'folderOpen' : 'folder') : 'file'} size={15} className={e.isDir ? 'tree-ico dir' : 'tree-ico md'} />
              <span className="tree-name">{e.isDir ? e.name : stripExt(e.name)}</span>
            </button>
          )}
          {e.isDir && (
            <div className="tree-children">
              <div>
                {newRow(e.path, depth + 1)}
                {cache[e.path] ? render(cache[e.path], depth + 1) : null}
              </div>
            </div>
          )}
        </div>
      )
    })

  const entries = cache[root]
  const menuItems: { label: string; run(): void; danger?: boolean; sep?: boolean }[] = []
  if (menu) {
    const en = menu.entry
    const dir = !en ? root : en.isDir ? en.path : parentOf(en.path)
    const targets = en ? (sel.has(en.path) ? [...sel] : [en.path]) : []
    const multi = targets.length > 1
    if (!multi) {
      if (!offFeatureForCmd('file.new')) menuItems.push({ label: '新建文件', run: () => startNew(dir) })
      menuItems.push({ label: '新建資料夾', run: () => startFolder(dir) })
    }
    if (en) {
      if (!multi) menuItems.push({ label: '重命名', run: () => setEditing({ kind: 'rename', entry: en }) })
      menuItems.push({ label: '複製', run: () => copy(targets, false), sep: true })
      menuItems.push({ label: '剪下', run: () => copy(targets, true) })
    }
    if (fileClip && (!multi)) menuItems.push({ label: '貼上', run: () => void paste(dir), sep: !en })
    if (multi) {
      menuItems.push({
        label: '移動到…',
        run: () => void (async () => {
          const to = await window.api.openFolder()
          if (to) await moveAll(targets, to)
        })()
      })
    }
    if (en) {
      const docsCount = targets.length
      if (multi || en.isDir) {
        menuItems.push({ label: '合併 Markdown 文件', run: () => void startMerge(targets, multi ? undefined : en.path), sep: true })
        menuItems.push({ label: '分別匯出', run: () => void (async () => setExportPaths(await collectDocs(targets)))() })
      }
      void docsCount
      if (!multi) menuItems.push({ label: '在檔案管理器中顯示', run: () => window.api.reveal(en.path), sep: !en.isDir })
      menuItems.push({ label: '刪除', run: () => void remove(targets), danger: true, sep: true })
    }
    if (!multi) menuItems.push({ label: '關閉資料夾', run: onCloseFolder, sep: true })
    menuItems.push({ label: '刷新', run: () => void refreshAll(), sep: true })
  }

  return (
    <div
      className={`tree${dropDir === root ? ' drop-root' : ''}`}
      role="tree"
      aria-label={tr('檔案')}
      aria-multiselectable
      tabIndex={-1}
      onContextMenu={(ev) => { ev.preventDefault(); setSel(new Set()); setMenu({ x: ev.clientX, y: ev.clientY, entry: null }) }}
      onClick={(ev) => { if (ev.target === ev.currentTarget) setSel(new Set()) }}
      onDragOver={(ev) => {
        if (dragPaths.current.length === 0) return
        ev.preventDefault()
        if (dropDir !== root) setDropDir(root)
      }}
      onDragLeave={(ev) => { if (ev.target === ev.currentTarget) setDropDir(null) }}
      onDrop={(ev) => {
        if (dragPaths.current.length === 0) return
        ev.preventDefault()
        const paths = dragPaths.current
        dragPaths.current = []
        setDropDir(null)
        void moveAll(paths, root)
      }}
      onKeyDown={(ev) => {
        const t = ev.target as HTMLElement
        if (t.tagName === 'INPUT') return
        const mod = ev.ctrlKey || ev.metaKey
        const picked = [...sel]
        if (ev.key === 'F5') { ev.preventDefault(); void refreshAll(); return }
        if (ev.key === 'Delete' && picked.length) { ev.preventDefault(); void remove(picked); return }
        if (mod && ev.key.toLowerCase() === 'c' && picked.length) { ev.preventDefault(); copy(picked, false); return }
        if (mod && ev.key.toLowerCase() === 'x' && picked.length) { ev.preventDefault(); copy(picked, true); return }
        if (mod && ev.key.toLowerCase() === 'v') {
          ev.preventDefault()
          const first = picked[0]
          const dest = !first ? root : Object.values(cacheRef.current).some((l) => l.some((e) => e.path === first && e.isDir)) ? first : parentOf(first)
          void paste(dest)
          return
        }
        if (mod && ev.key.toLowerCase() === 'a') {
          ev.preventDefault()
          setSel(new Set(visible().map((e) => e.path)))
          return
        }
        // 檔案樹鍵盤操作（HIG：Sidebars／Keyboards）：↑↓ 移動、→ 展開或進入、← 收起或回到上層、Home／End
        if (!t.classList?.contains('tree-row')) return
        const rows = [...ev.currentTarget.querySelectorAll<HTMLElement>('.tree-row')].filter((r) => {
          for (let n = r.parentElement?.parentElement; n && n !== ev.currentTarget; n = n.parentElement) {
            if (n.classList.contains('tree-node') && !n.classList.contains('open')) return false
          }
          return true
        })
        const i = rows.indexOf(t)
        if (i < 0) return
        const go = (j: number) => { ev.preventDefault(); rows[Math.max(0, Math.min(rows.length - 1, j))]?.focus() }
        const isDir = t.dataset.dir === '1'
        const expanded = t.getAttribute('aria-expanded') === 'true'
        const level = Number(t.getAttribute('aria-level') ?? 1)
        if (ev.key === 'ArrowDown') go(i + 1)
        else if (ev.key === 'ArrowUp') go(i - 1)
        else if (ev.key === 'Home') go(0)
        else if (ev.key === 'End') go(rows.length - 1)
        else if (ev.key === 'ArrowRight' && isDir) { ev.preventDefault(); if (!expanded) t.click(); else go(i + 1) }
        else if (ev.key === 'ArrowLeft') {
          ev.preventDefault()
          if (isDir && expanded) t.click()
          else for (let j = i - 1; j >= 0; j--) if (Number(rows[j].getAttribute('aria-level')) < level) { rows[j].focus(); break }
        }
      }}
    >
      {!entries && <div className="side-empty">{tr('載入中…')}</div>}
      {entries && newRow(root, 0)}
      {entries && entries.length === 0 && !editing && (
        <div className="side-empty">{tr('此資料夾中沒有 Markdown 檔案')}</div>
      )}
      {entries && render(entries, 0)}
      {menu && (
        <div
          className="ctx-menu"
          style={{ left: Math.min(menu.x, window.innerWidth - 200), top: Math.max(4, Math.min(menu.y, window.innerHeight - (menuItems.length * 30 + 16))) }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {menuItems.map((m) => (
            <div key={m.label}>
              {m.sep && <div className="ctx-sep" />}
              <button
                className={m.danger ? 'danger' : ''}
                onClick={() => {
                  setMenu(null)
                  m.run()
                }}
              >
                {tr(m.label)}
              </button>
            </div>
          ))}
        </div>
      )}
      {mergeItems && <MergeDialog items={mergeItems} onClose={() => setMergeItems(null)} onMerge={doMerge} />}
      {exportPaths && <BatchExportDialog paths={exportPaths} titleOn={exportTitle} onClose={() => setExportPaths(null)} />}
    </div>
  )
}

/* ------------------------------ 大綱 ------------------------------ */

function Outline({
  items,
  active,
  onJump,
  onMove
}: {
  items: OutlineItem[]
  active: number
  onJump(index: number, line: number): void
  onMove(from: number, to: number): void
}) {
  const [drag, setDrag] = useState<number | null>(null)
  const [over, setOver] = useState<number | null>(null)
  if (items.length === 0) return <div className="side-empty">{tr('尚無標題')}</div>
  const minLevel = Math.min(...items.map((i) => i.level))
  /** 游標在列的下半部時，落點是「該段落（含子標題）之後」 */
  const afterSection = (i: number) => {
    for (let j = i + 1; j < items.length; j++) if (items[j].level <= items[i].level) return j
    return items.length
  }
  const dropIndex = (e: React.DragEvent, i: number) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    return e.clientY < r.top + r.height / 2 ? i : afterSection(i)
  }
  return (
    <div className="outline" onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(null)}>
      {items.map((it, i) => (
        <button
          key={`${it.line}-${i}`}
          className={`outline-row l${it.level}${i === active ? ' active' : ''}${drag === i ? ' dragging' : ''}${over === i ? ' drop-before' : ''}${over === items.length && i === items.length - 1 ? ' drop-end' : ''}`}
          style={{ paddingLeft: 12 + (it.level - minLevel) * 14 }}
          onClick={() => onJump(i, it.line)}
          title={`${it.text}（可拖曳調整章節順序）`}
          draggable
          onDragStart={(e) => {
            setDrag(i)
            e.dataTransfer.effectAllowed = 'move'
            e.dataTransfer.setData('text/plain', it.text)
          }}
          onDragOver={(e) => {
            if (drag == null) return
            e.preventDefault()
            setOver(dropIndex(e, i))
          }}
          onDrop={(e) => {
            if (drag == null) return
            e.preventDefault()
            onMove(drag, dropIndex(e, i))
            setDrag(null)
            setOver(null)
          }}
          onDragEnd={() => {
            setDrag(null)
            setOver(null)
          }}
        >
          <span>{it.text}</span>
        </button>
      ))}
    </div>
  )
}

/* ------------------------------ 全域搜尋 ------------------------------ */

function Highlighted({ text, query }: { text: string; query: string }) {
  const i = text.toLowerCase().indexOf(query.toLowerCase())
  if (i < 0 || !query) return <>{text}</>
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + query.length)}</mark>
      {text.slice(i + query.length)}
    </>
  )
}

/** 取命中那一行中、查詢字附近的一小段，用來在文件裡定位「這一處」而不是第一處。 */
function hitContext(line: string, q: string): string {
  const i = line.toLowerCase().indexOf(q.toLowerCase())
  if (i < 0) return q
  return line.slice(Math.max(0, i - 12), i + q.length + 12).trim()
}

function FolderSearch({
  root,
  focusSignal,
  onOpen,
  activePath,
  getDirtyPaths,
  onReplaced,
  replaceSignal
}: {
  root: string | null
  focusSignal: number
  onOpen(path: string, query: string, context?: string): void
  activePath: string | null
  getDirtyPaths(): string[]
  onReplaced(changed: string[], skipped: number): void
  replaceSignal: number
}) {
  const [replaceMode, setReplaceMode] = useState(false)
  useEffect(() => {
    if (replaceSignal) setReplaceMode(true)
  }, [replaceSignal])
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<SearchHit[]>([])
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const seq = useRef(0)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [focusSignal])

  useEffect(() => {
    if (!root || !q.trim()) {
      setHits([])
      setBusy(false)
      return
    }
    setBusy(true)
    const id = ++seq.current
    const t = window.setTimeout(async () => {
      const r = await window.api.searchFolder(root, q)
      if (id === seq.current) {
        setHits(r)
        setBusy(false)
      }
    }, 250)
    return () => window.clearTimeout(t)
  }, [q, root])

  const groups = new Map<string, SearchHit[]>()
  for (const h of hits) groups.set(h.path, [...(groups.get(h.path) ?? []), h])

  return (
    <div className="fsearch">
      <Segmented<'find' | 'replace'>
        className="side-tabs"
        value={replaceMode ? 'replace' : 'find'}
        onChange={(v) => setReplaceMode(v === 'replace')}
        options={[{ value: 'find', label: '搜尋' }, { value: 'replace', label: '替換' }]}
      />
      {replaceMode ? (
        <ReplaceAll root={root} activePath={activePath} getDirtyPaths={getDirtyPaths} onDone={onReplaced} />
      ) : (<>
      <div className="field">
        <Icon name="search" size={15} />
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={root ? '搜尋資料夾內的內容' : '請先開啟資料夾'}
          disabled={!root}
          spellCheck={false}
        />
      </div>
      <div className="fsearch-results">
        {q.trim() && !busy && hits.length === 0 && <div className="side-empty">{tr('沒有找到結果')}</div>}
        {[...groups.entries()].map(([path, list]) => (
          <div key={path} className="fgroup">
            <div className="fgroup-title">
              {stripExt(basename(path))}
              <span>{list.length}</span>
            </div>
            {list.slice(0, 8).map((h) => (
              <button key={h.line} className="fhit" onClick={() => onOpen(path, q.trim(), hitContext(h.text, q.trim()))}>
                <span className="ln">{h.line}</span>
                <span className="tx">
                  <Highlighted text={h.text} query={q.trim()} />
                </span>
              </button>
            ))}
          </div>
        ))}
      </div>
      </>)}
    </div>
  )
}

/* ------------------------------ 側邊欄本體 ------------------------------ */

export interface SidebarProps {
  open: boolean
  tab: SidebarTab
  onTab(t: SidebarTab): void
  folder: string | null
  bundleDocs?: boolean
  exportTitle?: boolean
  onOpenFolder(): void
  onCloseFolder(): void
  activePath: string | null
  onOpenFile(path: string, find?: string, context?: string): void
  onCreated(path: string): void
  onRenamed(from: string, to: string): void
  onTrashed(path: string): void
  outline: OutlineItem[]
  activeHeading: number
  onJump(index: number, line: number): void
  onMoveSection(from: number, to: number): void
  searchFocusSignal: number
  getDirtyPaths(): string[]
  onReplaced(changed: string[], skipped: number): void
  replaceSignal: number
  /** 關係圖分頁（側欄顯示） */
  graph?: { current: string | null; onOpen(path: string): void; onOpenGhost(name: string): void; onMove(to: 'dialog' | 'sidebar' | 'window'): void }
}

import logo from '../assets/logo.png'
import { tr, trf } from '@/lib/i18n'
import { GraphDialog } from './GraphDialog'
import { ReplaceAll } from './ReplaceAll'

export function Sidebar(p: SidebarProps) {
  const [newSignal, setNewSignal] = useState(0)
  return (
    <aside className="sidebar" data-open={p.open} aria-hidden={!p.open} inert={!p.open}>
      <div className="sidebar-inner">
        <div className="sidebar-head">
          <span className="folder-name" title={p.folder ?? ''}>
            {p.folder ? basename(p.folder) : (<><img className="brand-logo" src={logo} alt="" />Flowriter</>)}
          </span>
          <div className="head-actions">
            {p.folder && !offFeatureForCmd('file.new') && (
              <button
                className="icon-btn"
                onClick={() => {
                  p.onTab('files')
                  setNewSignal((n) => n + 1)
                }}
                title={tr('新建文件')}
              >
                <Icon name="plus" />
              </button>
            )}
            <button className="icon-btn" onClick={p.onOpenFolder} title={tr('開啟資料夾')}>
              <Icon name="folderOpen" />
            </button>
          </div>
        </div>
        <Segmented<SidebarTab>
          className="side-tabs"
          value={p.tab}
          onChange={p.onTab}
          options={[
            { value: 'files', label: '文件' },
            { value: 'outline', label: '大綱' },
            { value: 'search', label: '搜尋' },
            { value: 'graph', label: '關係圖' }
          ]}
        />
        <div className="side-body">
          {p.tab === 'files' &&
            (p.folder ? (
              <FileTree
                root={p.folder}
                bundle={p.bundleDocs ?? true}
                exportTitle={p.exportTitle ?? true}
                activePath={p.activePath}
                newSignal={newSignal}
                onOpen={p.onOpenFile}
                onCreated={p.onCreated}
                onRenamed={p.onRenamed}
                onTrashed={p.onTrashed}
                onCloseFolder={p.onCloseFolder}
              />
            ) : (
              <div className="side-empty">
                <p>{tr('尚未開啟資料夾')}</p>
                <button className="btn" onClick={p.onOpenFolder}>
                  {tr('開啟資料夾')}
                </button>
              </div>
            ))}
          {p.tab === 'outline' && <Outline items={p.outline} active={p.activeHeading} onJump={p.onJump} onMove={p.onMoveSection} />}
          {p.tab === 'graph' &&
            (p.folder && p.graph ? (
              <>
                <div className="pop-actions" style={{ padding: '4px 8px' }}>
                  <button className="btn ghost" onClick={() => p.graph!.onMove('window')}>{tr('獨立視窗')}</button>
                  <button className="btn ghost" onClick={() => p.graph!.onMove('dialog')}>{tr('放大顯示')}</button>
                </div>
                <GraphDialog inline folder={p.folder} current={p.graph.current} onOpen={p.graph.onOpen} onOpenGhost={p.graph.onOpenGhost} onClose={() => undefined} />
              </>
            ) : (
              <div className="side-empty"><p>{tr('開啟資料夾後才能畫出關係圖')}</p></div>
            ))}
          {p.tab === 'search' && (
            <FolderSearch root={p.folder} focusSignal={p.searchFocusSignal} onOpen={p.onOpenFile} activePath={p.activePath} getDirtyPaths={p.getDirtyPaths} onReplaced={p.onReplaced} replaceSignal={p.replaceSignal} />
          )}
        </div>
      </div>
    </aside>
  )
}
