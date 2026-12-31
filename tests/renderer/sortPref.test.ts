import { expect, test } from 'vitest'
import { buildRows } from '../../src/renderer/src/lib/layout'
import { parseSort } from '../../src/renderer/src/lib/sortPref'

test('a saved order is used where it makes sense, else the default', () => {
  expect(parseSort('name_asc', false)).toBe('name_asc')
  expect(parseSort('size_desc', true)).toBe('size_desc')
  expect(parseSort(null, false)).toBe('taken_desc')
  expect(parseSort(null, true)).toBe('album')
  expect(parseSort('album', false)).toBe('taken_desc')
  expect(parseSort('nonsense', true)).toBe('album')
})

test('a bucket without a key gets no heading', () => {
  expect(buildRows([{ key: '', count: 3 }], 2)).toEqual([
    { type: 'cells', startIndex: 0, count: 2 },
    { type: 'cells', startIndex: 2, count: 1 }
  ])
})
