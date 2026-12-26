import { useRef, useState } from 'react'
import { tr } from '@/lib/i18n'

type Mode = 'commands' | 'files'

const Magnifier = ({ plus }: { plus?: boolean }) => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="10.5" cy="10.5" r="6.5" />
    <path d="M15.5 15.5L21 21" />
    {plus && <path d="M10.5 8v5M8 10.5h5" />}
  </svg>
)

/** 選單列右側的兩個搜尋框：搜工具（所有指令，隨功能自動更新）與搜文件。輸入或點擊即交給命令面板處理，本身不佔常駐計時器。 */
export function TopSearch({ onSearch }: { onSearch(mode: Mode, seed: string): void }) {
  const [focus, setFocus] = useState<Mode | null>(null)
  const docRef = useRef<HTMLInputElement>(null)
  return (
    <div className="top-search">
      <button className="ts-tool" title={tr('搜尋所有工具（Ctrl+Shift+P）')} onClick={() => onSearch('commands', '')}>
        <Magnifier plus />
        <span>{tr('搜尋所有工具')}</span>
      </button>
      <label className={`ts-doc${focus === 'files' ? ' on' : ''}`} title={tr('搜尋文件（Ctrl+P）')}>
        <Magnifier />
        <input
          ref={docRef}
          value=""
          placeholder={tr('搜尋所有文件')}
          spellCheck={false}
          onFocus={() => setFocus('files')}
          onBlur={() => setFocus(null)}
          onClick={() => onSearch('files', '')}
          onChange={(e) => {
            onSearch('files', e.target.value)
            docRef.current?.blur()
          }}
        />
      </label>
    </div>
  )
}
