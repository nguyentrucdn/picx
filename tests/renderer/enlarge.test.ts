import { describe, expect, it } from 'vitest'
import { enlargeScale, MAX_ENLARGED } from '../../src/renderer/src/editor/enlarge'

describe('enlarge', () => {
  it('enlarge is capped for big photos', () => {
    expect(MAX_ENLARGED).toBe(16384)
    expect(enlargeScale(3000, 2000, 4)).toEqual({ scale: 4, capped: false })
    expect(enlargeScale(6000, 4000, 4)).toEqual({ scale: 2, capped: true }) // 4× would be 24 000 px
    expect(enlargeScale(6000, 4000, 2)).toEqual({ scale: 2, capped: false })
    expect(enlargeScale(9000, 6000, 2)).toEqual({ scale: 1, capped: true }) // even 2× is too big
    expect(enlargeScale(4096, 100, 4)).toEqual({ scale: 4, capped: false }) // exactly the limit
    expect(enlargeScale(100, 100, 1)).toEqual({ scale: 1, capped: false })
  })
})
