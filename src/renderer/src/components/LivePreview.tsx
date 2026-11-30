import { useCallback, useEffect, useRef } from 'react'
import { MarkdownEditor, type EditorHandle } from '@/editor/MarkdownEditor'

export type SplitSide = 'src' | 'pre'

interface Props {
  /** 目前源碼窗格的內容 */
  getSourceMd(): string
  /** 把預覽裡改好的內容寫回源碼窗格 */
  setSourceMd(md: string): void
  /** 源碼每次變動就加一 */
  rev: number
  /** 哪一邊是使用者最後在編輯的；只有「編輯中的那一邊」會推送變動，避免互相覆蓋 */
  side: { current: SplitSide; flush?: () => void }
  isDark: boolean
  uploadImage(file: File): Promise<string>
  resolveImageUrl(url: string): string
}

/**
 * 分割檢視的「可編輯預覽」：一個真正的所見即所得編輯器，與左邊的源碼雙向同步。
 * 在源碼打字 → 稍後預覽跟著更新；在預覽裡編輯 → 稍後源碼跟著更新。
 * 注意：從預覽寫回時，Markdown 會被編輯器重新整理成標準寫法（例如列表符號、空行），這是正常的。
 */
export function LivePreview(p: Props) {
  const ed = useRef<EditorHandle>(null)
  const last = useRef<string | null>(null) // 預覽目前對應的 Markdown
  if (last.current === null) last.current = p.getSourceMd()
  const timer = useRef(0)
  const back = useRef(0)
  const pr = useRef(p)
  pr.current = p

  const pushToPreview = useCallback(() => {
    const h = ed.current
    if (!h) return
    const md = pr.current.getSourceMd()
    if (md === last.current) return
    last.current = md
    h.setMarkdown(md)
  }, [])

  // 源碼變動 → 預覽（只在使用者正在編輯源碼時）
  useEffect(() => {
    if (pr.current.side.current !== 'src') return
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(pushToPreview, 350)
    return () => window.clearTimeout(timer.current)
  }, [p.rev, pushToPreview])

  // 預覽變動 → 源碼
  const writeBack = useCallback(() => {
    window.clearTimeout(back.current)
    const h = ed.current
    if (!h || pr.current.side.current !== 'pre') return
    const md = h.getMarkdown()
    if (md === last.current) return
    last.current = md
    pr.current.setSourceMd(md)
  }, [])
  const onEdit = useCallback(() => {
    if (pr.current.side.current !== 'pre') return
    window.clearTimeout(back.current)
    back.current = window.setTimeout(writeBack, 450)
  }, [writeBack])
  // 使用者要切回源碼時，App 會先呼叫它，把還沒寫回的預覽變動立刻寫回
  useEffect(() => {
    const side = p.side
    side.flush = writeBack
    return () => {
      if (side.flush === writeBack) side.flush = undefined
    }
  }, [p.side, writeBack])

  useEffect(() => () => {
    window.clearTimeout(timer.current)
    window.clearTimeout(back.current)
  }, [])

  return (
    <div
      className="live-preview editor-col"
      onFocusCapture={() => {
        // 切到預覽前先把還沒推完的源碼變動同步過來
        if (pr.current.side.current === 'src') {
          window.clearTimeout(timer.current)
          pushToPreview()
        }
        pr.current.side.current = 'pre'
      }}
    >
      <MarkdownEditor
        ref={ed}
        initialValue={p.getSourceMd()}
        isDark={p.isDark}
        onEdit={onEdit}
        uploadImage={p.uploadImage}
        resolveImageUrl={p.resolveImageUrl}
      />
    </div>
  )
}
