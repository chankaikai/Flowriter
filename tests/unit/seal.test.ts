import { describe, expect, it } from 'vitest'
import { makeSeal, parseSeal, sha256, verifySeal } from '../../src/renderer/src/lib/seal'

const md = '# 報告\n\n```js\nconsole.log(1+2)\n```\n'
const blocks = [{ lang: 'js', code: 'console.log(1+2)', out: '3' }]

describe('seal', () => {
  it('sha256 known vector', async () => {
    expect(await sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })
  it('seal then verify ok', async () => {
    const s = await makeSeal(md, blocks, 1)
    const r = await verifySeal(s, md, blocks)
    expect(r.ok).toBe(true)
    expect(parseSeal(JSON.stringify(s))).toEqual(s)
  })
  it('detects doc edit, code edit, output change, forged seal', async () => {
    const s = await makeSeal(md, blocks, 1)
    expect((await verifySeal(s, md + 'x', blocks)).docSame).toBe(false)
    expect((await verifySeal(s, md, [{ ...blocks[0], code: 'console.log(9)' }])).blocks[0].status).toBe('code-changed')
    expect((await verifySeal(s, md, [{ ...blocks[0], out: '4' }])).blocks[0].status).toBe('output-changed')
    const forged = { ...s, docHash: await sha256(md + 'x') }
    expect((await verifySeal(forged, md + 'x', blocks)).sigOk).toBe(false)
    expect((await verifySeal(s, md, [])).blocks[0].status).toBe('missing')
  })
})
