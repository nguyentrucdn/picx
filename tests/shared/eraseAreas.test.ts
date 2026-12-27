import { describe, expect, test } from 'vitest'
import type { Stroke } from '../../src/shared/edits'
import {
  anchorBox,
  groupBoxes,
  boxStrokes,
  grow,
  nearEdge,
  placeBox,
  type Box
} from '../../src/shared/eraseAreas'

const close = (a: Box, b: Box): void => {
  for (const k of ['x', 'y', 'w', 'h'] as const) expect(a[k]).toBeCloseTo(b[k], 6)
}

test('grow by a quarter of the height on every side, inside the photo', () => {
  close(grow({ x: 0.5, y: 0.5, w: 0.1, h: 0.1 }, 1000, 1000), {
    x: 0.475,
    y: 0.475,
    w: 0.15,
    h: 0.15
  })
  const g = grow({ x: 0, y: 0.95, w: 0.2, h: 0.05 }, 1000, 1000)
  expect(g.x).toBe(0)
  expect(g.y + g.h).toBeLessThanOrEqual(1)
})

test('near the edges', () => {
  expect(nearEdge({ x: 0.85, y: 0.4, w: 0.1, h: 0.1 })).toBe(true)
  expect(nearEdge({ x: 0.4, y: 0.05, w: 0.2, h: 0.1 })).toBe(true)
  expect(nearEdge({ x: 0.4, y: 0.4, w: 0.2, h: 0.2 })).toBe(false)
  // a date stamp whose box reaches past the band still counts: its middle is near the edge
  expect(nearEdge({ x: 0.69, y: 0.79, w: 0.29, h: 0.18 })).toBe(true)
})

describe('same spot', () => {
  // drawn bottom-right on 4000×3000: 100 px from the right and bottom, 400×100 px
  const drawn: Box = {
    x: (4000 - 100 - 400) / 4000,
    y: (3000 - 100 - 100) / 3000,
    w: 400 / 4000,
    h: 100 / 3000
  }
  const a = anchorBox(drawn)
  const px = (b: Box, w: number, h: number): Record<'l' | 't' | 'r' | 'b' | 'w' | 'h', number> => ({
    l: b.x * w,
    t: b.y * h,
    r: (1 - b.x - b.w) * w,
    b: (1 - b.y - b.h) * h,
    w: b.w * w,
    h: b.h * h
  })

  test('anchored to its nearest corner', () => expect(a.corner).toBe('br'))
  test('on a portrait photo of the same size', () => {
    const p = px(placeBox(a, 3000, 4000, 4000, 3000), 3000, 4000)
    for (const [k, v] of [
      ['r', 100],
      ['b', 100],
      ['w', 400],
      ['h', 100]
    ] as const)
      expect(p[k]).toBeCloseTo(v, 3)
  })
  test('on a smaller photo, scaled by the shorter side', () => {
    const p = px(placeBox(a, 2000, 1500, 4000, 3000), 2000, 1500)
    for (const [k, v] of [
      ['r', 50],
      ['b', 50],
      ['w', 200],
      ['h', 50]
    ] as const)
      expect(p[k]).toBeCloseTo(v, 3)
  })
  test('always inside the photo', () => {
    const b = placeBox(anchorBox({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 }), 100, 1000, 1000, 100)
    expect(b.x).toBeGreaterThanOrEqual(0)
    expect(b.y).toBeGreaterThanOrEqual(0)
    expect(b.x + b.w).toBeLessThanOrEqual(1 + 1e-9)
    expect(b.y + b.h).toBeLessThanOrEqual(1 + 1e-9)
  })
})

/** Where strokes go on a w × h photo, as the engine draws them (lines 2r wide, with round ends). */
function brushed(strokes: Stroke[], w: number, h: number): Uint8Array {
  const m = new Uint8Array(w * h)
  for (const k of strokes) {
    const r = Math.max(1, k.r * Math.max(w, h))
    const pts = k.pts.map(([x, y]) => [x * w, y * h])
    const segs = pts.length > 1 ? pts.slice(1).map((p, i) => [pts[i], p]) : [[pts[0], pts[0]]]
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        for (const [[ax, ay], [bx, by]] of segs) {
          const dx = bx - ax
          const dy = by - ay
          const t =
            dx || dy
              ? Math.max(
                  0,
                  Math.min(1, ((x + 0.5 - ax) * dx + (y + 0.5 - ay) * dy) / (dx * dx + dy * dy))
                )
              : 0
          if (Math.hypot(x + 0.5 - (ax + t * dx), y + 0.5 - (ay + t * dy)) <= r) {
            m[y * w + x] = 1
            break
          }
        }
      }
  }
  return m
}

test.each([
  [300, 40],
  [40, 300],
  [100, 100]
])('strokes cover a %i × %i px box, and little else', (bw, bh) => {
  const [W, H] = [1000, 800]
  const box: Box = { x: 200 / W, y: 300 / H, w: bw / W, h: bh / H }
  const m = brushed(boxStrokes(box, W, H), W, H)
  let inside = 0
  let outside = 0
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      if (!m[y * W + x]) continue
      if (x >= 200 && x < 200 + bw && y >= 300 && y < 300 + bh) inside++
      else outside++
    }
  expect(inside / (bw * bh)).toBeGreaterThanOrEqual(0.99)
  expect(outside / (bw * bh)).toBeLessThanOrEqual(0.35)
  for (const k of boxStrokes(box, W, H)) expect(k.amount).toBe(1)
})

describe('groupBoxes', () => {
  const W = 1000
  const H = 800
  test('areas that overlap or touch are filled together; far ones apart', () => {
    const a: Box = { x: 0.1, y: 0.1, w: 0.3, h: 0.05 }
    const b: Box = { x: 0.1, y: 0.15, w: 0.3, h: 0.05 } // touches a
    const c: Box = { x: 0.1, y: 0.2005, w: 0.3, h: 0.05 } // 0.4 px below b: touching
    const far: Box = { x: 0.7, y: 0.8, w: 0.2, h: 0.05 }
    const g = groupBoxes([a, far, c, b], W, H)
    expect(g.map((x) => x.length).sort()).toEqual([1, 3])
    expect(g.find((x) => x.length === 1)).toEqual([far])
  })
  test('a gap of a few pixels keeps them apart', () => {
    const a: Box = { x: 0.1, y: 0.1, w: 0.3, h: 0.05 }
    const b: Box = { x: 0.1, y: 0.16, w: 0.3, h: 0.05 } // 8 px below
    expect(groupBoxes([a, b], W, H)).toHaveLength(2)
  })
})
