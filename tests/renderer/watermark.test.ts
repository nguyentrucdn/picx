import { describe, expect, test } from 'vitest'
import { watermarkBox } from '../../src/renderer/src/editor/watermark'
import { DEFAULT_WATERMARK, type Watermark } from '../../src/shared/types'

const wm = (o: Partial<Watermark> = {}): Watermark => ({ ...DEFAULT_WATERMARK, name: 'W', ...o })

describe('watermarkBox', () => {
  test('size is a share of the width', () => {
    expect(watermarkBox(1000, 800, wm({ size: 20, margin: 3 }), 4)).toEqual({ x: 1000 - 200 - 24, y: 800 - 50 - 24, w: 200, h: 50 })
  })

  test('each corner and the centre', () => {
    const at = (place: Watermark['place']): { x: number; y: number } => {
      const b = watermarkBox(1000, 800, wm({ place }), 4)
      return { x: b.x, y: b.y }
    }
    expect(at('top-left')).toEqual({ x: 24, y: 24 })
    expect(at('top-right')).toEqual({ x: 776, y: 24 })
    expect(at('bottom-left')).toEqual({ x: 24, y: 726 })
    expect(at('centre')).toEqual({ x: 400, y: 375 })
  })

  test('never taller than 40% of the photo', () => {
    const b = watermarkBox(1000, 200, wm({ size: 80 }), 1)
    expect(b.h).toBeCloseTo(80)
    expect(b.w).toBeCloseTo(80)
  })

  test('a tiny photo still gets a mark inside it', () => {
    const b = watermarkBox(40, 30, wm({ size: 2 }), 10)
    expect(b.w).toBeGreaterThanOrEqual(1)
    expect(b.h).toBeGreaterThanOrEqual(1)
    expect(b.x).toBeGreaterThanOrEqual(0)
    expect(b.y).toBeGreaterThanOrEqual(0)
    expect(b.x + b.w).toBeLessThanOrEqual(40)
    expect(b.y + b.h).toBeLessThanOrEqual(30)
  })

  test('a big margin never pushes the mark off the photo', () => {
    const b = watermarkBox(100, 100, wm({ size: 80, margin: 20, place: 'bottom-right' }), 1)
    expect(b.x).toBeGreaterThanOrEqual(0)
    expect(b.x + b.w).toBeLessThanOrEqual(100)
    expect(b.y + b.h).toBeLessThanOrEqual(100)
  })
})
