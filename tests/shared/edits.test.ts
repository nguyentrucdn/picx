import { describe, expect, test } from 'vitest'
import {
  DEFAULT_EDITS, PRESETS, geometryMatrix, isIdentity, lookOf, mirrorEdits, normalizeEdits, outputSize, sameLook, straightenInscribedScale, turnEdits, withLook,
  type EditParams
} from '../../src/shared/edits'

/** Apply a column-major 3×3 matrix to (u, v, 1). */
function map(m: Float32Array, u: number, v: number): [number, number] {
  return [m[0] * u + m[3] * v + m[6], m[1] * u + m[4] * v + m[7]]
}
const close = (a: [number, number], b: [number, number]) => {
  expect(a[0]).toBeCloseTo(b[0], 5)
  expect(a[1]).toBeCloseTo(b[1], 5)
}

describe('normalizeEdits', () => {
  test('clamps ranges, drops unknown keys and repairs bad values', () => {
    const p = normalizeEdits({ exposure: 9, contrast: -500, rotate90: 7, straighten: 90, bogus: 1, saturation: 'x', flipH: 1 })
    expect(p.exposure).toBe(3)
    expect(p.contrast).toBe(-100)
    expect(p.rotate90).toBe(3)
    expect(p.straighten).toBe(45)
    expect(p.saturation).toBe(0)
    expect(p.flipH).toBe(true)
    expect('bogus' in p).toBe(false)
  })

  test('crop is clamped inside the frame or dropped when degenerate', () => {
    const c = normalizeEdits({ crop: { x: 0.8, y: -1, w: 0.5, h: 0.5 } }).crop!
    expect([c.x, c.y, c.h]).toEqual([0.8, 0, 0.5])
    expect(c.w).toBeCloseTo(0.2, 9)
    expect(normalizeEdits({ crop: { x: 0, y: 0, w: 0, h: 1 } }).crop).toBeNull()
    expect(normalizeEdits({ crop: 'nope' }).crop).toBeNull()
    expect(normalizeEdits(null)).toEqual(DEFAULT_EDITS)
  })

  test('identity detection', () => {
    expect(isIdentity(DEFAULT_EDITS)).toBe(true)
    expect(isIdentity({ ...DEFAULT_EDITS, preset: 'vivid' })).toBe(true) // a label alone changes nothing
    expect(isIdentity({ ...DEFAULT_EDITS, tint: 1 })).toBe(false)
    expect(isIdentity({ ...DEFAULT_EDITS, crop: { x: 0, y: 0, w: 1, h: 1 } })).toBe(true)
  })

  test('presets only use known keys within range', () => {
    for (const p of Object.values(PRESETS)) expect(normalizeEdits({ ...p })).toMatchObject(p)
    expect(PRESETS.mono.saturation).toBe(-100)
  })
})

describe('geometry', () => {
  test('output size follows quarter turns and crop', () => {
    expect(outputSize(4000, 3000, DEFAULT_EDITS)).toEqual({ w: 4000, h: 3000 })
    expect(outputSize(4000, 3000, { ...DEFAULT_EDITS, rotate90: 1 })).toEqual({ w: 3000, h: 4000 })
    expect(outputSize(4000, 3000, { ...DEFAULT_EDITS, crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } })).toEqual({ w: 2000, h: 1500 })
  })

  test('identity maps output UV to the same source UV', () => {
    const m = geometryMatrix(400, 300, DEFAULT_EDITS)
    close(map(m, 0, 0), [0, 0])
    close(map(m, 1, 1), [1, 1])
    close(map(m, 0.25, 0.75), [0.25, 0.75])
  })

  test('a clockwise quarter turn puts the source bottom-left at the output top-left', () => {
    const m = geometryMatrix(400, 300, { ...DEFAULT_EDITS, rotate90: 1 })
    close(map(m, 0, 0), [0, 1])
    close(map(m, 1, 0), [0, 0])
    close(map(m, 0.5, 0.5), [0.5, 0.5])
  })

  test('flips mirror the output', () => {
    close(map(geometryMatrix(400, 300, { ...DEFAULT_EDITS, flipH: true }), 0, 0), [1, 0])
    close(map(geometryMatrix(400, 300, { ...DEFAULT_EDITS, flipV: true }), 0, 0), [0, 1])
    close(map(geometryMatrix(400, 300, { ...DEFAULT_EDITS, rotate90: 2 }), 0, 0), [1, 1])
  })

  test('crop selects a sub-rectangle', () => {
    const m = geometryMatrix(400, 300, { ...DEFAULT_EDITS, crop: { x: 0.5, y: 0.25, w: 0.5, h: 0.5 } })
    close(map(m, 0, 0), [0.5, 0.25])
    close(map(m, 1, 1), [1, 0.75])
  })

  test('straighten zooms just enough that every output corner stays inside the photo', () => {
    const s = straightenInscribedScale(4000, 3000, 10)
    expect(s).toBeGreaterThan(1)
    const m = geometryMatrix(4000, 3000, { ...DEFAULT_EDITS, straighten: 10 })
    for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const [x, y] = map(m, u, v)
      expect(x).toBeGreaterThanOrEqual(-1e-6)
      expect(x).toBeLessThanOrEqual(1 + 1e-6)
      expect(y).toBeGreaterThanOrEqual(-1e-6)
      expect(y).toBeLessThanOrEqual(1 + 1e-6)
    }
    close(map(m, 0.5, 0.5), [0.5, 0.5])
    expect(outputSize(4000, 3000, { ...DEFAULT_EDITS, straighten: 10 })).toEqual({ w: 4000, h: 3000 })
  })
})

