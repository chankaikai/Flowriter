import { describe, expect, it, vi } from 'vitest'
import { CollabController, type CollabDeps } from '../../src/renderer/src/lib/collab'

function make(initial: string) {
  let md = initial
  const pushes: string[] = []
  const locks: string[][] = []
  const notices: string[] = []
  const deps: CollabDeps = {
    api: { push: (m) => void pushes.push(m), presence: () => undefined },
    getMd: () => md,
    applyMd: (m) => {
      md = m
    },
    blockAtCaret: () => '',
    setRemoteLocks: (t) => void locks.push(t),
    onPeers: () => undefined,
    onNotice: (m) => void notices.push(m),
    onClosed: () => undefined
  }
  const c = new CollabController(deps)
  c.begin(initial)
  return { c, pushes, locks, notices, get: () => md, set: (m: string) => (md = m) }
}

describe('CollabController', () => {
  it('沒打字時直接套用別人的版本', () => {
    const t = make('A')
    t.c.onEvent({ t: 'doc', version: 1, md: 'A\n\nB', by: 'x', conflicts: 0 })
    expect(t.get()).toBe('A\n\nB')
    expect(t.pushes).toEqual([])
    t.c.stop()
  })
  it('有未送出的字時先推上去，不覆蓋本機', () => {
    vi.useFakeTimers()
    const t = make('A')
    t.set('A 改')
    t.c.onEvent({ t: 'doc', version: 1, md: 'A\n\nB', by: 'x', conflicts: 0 })
    expect(t.get()).toBe('A 改')
    expect(t.pushes).toEqual(['A 改'])
    t.c.stop()
    vi.useRealTimers()
  })
  it('編輯後防抖推送，內容相同不重複送', () => {
    vi.useFakeTimers()
    const t = make('A')
    t.set('A1')
    t.c.notifyEdit()
    t.c.notifyEdit()
    vi.advanceTimersByTime(400)
    expect(t.pushes).toEqual(['A1'])
    t.c.notifyEdit()
    vi.advanceTimersByTime(400)
    expect(t.pushes).toEqual(['A1'])
    t.c.stop()
    vi.useRealTimers()
  })
  it('別人正在改的段落變成遠端鎖，自己的不算；衝突會提示', () => {
    const t = make('A')
    t.c.onEvent({ t: 'me', id: 2 })
    t.c.onEvent({ t: 'peers', peers: [{ id: 0, name: '主', block: '第一段' }, { id: 2, name: '我', block: '我的段' }, { id: 3, name: '他', block: '' }] })
    expect(t.locks.at(-1)).toEqual(['第一段'])
    t.c.onEvent({ t: 'doc', version: 2, md: 'A', by: '', conflicts: 2 })
    expect(t.notices[0]).toContain('2 處')
    t.c.stop()
    expect(t.locks.at(-1)).toEqual([])
  })
})
