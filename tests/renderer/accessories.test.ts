import { describe, expect, it } from 'vitest'
import type { FaceSpot } from '../../src/shared/edits'
import {
  ACCESSORIES,
  accessory,
  artAspect,
  placeAccessory
} from '../../src/renderer/src/editor/accessories'

/** A face on a 1000 × 1000 photo, eyes 0.2 apart, turned by `deg` (clockwise as seen) around the eyes' middle. */
function face(deg = 0): FaceSpot {
  const a = (deg * Math.PI) / 180
  const at = (dx: number, dy: number): [number, number] => [
    0.5 + dx * Math.cos(a) - dy * Math.sin(a),
    0.5 + dx * Math.sin(a) + dy * Math.cos(a)
  ]
  return {
    box: [0.3, 0.3, 0.4, 0.5],
    points: [at(-0.1, 0), at(0.1, 0), at(0, 0.12), at(-0.07, 0.22), at(0.07, 0.22)]
  }
}

describe('accessories', () => {
  it('has 20 original pictures, each with a viewBox and its own id', () => {
    expect(ACCESSORIES).toHaveLength(20)
    expect(new Set(ACCESSORIES.map((a) => a.id)).size).toBe(20)
    for (const a of ACCESSORIES) {
      expect(a.svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 \d+ \d+">/)
      expect(artAspect(a.id)).toBeGreaterThan(0.1)
      expect(a.name.length).toBeGreaterThan(2)
    }
  })

  it('glasses sit on the eyes and turn with them', () => {
    const rule = accessory('glasses-round')!.anchor
    const [s] = placeAccessory(face(), 'glasses-round', rule, 1000, 1000)
    expect(s).toMatchObject({ kind: 'art', id: 'glasses-round', flip: false })
    expect(s.x).toBeCloseTo(0.5)
    expect(s.y).toBeCloseTo(0.5)
    expect(s.angle).toBeCloseTo(0)
    expect(s.size).toBeCloseTo(rule.width * 0.2)
    const [t] = placeAccessory(face(30), 'glasses-round', rule, 1000, 1000)
    expect(t.angle).toBeCloseTo(30)
    expect(t.x).toBeCloseTo(0.5)
  })

  it('a hat sits above the eyes along a tilted face', () => {
    const rule = { at: 'head' as const, width: 2, up: 1.5 }
    const [s] = placeAccessory(face(), 'party-hat', rule, 1000, 1000)
    expect(s.x).toBeCloseTo(0.5)
    expect(s.y).toBeCloseTo(0.5 - 0.3)
    const [t] = placeAccessory(face(90), 'party-hat', rule, 1000, 1000) // lying on its side: up is to the right
    expect(t.x).toBeCloseTo(0.5 + 0.3)
    expect(t.y).toBeCloseTo(0.5)
    expect(t.angle).toBeCloseTo(90)
  })

  it('a wide photo: sizes are of the long side, positions of each side', () => {
    const f: FaceSpot = {
      box: [0, 0, 1, 1],
      points: [
        [0.4, 0.5],
        [0.5, 0.5],
        [0.45, 0.6],
        [0.42, 0.7],
        [0.48, 0.7]
      ]
    }
    const [s] = placeAccessory(f, 'glasses-round', { at: 'eyes', width: 2, up: 1 }, 2000, 1000)
    expect(s.size).toBeCloseTo((2 * 200) / 2000) // eyes 200 px apart
    expect(s.y).toBeCloseTo(0.5 - 200 / 1000)
  })

  it('cheeks give two, one under each eye', () => {
    const two = placeAccessory(face(), 'blush', { at: 'cheeks', width: 0.8, up: -0.5 }, 1000, 1000)
    expect(two).toHaveLength(2)
    expect(two[0].x).toBeCloseTo(0.4)
    expect(two[1].x).toBeCloseTo(0.6)
    expect(two[0].y).toBeCloseTo(0.6)
  })

  it('mouth and chin are measured from the mouth', () => {
    const [m] = placeAccessory(
      face(),
      'moustache',
      { at: 'nose-mouth', width: 1, up: 0 },
      1000,
      1000
    )
    expect(m.y).toBeCloseTo((0.62 + 0.72) / 2)
    const [c] = placeAccessory(face(), 'beard', { at: 'chin', width: 1, up: -1 }, 1000, 1000)
    expect(c.y).toBeCloseTo(0.72 + 0.2)
  })
})
