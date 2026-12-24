import { describe, it, expect } from 'vitest'
import { anchorIndex, anchorOcc } from '@/lib/voice'
import { addNote, emptyNotes, isOrphan, parseNotes, removeNote, serializeNotes, updateNote } from '@/lib/notes'

describe('notes', () => {
  it('adds, edits and removes', () => {
    let f = addNote(emptyNotes(), 'a.md', '  hello world  ', ' check this ', 1)
    expect(f.files['a.md'][0].quote).toBe('hello world')
    expect(f.files['a.md'][0].text).toBe('check this')
    const id = f.files['a.md'][0].id
    f = updateNote(f, 'a.md', id, { done: true })
    expect(f.files['a.md'][0].done).toBe(true)
    f = removeNote(f, 'a.md', id)
    expect(f.files['a.md']).toBe(undefined)
  })
  it('round-trips and tolerates garbage', () => {
    const f = addNote(emptyNotes(), 'a.md', 'q', 't', 5)
    expect(parseNotes(serializeNotes(f)).files['a.md'][0].text).toBe('t')
    expect(parseNotes('not json').files).toEqual({})
    expect(parseNotes('').files).toEqual({})
    expect(parseNotes('{"files":{"a":[{"id":1},{"id":"x","text":"ok"}]}}').files['a'].length).toBe(1)
  })
  it('detects orphaned quotes ignoring markdown marks', () => {
    expect(isOrphan('some **bold** text', 'bold text')).toBe(false)
    expect(isOrphan('totally different', 'bold text')).toBe(true)
    expect(isOrphan('x', '')).toBe(false)
  })
  it('keeps the occurrence index of duplicate quotes', () => {
    const f = addNote(emptyNotes(), 'a.md', '同一句', 't', 1, 2)
    expect(f.files['a.md'][0].occ).toBe(2)
    expect(parseNotes(serializeNotes(f)).files['a.md'][0].occ).toBe(2)
    expect(addNote(emptyNotes(), 'a.md', 'q', 't', 1).files['a.md'][0].occ).toBe(undefined)
  })
  it('anchors voice notes to the nth identical paragraph', () => {
    const blocks = ['前言', '重複段落 一', '中間', '重複段落 二']
    expect(anchorIndex(blocks, '重複段落')).toBe(1)
    expect(anchorIndex(blocks, '重複段落', 1)).toBe(3)
    expect(anchorIndex(blocks, '重複段落', 2)).toBe(-1)
    expect(anchorOcc(blocks, 3, '重複段落')).toBe(1)
  })
})
