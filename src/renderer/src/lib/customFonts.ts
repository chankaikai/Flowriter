import { idbDel, idbGet, idbKeys, idbSet } from './idbStore'

const PREFIX = 'font:'
const loaded = new Set<string>()

/** 檔名（不含副檔名）當字型名稱；去掉會破壞 CSS 的字元 */
export const fontNameOf = (file: string) => file.replace(/\.[^.]+$/, '').replace(/["'\;{}<>]/g, '').trim().slice(0, 60)

async function register(name: string, buf: ArrayBuffer) {
  if (loaded.has(name)) return
  const ff = new FontFace(name, buf)
  await ff.load()
  document.fonts.add(ff)
  loaded.add(name)
}

/** 啟動時把存起來的字型檔全部註冊回來，回傳名稱清單 */
export async function loadCustomFonts(): Promise<string[]> {
  try {
    const names = (await idbKeys()).filter((k) => k.startsWith(PREFIX)).map((k) => k.slice(PREFIX.length))
    for (const n of names) {
      const buf = await idbGet<ArrayBuffer>(PREFIX + n)
      if (buf) await register(n, buf).catch(() => {})
    }
    return names
  } catch {
    return []
  }
}

export async function addCustomFont(file: File): Promise<string> {
  const name = fontNameOf(file.name)
  if (!name) throw new Error('name')
  if (file.size > 30_000_000) throw new Error('big')
  const buf = await file.arrayBuffer()
  await register(name, buf)
  await idbSet(PREFIX + name, buf)
  return name
}

export async function removeCustomFont(name: string): Promise<void> {
  await idbDel(PREFIX + name)
}
