// Univer 試算表：延遲載入（體積大），掛到指定容器；內容變動時回呼 JSON 字串。
export interface UniverHandle {
  /** 目前工作簿快照（匯出用） */
  save(): any
  dispose(): void
}

const EMPTY = { id: 'wb', name: 'Sheet', appVersion: '', locale: 'zhTW', styles: {}, sheetOrder: ['s1'], sheets: { s1: { id: 's1', name: 'Sheet1', rowCount: 20, columnCount: 8, cellData: {} } } }

export function parseSheetJson(text: string): Record<string, unknown> {
  try {
    const o = JSON.parse(text)
    if (o && typeof o === 'object' && (o as any).sheets) return o
  } catch {
    /* 內容不是合法 JSON → 用空表 */
  }
  return EMPTY
}

// Univer 會把焦點留在自己的輸入層；點到試算表以外的地方（功能區、選單…）時主動釋放，
// 否則編輯器指令收不到焦點，功能區按鈕看起來「點了沒反應」。
let guardOn = false
function installFocusGuard(): void {
  if (guardOn) return
  guardOn = true
  document.addEventListener(
    'mousedown',
    (e) => {
      const a = document.activeElement as HTMLElement | null
      if (!a || !a.closest?.('.univer-host')) return
      if ((e.target as HTMLElement | null)?.closest?.('.univer-host')) return
      try {
        a.blur()
      } catch {
        /* ignore */
      }
    },
    true
  )
}

export async function mountUniver(
  container: HTMLElement,
  json: string,
  onChange: (json: string) => void
): Promise<UniverHandle> {
  const [{ createUniver, LocaleType, mergeLocales }, { UniverSheetsCorePreset }, zhTW] = await Promise.all([
    import('@univerjs/presets'),
    import('@univerjs/preset-sheets-core'),
    import('@univerjs/preset-sheets-core/locales/zh-TW'),
    import('@univerjs/preset-sheets-core/lib/index.css')
  ])
  installFocusGuard()
  let created: ReturnType<typeof createUniver>
  try {
    created = createUniver({
      locale: LocaleType.ZH_TW,
      locales: { [LocaleType.ZH_TW]: mergeLocales((zhTW as any).default ?? zhTW) },
      darkMode: document.documentElement.dataset.tone === 'dark',
      presets: [UniverSheetsCorePreset({ container })]
    })
  } catch (e) {
    throw new Error(String((e as Error)?.message ?? e) + '（請確認 @univerjs/presets 與 preset-sheets-core 為同一版本，重新 npm install）')
  }
  const { univer, univerAPI } = created
  try {
    univerAPI.createWorkbook(parseSheetJson(json) as any)
  } catch (e) {
    try {
      univer.dispose()
    } catch {
      /* ignore */
    }
    throw e
  }
  let timer = 0
  const sub = univerAPI.addEvent(univerAPI.Event.CommandExecuted, (e: { type?: number }) => {
    // 只處理會改資料的指令（mutation），避免選取、捲動也觸發儲存
    if (e && (e as any).id && !String((e as any).id).includes('mutation')) return
    window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      const snap = univerAPI.getActiveWorkbook()?.save()
      if (snap) onChange(JSON.stringify(snap))
    }, 600)
  })
  return {
    save: () => univerAPI.getActiveWorkbook()?.save(),
    dispose() {
      window.clearTimeout(timer)
      try {
        ;(sub as any)?.dispose?.()
        univer.dispose()
      } catch {
        /* 已釋放 */
      }
    }
  }
}
