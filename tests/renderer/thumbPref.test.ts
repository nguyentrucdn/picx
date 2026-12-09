import { describe, expect, test } from 'vitest'
import { offsetOfItem, buildRows } from '../../src/renderer/src/lib/layout'
import { parseStripPrefs } from '../../src/renderer/src/lib/stripPrefs'
import { nudgeSize, parseSize, THUMB, wheelSize } from '../../src/renderer/src/lib/thumbPref'
import { STRIP_SIZE } from '../../src/renderer/src/lib/stripPrefs'

test('a saved thumbnail size is kept within its limits; nonsense gives the default', () => {
  expect(['240', 90, '5', '9999'].map((v) => parseSize(v, THUMB))).toEqual([240, 90, 80, 400])
  expect([null, '', ' ', 'big', undefined, NaN].map((v) => parseSize(v, THUMB))).toEqual(Array(6).fill(180))
})

test('the folder strip remembers its size; preferences saved before it had one still load', () => {
  expect(parseStripPrefs('{"dock":"left","collapsed":true}')).toEqual({ dock: 'left', collapsed: true, size: 84 })
  expect(parseStripPrefs('{"size":500}').size).toBe(200)
})

describe('offsetOfItem', () => {
  test('where an item’s row starts', () => {
    const rows = buildRows([{ key: '2026-12', count: 5 }, { key: '2026-11', count: 3 }], 2)
    expect([0, 1, 4, 6].map((i) => offsetOfItem(rows, i, 100, 44))).toEqual([44, 44, 244, 388])
    expect(offsetOfItem(rows, 99, 100, 44)).toBe(-1)
  })
})

describe('changing the size by click and by scroll', () => {
  test('the small and big icons: an eighth of the range a click, on the step, within the limits', () => {
    expect(nudgeSize(180, THUMB, 1)).toBe(220)
    expect(nudgeSize(180, THUMB, -1)).toBe(140)
    expect(nudgeSize(390, THUMB, 1)).toBe(400)
    expect(nudgeSize(85, THUMB, -1)).toBe(80)
    expect(nudgeSize(84, STRIP_SIZE, 1) % STRIP_SIZE.step).toBe(0)
  })
  test('⌘/Ctrl + scroll and pinch: up or spread is bigger; small trackpad steps add up', () => {
    expect(wheelSize(180, THUMB, -100)).toBeGreaterThan(180)
    expect(wheelSize(180, THUMB, 100)).toBeLessThan(180)
    expect(wheelSize(180, THUMB, -100000)).toBe(THUMB.max)
    expect(wheelSize(180, THUMB, 100000)).toBe(THUMB.min)
    let v = 180
    for (let i = 0; i < 40; i++) v = wheelSize(v, THUMB, -3) // unrounded, so many small steps count
    expect(v).toBeGreaterThan(200)
  })
})
