import { describe, expect, test } from 'vitest'
import { dragCrop, fitAspect, MIN_CROP } from '../../src/renderer/src/editor/cropMath'

const close = (a: object, b: object): void => {
  const x = a as Record<string, number>
  for (const [k, v] of Object.entries(b as Record<string, number>)) expect(x[k], k).toBeCloseTo(v, 6)
}

describe('crop maths', () => {
  test('choosing an aspect reshapes the crop at once, centred in the current one', () => {
    close(fitAspect({ x: 0, y: 0, w: 1, h: 1 }, 16 / 9, 4 / 3), { x: 0, y: 0.125, w: 1, h: 0.75 })
    close(fitAspect({ x: 0.2, y: 0.2, w: 0.6, h: 0.6 }, 1, 2), { x: 0.35, y: 0.2, w: 0.3, h: 0.6 })
  })

  test('with an aspect, dragging the top-left corner keeps the bottom-right corner fixed', () => {
    const r = dragCrop('nw', { x: 0.2, y: 0.2, w: 0.6, h: 0.6 }, 0.1, 0, 1, 1)
    close(r, { x: 0.3, y: 0.3, w: 0.5, h: 0.5 })
  })

  test('with an aspect, dragging the top edge keeps the bottom edge fixed', () => {
    const r = dragCrop('n', { x: 0.2, y: 0.2, w: 0.6, h: 0.6 }, 0, 0.2, 1, 1)
    close(r, { y: 0.4, h: 0.4, w: 0.4 })
    expect(r.y + r.h).toBeCloseTo(0.8, 6)
  })

  test('never smaller than the minimum and never outside the frame, aspect kept', () => {
    const tiny = dragCrop('se', { x: 0.2, y: 0.2, w: 0.6, h: 0.6 }, -1, -1, 2, 1)
    expect(tiny.w).toBeGreaterThanOrEqual(MIN_CROP - 1e-9)
    expect(tiny.h).toBeGreaterThanOrEqual(MIN_CROP - 1e-9)
    expect(tiny.w / tiny.h).toBeCloseTo(2, 6)
    const big = dragCrop('se', { x: 0.5, y: 0.1, w: 0.2, h: 0.2 }, 5, 5, 1, 1)
    expect(big.x + big.w).toBeLessThanOrEqual(1 + 1e-9)
    expect(big.y + big.h).toBeLessThanOrEqual(1 + 1e-9)
    expect(big.w).toBeCloseTo(big.h, 6)
  })

  test('free crop and move behave as before', () => {
    close(dragCrop('e', { x: 0.2, y: 0.2, w: 0.3, h: 0.3 }, 0.1, 0.5, null, 1), { x: 0.2, y: 0.2, w: 0.4, h: 0.3 })
    close(dragCrop('move', { x: 0.2, y: 0.2, w: 0.3, h: 0.3 }, 0.9, -0.9, null, 1), { x: 0.7, y: 0, w: 0.3, h: 0.3 })
  })
})
