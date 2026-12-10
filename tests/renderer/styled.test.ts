import { describe, expect, test } from 'vitest'
import { styledUrl, styleTarget } from '../../src/renderer/src/editor/styled'

describe('styled pictures', () => {
  test('a library photo is its id; a Clipboard picture is clip-<id>; anything else has none', () => {
    expect(styleTarget(42)).toBe('42')
    expect(styleTarget('picx://clip/0123456789abcdef?original=1')).toBe('clip-0123456789abcdef')
    expect(styleTarget('picx://fullres/3')).toBeNull()
  })
  test('the URL carries the style picture when there is one', () => {
    expect(styledUrl('42', { id: 'anime-hayao', strength: 80 })).toBe('picx://styled/42/anime-hayao')
    expect(styledUrl('clip-0123456789abcdef', { id: 'own', strength: 100, ref: 'ab'.repeat(8) })).toBe(
      'picx://styled/clip-0123456789abcdef/own?ref=abababababababab'
    )
  })
})