describe('turnEdits / mirrorEdits', () => {
  const cases: EditParams[] = []
  for (const rotate90 of [0, 1, 2, 3] as const)
    for (const [flipH, flipV] of [[false, false], [true, false], [false, true], [true, true]])
      for (const straighten of [0, 7, -5])
        for (const crop of [null, { x: 0.1, y: 0.2, w: 0.5, h: 0.6 }])
          cases.push({ ...DEFAULT_EDITS, rotate90, flipH, flipV, straighten, crop, exposure: 0.5 })
  const pts: [number, number][] = [[0, 0], [1, 0], [0.3, 0.8], [0.5, 0.5], [1, 1]]
  const sizes: [number, number][] = [[600, 400], [300, 900]]

  test('a clockwise turn shows the same picture turned clockwise (crop and straighten kept)', () => {
    for (const [w, h] of sizes)
      for (const p of cases) {
        const a = geometryMatrix(w, h, p)
        const cw = geometryMatrix(w, h, turnEdits(p, 1))
        const ccw = geometryMatrix(w, h, turnEdits(p, -1))
        for (const [u, v] of pts) {
          close(map(cw, u, v), map(a, v, 1 - u))
          close(map(ccw, u, v), map(a, 1 - v, u))
        }
      }
  })

  test('a mirror shows the same picture flipped left-right', () => {
    for (const [w, h] of sizes)
      for (const p of cases) {
        const a = geometryMatrix(w, h, p)
        const m = geometryMatrix(w, h, mirrorEdits(p))
        for (const [u, v] of pts) close(map(m, u, v), map(a, 1 - u, v))
      }
  })

  test('four turns or two mirrors give back the same edits; other settings untouched', () => {
    for (const p of cases) {
      let q = p
      for (let i = 0; i < 4; i++) q = turnEdits(q, 1)
      expect(normalizeEdits(q)).toEqual(normalizeEdits(p))
      expect(normalizeEdits(mirrorEdits(mirrorEdits(p)))).toEqual(normalizeEdits(p))
      expect(turnEdits(p, 1).exposure).toBe(0.5)
    }
  })

  test('the output size swaps on a turn', () => {
    expect(outputSize(600, 400, turnEdits(DEFAULT_EDITS, 1))).toEqual(outputSize(400, 600, DEFAULT_EDITS))
  })
})

describe('styles in edits', () => {
  test('normalizeEdits keeps a style, clamps strength, keeps unknown ids', () => {
    expect(normalizeEdits({ style: { id: 'gone-model', strength: 150 } }).style).toEqual({ id: 'gone-model', strength: 100 })
    expect(normalizeEdits({ style: { id: 'fx-oil', strength: 40, ref: 'ab'.repeat(8) } }).style).toEqual({ id: 'fx-oil', strength: 40, ref: 'ab'.repeat(8) })
    expect(normalizeEdits({ style: { id: 'fx-oil', strength: 40, ref: '../x' } }).style).toEqual({ id: 'fx-oil', strength: 40 })
    expect(normalizeEdits({ style: { id: 'fx-oil' } }).style).toEqual({ id: 'fx-oil', strength: 100 })
    expect(normalizeEdits({ style: { id: 'BAD ID', strength: 50 } }).style).toBeNull()
    expect(normalizeEdits({}).style).toBeNull()
    expect(DEFAULT_EDITS.style).toBeNull()
  })

  test('a style is not identity', () => {
    expect(isIdentity({ ...DEFAULT_EDITS, style: { id: 'fx-cartoon', strength: 100 } })).toBe(false)
  })

  test('copied looks carry the style; looks without one (Auto, built-in presets) keep the photo\'s', () => {
    const styled: EditParams = { ...DEFAULT_EDITS, exposure: 1, style: { id: 'fx-cartoon', strength: 60 } }
    expect(lookOf(styled).style).toEqual({ id: 'fx-cartoon', strength: 60 })
    expect('style' in lookOf(DEFAULT_EDITS)).toBe(false)
    expect(withLook(DEFAULT_EDITS, lookOf(styled)).style).toEqual({ id: 'fx-cartoon', strength: 60 })
    expect(withLook(styled, { contrast: 10 }).style).toEqual({ id: 'fx-cartoon', strength: 60 })
    expect(withLook(styled, PRESETS.warm, 'warm').style).toEqual({ id: 'fx-cartoon', strength: 60 })
    expect(sameLook(lookOf(styled), lookOf({ ...styled, style: null }))).toBe(false)
  })
})
