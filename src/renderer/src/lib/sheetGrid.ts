// 後端網格（xlsx/csv）⇄ Univer 工作簿 JSON 的轉換。純函式，無副作用。
export type GridCell = string | number | boolean | null
export interface GridSheet { name: string; rows: GridCell[][] }
export interface Grid { sheets: GridSheet[] }

/** Univer CellValueType：1 字串、2 數字、3 布林 */
export function gridToUniver(g: Grid): Record<string, unknown> {
  const sheets: Record<string, unknown> = {}
  const order: string[] = []
  g.sheets.forEach((sh, i) => {
    const id = `s${i + 1}`
    order.push(id)
    const cellData: Record<number, Record<number, { v: string | number | boolean; t: number }>> = {}
    let cols = 8
    sh.rows.forEach((row, r) => {
      cols = Math.max(cols, row.length)
      row.forEach((v, c) => {
        if (v === null || v === '') return
        ;(cellData[r] ??= {})[c] = typeof v === 'number' ? { v, t: 2 } : typeof v === 'boolean' ? { v: v ? 1 : 0, t: 3 } : { v, t: 1 }
      })
    })
    sheets[id] = { id, name: sh.name || `Sheet${i + 1}`, rowCount: Math.max(20, sh.rows.length + 5), columnCount: cols + 1, cellData }
  })
  if (!order.length) return gridToUniver({ sheets: [{ name: 'Sheet1', rows: [] }] })
  return { id: 'wb', name: 'Sheet', appVersion: '', locale: 'zhTW', styles: {}, sheetOrder: order, sheets }
}

export function univerToGrid(wb: any): Grid {
  const order: string[] = wb?.sheetOrder?.length ? wb.sheetOrder : Object.keys(wb?.sheets ?? {})
  return {
    sheets: order.map((id) => {
      const sh = wb.sheets[id] ?? {}
      const data = sh.cellData ?? {}
      const rows: GridCell[][] = []
      for (const rk of Object.keys(data)) {
        const r = Number(rk)
        for (const ck of Object.keys(data[rk])) {
          const c = Number(ck)
          const cell = data[rk][ck]
          let v = cell?.v ?? null
          if (v !== null && cell?.t === 3) v = Boolean(v)
          if (v === null || v === undefined) continue
          while (rows.length <= r) rows.push([])
          const row = rows[r]
          while (row.length <= c) row.push(null)
          row[c] = v
        }
      }
      for (let i = 0; i < rows.length; i++) rows[i] ??= []
      return { name: String(sh.name ?? id), rows }
    })
  }
}
