import { describe, expect, test } from 'vitest'
import {
  DEFAULT_EDITS,
  isIdentity,
  mirrorEdits,
  normalizeEdits,
  outputToSource,
  sourceToOutput,
  turnEdits,
  type EditParams
} from '../../src/shared/edits'
import { fixEye, healPatch, pickSource } from '../../src/renderer/src/editor/retouch'

const flat = (n: number, rgb: number[]): Uint8ClampedArray =>
  new Uint8ClampedArray(Array.from({ length: n * n }, () => [...rgb, 255]).flat())

describe('geometry', () => {
  const p = normalizeEdits({
    rotate90: 1,
    flipH: true,
    straighten: 7,
    perspV: 60,
    perspH: -30,
    crop: { x: 0.1, y: 0.2, w: 0.6, h: 0.5 }
  })
  test('points go to the original and back', () => {
    for (const [x, y] of [
      [0.2, 0.3],
      [0, 1],
      [0.9, 0.05]
    ]) {
      const [sx, sy] = outputToSource(600, 400, p, x, y)
      const [bx, by] = sourceToOutput(600, 400, p, sx, sy)
      expect(bx).toBeCloseTo(x, 5)
      expect(by).toBeCloseTo(y, 5)
    }
  })
  test('perspective never shows anything outside the photo, and up is narrower one way, down the other', () => {
    for (const v of [-100, 100, 40])
      for (const h of [-100, 0, 100])
        for (const [x, y] of [
          [0, 0],
          [1, 0],
          [0, 1],
          [1, 1]
        ]) {
          const q = outputToSource(600, 400, { ...DEFAULT_EDITS, perspV: v, perspH: h }, x, y)
          for (const c of q)
            (expect(c).toBeGreaterThanOrEqual(-1e-6), expect(c).toBeLessThanOrEqual(1 + 1e-6))
        }
    const w = (perspV: number, y: number): number => {
      const e = { ...DEFAULT_EDITS, perspV }
      return outputToSource(600, 400, e, 1, y)[0] - outputToSource(600, 400, e, 0, y)[0]
    }
    expect(w(50, 0)).toBeGreaterThan(w(50, 1))
    expect(w(-50, 0)).toBeLessThan(w(-50, 1))
  })
  test('turning and mirroring keep the perspective on the same content', () => {
    const e: EditParams = { ...DEFAULT_EDITS, perspV: 50, perspH: 20 }
    const [x, y] = [0.3, 0.2]
    const at = outputToSource(600, 400, e, x, y)
    const close = (q: number[]): void => q.forEach((v, i) => expect(v).toBeCloseTo(at[i], 4))
    close(outputToSource(600, 400, turnEdits(e, 1), 1 - y, x))
    close(outputToSource(600, 400, turnEdits(e, -1), y, 1 - x))
    close(outputToSource(600, 400, mirrorEdits(e), 1 - x, y))
    expect(turnEdits(turnEdits(e, 1), -1)).toEqual(e)
  })
})

test('saved retouching is checked: limits, nonsense dropped, nothing added to plain photos', () => {
  const p = normalizeEdits({
    spots: [{ x: 0.5, y: 2, r: 9, sx: 0.1, sy: 0.1 }, 5, null],
    eyes: 'no',
    strokes: [{ pts: [[0.1, 0.2], 'x'], r: 0.05, amount: 7 }, { pts: [] }],
    marks: [
      { type: 'text', text: ' ' },
      { type: 'bomb' },
      { type: 'arrow', x1: 0, y1: 0, x2: 1, y2: 1, color: 'javascript:' }
    ]
  })
  expect(p.spots).toEqual([{ x: 0.5, y: 1.5, r: 0.25, sx: 0.1, sy: 0.1 }])
  expect(p.eyes).toEqual([])
  expect(p.strokes).toEqual([{ pts: [[0.1, 0.2]], r: 0.05, amount: 1 }])
  expect(p.marks).toEqual([
    { type: 'arrow', x1: 0, y1: 0, x2: 1, y2: 1, text: '', color: '#ff3b30' }
  ])
  expect(isIdentity(p)).toBe(false)
  expect(normalizeEdits({})).toEqual(DEFAULT_EDITS)
  expect(isIdentity(normalizeEdits({}))).toBe(true)
})

test('healing covers a spot with what’s copied, matched to its surroundings', () => {
  const n = 20
  const patch = flat(n, [200, 150, 100])
  for (let i = 0; i < n * n; i++)
    if (Math.hypot((i % n) - 9.5, Math.floor(i / n) - 9.5) < 5) patch.set([0, 0, 0], i * 4)
  healPatch(patch, flat(n, [180, 140, 100]), n) // a darker part of the same wall
  for (let i = 0; i < patch.length; i += 4)
    expect([...patch.slice(i, i + 3)]).toEqual([200, 150, 100])
})

test('red-eye: red goes, skin and the white of the eye stay', () => {
  const n = 10
  const mid = (5 * n + 5) * 4
  const run = (rgb: number[]): number[] => {
    const p = flat(n, rgb)
    fixEye(p, n)
    return [...p.slice(mid, mid + 3)]
  }
  expect(run([200, 40, 50])).toEqual([45, 40, 50])
  expect(run([220, 180, 160])).toEqual([220, 180, 160])
  expect(run([240, 240, 240])).toEqual([240, 240, 240])
})

test('the copy comes from a matching, plain place inside the photo', () => {
  const [w, h] = [100, 60]
  const px = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < w * h; i++)
    px.set(i % w < 50 ? [90, 90, 90, 255] : [(i * 97) % 255, 20, 200, 255], i * 4) // plain left, busy right
  const s = pickSource(px, w, h, { x: 0.4, y: 0.5, r: 0.04 })
  expect(s.sx).toBeLessThan(0.46)
  expect(Math.hypot((s.sx - 0.4) * w, (s.sy - 0.5) * h)).toBeGreaterThan(8)
  const corner = pickSource(px, w, h, { x: 0.01, y: 0.01, r: 0.05 })
  expect(corner.sx * w).toBeGreaterThanOrEqual(5)
})
