import { describe, expect, test } from 'vitest'
import { offsetOfItem, buildRows } from '../../src/renderer/src/lib/layout'
import { parseStripPrefs } from '../../src/renderer/src/lib/stripPrefs'
import { parseSize, THUMB } from '../../src/renderer/src/lib/thumbPref'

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
