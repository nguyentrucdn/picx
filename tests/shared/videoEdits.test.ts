import { describe, expect, test } from 'vitest'
import { DEFAULT_EDITS } from '../../src/shared/edits'
import * as V from '../../src/shared/videoEdits'

const clip = (key: string, ms: number, width = 1920, height = 1080): V.VideoClip => ({
  key,
  id: 1,
  name: key,
  ms,
  width,
  height,
  edits: { ...DEFAULT_EDITS }
})
const one = (): V.VideoProject => V.newProject([clip('a', 10_000)])
const two = (): V.VideoProject => V.newProject([clip('a', 10_000), clip('b', 4000, 1080, 1920)])

describe('cutting', () => {
  test('nothing changed: the whole video, as it was', () => {
    expect(V.segments(one())).toEqual([{ clip: 0, start: 0, end: 10_000 }])
    expect([V.isChanged(one()), V.keepsPicture(one())]).toEqual([false, true])
  })

  test('split twice and take out the middle; bring it back', () => {
    let p = V.splitAt(V.splitAt(one(), 3000), 5000)
    expect(p.parts).toHaveLength(3)
    expect(V.isChanged(p)).toBe(false) // only split
    p = V.removePart(p, 1)
    expect(V.segments(p)).toEqual([
      { clip: 0, start: 0, end: 3000 },
      { clip: 0, start: 5000, end: 10_000 }
    ])
    expect(V.finishedMs(p)).toBe(8000)
    expect(V.keepsPicture(p)).toBe(false)
    expect(V.gaps(p)).toEqual([{ start: 3000, end: 5000 }])
    p = V.restoreGap(p, V.gaps(p)[0])
    expect(V.segments(p)).toHaveLength(1)
  })

  test('too near an end, or outside what is kept, nothing is split; the last part stays', () => {
    expect(V.splitAt(one(), 100)).toEqual(one())
    expect(V.splitAt(V.trimTo(one(), 'start', 5000), 2000).parts).toHaveLength(1)
    expect(V.removePart(one(), 0)).toEqual(one())
  })

  test('trimming drops parts beyond it, and reaches out again', () => {
    const p = V.removePart(V.splitAt(V.splitAt(one(), 3000), 5000), 1)
    expect(V.trimTo(p, 'start', 6000).parts).toEqual([{ start: 6000, end: 10_000 }])
    expect(V.trimTo(p, 'end', 2000).parts).toEqual([{ start: 0, end: 2000 }])
    expect(V.trimTo(V.trimTo(p, 'start', 6000), 'start', 1000).parts).toEqual([
      { start: 1000, end: 10_000 }
    ])
    expect(V.trimTo(p, 'start', 9950)).toEqual(p)
  })

  test('edges stop at neighbours and keep something', () => {
    const p = V.removePart(V.splitAt(V.splitAt(one(), 3000), 5000), 1)
    expect(V.moveEdge(p, 0, 'end', 9000).parts[0].end).toBe(5000)
    expect(V.moveEdge(p, 1, 'start', 0).parts[1].start).toBe(3000)
    expect(V.moveEdge(p, 1, 'start', 99_000).parts[1].start).toBe(9800)
  })
})

describe('several videos', () => {
  test('one timeline', () => {
    const p = two()
    expect([V.total(p), V.offsetOf(p, 1)]).toEqual([14_000, 10_000])
    expect(V.clipAt(p, 9999)).toEqual({ clip: 0, ms: 9999 })
    expect(V.clipAt(p, 10_000)).toEqual({ clip: 1, ms: 0 })
    expect(V.clipAt(p, 99_000)).toEqual({ clip: 1, ms: 4000 })
    expect([V.isChanged(p), V.keepsPicture(p)]).toEqual([true, false])
  })

  test('reordering and removing take cuts and texts along', () => {
    let p = V.trimTo(V.trimTo(two(), 'start', 2000), 'end', 13_000)
    p = {
      ...p,
      texts: [
        {
          key: 't',
          text: 'x',
          color: '#fff',
          size: 0.1,
          x: 0.5,
          y: 0.5,
          start: 11_000,
          end: 12_000
        }
      ]
    }
    const r = V.rearrange(p, [1, 0])
    expect(V.segments(r)).toEqual([
      { clip: 0, start: 0, end: 3000 },
      { clip: 1, start: 2000, end: 10_000 }
    ])
    expect(r.texts[0]).toMatchObject({ start: 1000, end: 2000 })
    expect(V.rearrange(p, [0])).toMatchObject({ texts: [], parts: [{ start: 2000, end: 10_000 }] })
    expect(V.rearrange(V.trimTo(two(), 'end', 5000), [1]).parts).toEqual([{ start: 0, end: 4000 }])
  })
})

describe('the finished video', () => {
  test('times follow cuts and speed', () => {
    const p = { ...V.removePart(V.splitAt(V.splitAt(one(), 3000), 5000), 1), speed: 2 }
    expect(V.finishedMs(p)).toBe(4000)
    expect([0, 3000, 4000, 5000, 7000].map((t) => V.toFinished(p, t))).toEqual([
      0, 1500, 1500, 1500, 2500
    ])
    expect(V.finishedRange(p, 2000, 6000)).toEqual({ from: 1000, to: 2000 })
    expect(V.finishedRange(p, 3200, 4800)).toBeNull()
  })

  test('fades', () => {
    const p = { ...one(), fadeIn: 1000, fadeOut: 2000 }
    expect([0, 500, 5000, 9000, 10_000].map((t) => V.fadeAt(p, t))).toEqual([0, 0.5, 1, 0.5, 0])
  })

  test('size: the first one’s, smaller if asked, even, never larger', () => {
    expect(V.finishedSize(one())).toEqual({ width: 1920, height: 1080 })
    expect(V.finishedSize({ ...one(), side: 720 })).toEqual({ width: 1280, height: 720 })
    expect(V.finishedSize({ ...one(), side: 2160 })).toEqual({ width: 1920, height: 1080 })
    expect(V.keepsPicture({ ...one(), side: 2160 })).toBe(true)
    expect(V.keepsPicture({ ...one(), side: 720 })).toBe(false)
    expect(V.finishedSize(V.newProject([clip('b', 4000, 1081, 1921)]))).toEqual({
      width: 1082,
      height: 1922
    })
    expect(V.finishedSize(V.newProject([clip('b', 4000, 7680, 4320)])).width).toBe(4096)
    const turned = one()
    turned.clips[0].edits.rotate90 = 1
    expect(V.finishedSize(turned)).toEqual({ width: 1080, height: 1920 })
    expect(V.keepsPicture(turned)).toBe(true)
    expect(V.isChanged(turned)).toBe(true)
  })

  test('few bits for a long video mean a smaller picture', () => {
    const p = V.newProject([clip('a', 600_000, 3840, 2160)])
    const at = (maxMB: number): number => V.finishedSize({ ...p, maxMB }).height
    expect(at(1)).toBe(240)
    expect(at(100)).toBeLessThan(at(400))
    expect(at(5000)).toBe(2160)
  })

  test('sound alone leaves the picture', () => {
    const p = { ...one(), volume: 0.5, music: { token: 't', name: 'n', volume: 1 } }
    expect([V.isChanged(p), V.keepsPicture(p)]).toEqual([true, true])
  })
})
