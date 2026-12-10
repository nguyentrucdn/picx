import { describe, expect, it } from 'vitest'
import EMOJI from '../../src/renderer/src/editor/emoji.json'
import { searchEmoji, EMOJI_GROUPS } from '../../src/renderer/src/editor/emojiData'

describe('emoji data', () => {
  it('emoji data is well formed and unique', () => {
    expect(EMOJI.length).toBeGreaterThan(1200)
    for (const x of EMOJI) {
      expect(x.e.length).toBeGreaterThan(0)
      expect(x.n).toMatch(/^\S.*\S$|^\S$/)
      expect(EMOJI_GROUPS).toContain(x.g)
      expect(x.e).not.toMatch(/‍|[\u{1f3fb}-\u{1f3ff}]/u)
    }
    expect(new Set(EMOJI.map((x) => x.e)).size).toBe(EMOJI.length)
    expect(EMOJI[0]).toEqual({ e: '😀', n: 'grinning face', g: 'Smileys' })
  })

  it('search matches words of the name, best first', () => {
    const cat = searchEmoji(EMOJI, 'cat')
    expect(cat[0].e).toBe('🐈') // named just "cat"
    expect(cat.map((x) => x.e)).toContain('🐱') // "cat face"
    expect(cat.map((x) => x.e)).not.toContain('🎓') // "graduation cap" doesn't hold the word
    expect(searchEmoji(EMOJI, '  ')).toEqual([])
    expect(searchEmoji(EMOJI, 'RED HEART').map((x) => x.e)).toContain('❤️')
  })
})
