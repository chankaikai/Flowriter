import { describe, expect, it } from 'vitest'
import { matchPlaylist, norm } from '../../src/renderer/src/lib/playlistMatch'

describe('playlist match', () => {
  it('normalizes titles', () => {
    expect(norm('晴天 (Live)')).toBe('晴天')
    expect(norm('Hello, World!')).toBe('helloworld')
  })
  it('matches by title, prefers artist hit, reports missing', () => {
    const local = [
      { id: 'a', title: '周杰倫 - 晴天' },
      { id: 'b', title: '晴天' },
      { id: 'c', title: 'Someone - 七里香.mp3' },
      { id: 'd', title: '掉了', missing: true }
    ]
    const r = matchPlaylist(
      [
        { title: '晴天', artist: '周杰倫' },
        { title: '七里香', artist: '周杰倫' },
        { title: '掉了', artist: 'X' },
        { title: '不存在', artist: 'Y' }
      ],
      local
    )
    expect(r.matchedIds).toEqual(['a', 'c'])
    expect(r.missing.map((m) => m.title)).toEqual(['掉了', '不存在'])
  })
})
