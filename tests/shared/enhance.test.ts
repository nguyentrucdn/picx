import { expect, test } from 'vitest'
import { enhancePlan, isMonochrome, type EnhanceFix } from '../../src/shared/enhance'

const fill = (n: number, px: () => [number, number, number]): Uint8ClampedArray => {
  const a = new Uint8ClampedArray(n * 4)
  for (let i = 0; i < n; i++) a.set([...px(), 255], i * 4)
  return a
}

test('black and white is told from colour', () => {
  expect(isMonochrome(fill(100, () => [120, 120, 120]))).toBe(true)
  let k = 0
  expect(isMonochrome(fill(100, () => (k++ % 2 ? [100, 102, 99] : [180, 178, 181])))).toBe(true)
  expect(isMonochrome(fill(100, () => [200, 40, 40]))).toBe(false)
  expect(isMonochrome(new Uint8ClampedArray(0))).toBe(false)
})

const all = new Set<EnhanceFix>(['light', 'shake', 'faces', 'haze', 'colour'])

test('each fix only where it makes sense', () => {
  expect(enhancePlan(all, { faces: false, mono: false })).toEqual({
    set: { deblur: 60, haze: -40 },
    light: true,
    skipped: ['faces', 'colour']
  })
  expect(enhancePlan(all, { faces: true, mono: true })).toEqual({
    set: { deblur: 60, restore: 70, haze: -40, colorize: 100 },
    light: true,
    skipped: []
  })
  expect(enhancePlan(new Set(['light']), { faces: false, mono: false })).toEqual({
    set: {},
    light: true,
    skipped: []
  })
})
