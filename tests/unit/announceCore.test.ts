import { describe, expect, it, beforeAll, vi } from 'vitest'
import { webcrypto } from 'node:crypto'
import { activeNotices, bucket, inRollout, cmdOff, globMatch, normalizePayload, open, pickText, seal, vaultOpen, vaultSeal, cmpVer, type Payload } from '@/lib/announce/core'
import { APP_KEY_B64, PUBLIC_JWK } from '@/lib/announce/keys'

let priv: JsonWebKey
let otherPriv: JsonWebKey
beforeAll(async () => {
  vi.stubGlobal('crypto', webcrypto)
  const gen = async () => (await webcrypto.subtle.exportKey('jwk', (await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])).privateKey)) as JsonWebKey
  priv = await gen()
  otherPriv = await gen()
})

const sample = (): Payload => ({
  v: 1,
  seq: 1,
  issued: 1,
  notices: [
    { id: 'a', level: 'green', popup: false, ts: 10, title: { 'zh-TW': '綠' }, body: {} },
    { id: 'b', level: 'red', popup: true, ts: 5, title: { 'zh-TW': '紅' }, body: { en: 'hi' } },
    { id: 'c', level: 'blue', popup: false, ts: 20, expires: 100, title: { 'zh-TW': '藍' }, body: {} },
    { id: 'd', level: 'orange', popup: false, ts: 1, minVer: '1.0.5', title: { 'zh-TW': '橙' }, body: {} }
  ],
  features: [{ id: 'univer', label: '試算表', off: true, cmds: ['doc.univer*', 'guide.univer'] }]
})

describe('announce core', () => {
  it('rejects a payload signed by a different key', async () => {
    const env = await seal(sample(), APP_KEY_B64, otherPriv)
    await expect(open(env, APP_KEY_B64, PUBLIC_JWK)).rejects.toThrow()
  })
  it('round-trips with the matching key pair', async () => {
    const pubOf = (j: JsonWebKey): JsonWebKey => ({ kty: j.kty, crv: j.crv, x: j.x, y: j.y, ext: true, key_ops: ['verify'] })
    const env = await seal(sample(), APP_KEY_B64, priv)
    const p = await open(env, APP_KEY_B64, pubOf(priv))
    expect(p.notices.length).toBe(4)
  })
  it('detects tampering with the ciphertext', async () => {
    const env = await seal(sample(), APP_KEY_B64, priv)
    const bad = { ...env, ct: env.ct.slice(0, -4) + 'AAAA' }
    await expect(open(bad, APP_KEY_B64, { kty: priv.kty, crv: priv.crv, x: priv.x, y: priv.y, ext: true, key_ops: ['verify'] })).rejects.toThrow()
  })
  it('orders by priority red > orange > blue > green and filters', () => {
    const list = activeNotices(sample(), { now: 50, version: '1.0.6', os: 'windows' })
    expect(list.map((n) => n.id)).toEqual(['b', 'd', 'c', 'a'])
    expect(activeNotices(sample(), { now: 200, version: '1.0.4', os: 'windows' }).map((n) => n.id)).toEqual(['b', 'a'])
  })
  it('picks text by language with fallbacks', () => {
    expect(pickText({ 'zh-TW': '繁', en: 'E' }, 'zh-CN')).toBe('繁')
    expect(pickText({ en: 'E', 'zh-TW': '繁' }, 'fr')).toBe('E')
    expect(pickText({ 'zh-CN': '简' }, 'zh-TW')).toBe('简')
  })
  it('feature switches match commands', () => {
    const p = sample()
    expect(cmdOff(p, 'doc.univerguide')?.id).toBe('univer')
    expect(cmdOff(p, 'guide.univer')?.id).toBe('univer')
    expect(cmdOff(p, 'file.save')).toBeNull()
    expect(globMatch('a.*', 'a.b')).toBe(true)
  })
  it('sanitizes links and drops broken notices', () => {
    const p = normalizePayload({ v: 1, seq: 1, notices: [{ id: 'x', level: 'red', title: { en: 'T' }, link: { url: 'javascript:alert(1)' } }, { id: 'y', level: 'pink', title: { en: 'T' } }, { level: 'red' }], features: [] })
    expect(p.notices.length).toBe(1)
    expect(p.notices[0].link).toBeUndefined()
  })
  it('compares versions', () => {
    expect(cmpVer('1.0.10', '1.0.9')).toBe(1)
    expect(cmpVer('1.0', '1.0.0')).toBe(0)
  })
  it('vault needs all three credentials', async () => {
    const v = await vaultSeal({ token: 't' }, 'Admin', 'pw', 'pin', 1000)
    expect(await vaultOpen<{ token: string }>(v, 'admin', 'pw', 'pin')).toEqual({ token: 't' })
    await expect(vaultOpen(v, 'admin', 'pw', 'x')).rejects.toThrow()
    await expect(vaultOpen(v, 'admin', 'px', 'pin')).rejects.toThrow()
  })
  it('rollout buckets are stable and only grow with the percentage', () => {
    const ids = Array.from({ length: 2000 }, (_, i) => `device-${i}`)
    const at = (pct: number) => ids.filter((d) => inRollout(d, 'f1', pct))
    const ten = at(10)
    expect(ten.length).toBeGreaterThan(120)
    expect(ten.length).toBeLessThan(280)
    const fifty = new Set(at(50))
    expect(ten.every((d) => fifty.has(d))).toBe(true)
    expect(bucket('device-1', 'f1')).toBe(bucket('device-1', 'f1'))
    expect(inRollout(undefined, 'f1', 5)).toBe(true)
  })
  it('rollout applies to switches and notices; 100 means everyone', () => {
    const p = sample()
    p.features[0].rollout = 1
    const inside = Array.from({ length: 500 }, (_, i) => `d${i}`).find((d) => bucket(d, 'univer') < 1)
    const outside = Array.from({ length: 500 }, (_, i) => `d${i}`).find((d) => bucket(d, 'univer') >= 1)
    expect(cmdOff(p, 'guide.univer', inside)?.id).toBe('univer')
    expect(cmdOff(p, 'guide.univer', outside)).toBeNull()
    const n = normalizePayload({ v: 1, notices: [{ id: 'a', level: 'red', title: { en: 't' }, rollout: 100 }, { id: 'b', level: 'red', title: { en: 't' }, rollout: 30.7 }], features: [] })
    expect(n.notices[0].rollout).toBeUndefined()
    expect(n.notices[1].rollout).toBe(30)
  })
})
