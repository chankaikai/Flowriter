/** 很小的 IndexedDB 鍵值存取：存字型檔、背景圖這類比 localStorage 大的二進位資料。 */
const DB = 'flowriter-assets'
const ST = 'files'

function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => r.result.createObjectStore(ST)
    r.onsuccess = () => res(r.result)
    r.onerror = () => rej(r.error)
  })
}

async function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  return new Promise((res, rej) => {
    const tx = db.transaction(ST, mode)
    const q = f(tx.objectStore(ST))
    q.onsuccess = () => res(q.result)
    q.onerror = () => rej(q.error)
  })
}

export const idbGet = <T>(k: string): Promise<T | undefined> => run('readonly', (s) => s.get(k) as IDBRequest<T | undefined>)
export const idbSet = (k: string, v: unknown): Promise<unknown> => run('readwrite', (s) => s.put(v, k))
export const idbDel = (k: string): Promise<undefined> => run('readwrite', (s) => s.delete(k) as IDBRequest<undefined>)
export const idbKeys = (): Promise<string[]> => run('readonly', (s) => s.getAllKeys() as IDBRequest<string[]>)
