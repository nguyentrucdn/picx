import { describe, expect, test } from 'vitest'
import { buildRows, monthLabel, rowIndexOfItem } from '../../src/renderer/src/lib/layout'

describe('buildRows', () => {
  test('a bucket’s own heading replaces the month', () => {
    expect(buildRows([{ key: 'name', count: 1, label: 'Name matches (1)' }], 2)[0]).toEqual({ type: 'header', key: 'name', label: 'Name matches (1)' })
  })

  test('month headers followed by rows of cells with global indexes', () => {
    const rows = buildRows(
      [
        { key: '2026-12', count: 5 },
        { key: '2026-11', count: 3 }
      ],
      2
    )
    expect(rows).toEqual([
      { type: 'header', key: '2026-12', label: 'December 2026' },
      { type: 'cells', startIndex: 0, count: 2 },
      { type: 'cells', startIndex: 2, count: 2 },
      { type: 'cells', startIndex: 4, count: 1 },
      { type: 'header', key: '2026-11', label: 'November 2026' },
      { type: 'cells', startIndex: 5, count: 2 },
      { type: 'cells', startIndex: 7, count: 1 }
    ])
  })

  test('no buckets gives no rows; columns below 1 are treated as 1', () => {
    expect(buildRows([], 4)).toEqual([])
    expect(buildRows([{ key: '2026-01', count: 2 }], 0)).toHaveLength(3)
  })

  test('without headers (albums) all items flow in one block', () => {
    expect(buildRows([{ key: '', count: 3 }], 2, false)).toEqual([
      { type: 'cells', startIndex: 0, count: 2 },
      { type: 'cells', startIndex: 2, count: 1 }
    ])
  })

  test('rowIndexOfItem finds the row holding a global item index', () => {
    const rows = buildRows([{ key: '2026-12', count: 5 }, { key: '2026-11', count: 3 }], 2)
    expect(rowIndexOfItem(rows, 0)).toBe(1)
    expect(rowIndexOfItem(rows, 4)).toBe(3)
    expect(rowIndexOfItem(rows, 5)).toBe(5)
    expect(rowIndexOfItem(rows, 99)).toBe(-1)
  })

  test('month label for unknown keys falls back to the key', () => {
    expect(monthLabel('1970-01')).toBe('January 1970')
    expect(monthLabel('garbage')).toBe('garbage')
  })
})
