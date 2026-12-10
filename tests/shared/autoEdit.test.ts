import { describe, expect, test } from 'vitest'
import { autoLook } from '../../src/shared/autoEdit'
import { DEFAULT_EDITS, lookOf, normalizeEdits, sameLook, withLook } from '../../src/shared/edits'

/** A picture of greys from lo to hi (0–1), times a colour. */
const ramp = (lo: number, hi: number, tone = [1, 1, 1], power = 1): number[] =>
  Array.from({ length: 1000 }, (_, i) => {
    const v = lo + (hi - lo) * (i / 999) ** power
    return [...tone.map((t) => Math.min(255, Math.round(v * t * 255))), 255]
  }).flat()

describe('autoLook', () => {
  test('a good photo is left almost alone', () => {
    const l = autoLook(ramp(0.01, 0.99))
    expect(Math.abs(l.exposure ?? 0)).toBeLessThan(0.15)
    expect(
      [l.whites ?? 0, l.blacks ?? 0, l.temperature ?? 0, l.tint ?? 0].every((v) => Math.abs(v) < 5)
    ).toBe(true)
  })
  test('too dark gets brighter, too bright gets darker, within reason', () => {
    expect(autoLook(ramp(0, 0.4)).exposure).toBeGreaterThan(0.3)
    expect(autoLook(ramp(0, 0.05)).exposure).toBeLessThanOrEqual(0.8)
    expect(autoLook(ramp(0.5, 1)).exposure).toBeLessThan(-0.2)
  })
  test('a hazy photo gets real blacks and whites', () => {
    const l = autoLook(ramp(0.25, 0.75))
    expect(l.blacks).toBeLessThan(-20)
    expect(l.whites).toBeGreaterThan(20)
  })
  test('a blue cast is warmed, an orange one cooled, a green one made pinker', () => {
    expect(autoLook(ramp(0.05, 0.95, [0.92, 0.97, 1])).temperature).toBeGreaterThan(5)
    expect(autoLook(ramp(0.05, 0.95, [1, 0.96, 0.9])).temperature).toBeLessThan(-5)
    expect(autoLook(ramp(0.05, 0.9, [0.93, 1, 0.93])).tint).toBeGreaterThan(5)
  })
  test('black-and-white stays so; empty and flat pictures are left alone', () => {
    expect(autoLook(ramp(0, 0.4)).vibrance).toBeUndefined()
    expect(autoLook([])).toEqual({})
    expect(autoLook(ramp(0.3, 0.3))).toEqual({})
  })
})

test('a look is applied without touching the crop and rotation', () => {
  const p = normalizeEdits({
    exposure: 1,
    rotate90: 1,
    straighten: 3,
    flipH: true,
    crop: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 },
    preset: 'vivid'
  })
  const q = withLook(p, { contrast: 20 })
  expect(q).toEqual({ ...p, exposure: 0, contrast: 20, preset: null })
  expect(sameLook(lookOf(q), { contrast: 20 })).toBe(true)
  expect(withLook(p, lookOf(p), 'vivid')).toEqual(p)
})

test('edits saved by older versions gain the new sliders at zero', () => {
  expect(normalizeEdits({ exposure: 1 })).toEqual({ ...DEFAULT_EDITS, exposure: 1 })
  expect(normalizeEdits({ sharpness: -5, noise: 500 })).toMatchObject({ sharpness: 0, noise: 100 })
})
