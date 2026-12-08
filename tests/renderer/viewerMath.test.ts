import { describe, expect, test } from 'vitest'
import { actualScale, clampZoom, zoomPercent } from '../../src/renderer/src/lib/zoom'
import { virtualRange } from '../../src/renderer/src/lib/virtualRange'
import { DEFAULT_STRIP, parseStripPrefs } from '../../src/renderer/src/lib/stripPrefs'

describe('zoom math', () => {
  test('actual size is the original long side over the fitted long side', () => {
    expect(actualScale(4000, 1000)).toBe(4)
    expect(actualScale(800, 1000)).toBe(0.8)
    expect(actualScale(4000, 0)).toBe(1)
  })
  test('percent of original pixels', () => {
    expect(zoomPercent(1, 1000, 4000)).toBe(25)
    expect(zoomPercent(4, 1000, 4000)).toBe(100)
  })
  test('zoom stays between fit and max(8×, actual size)', () => {
    expect(clampZoom(0.5, 4)).toBe(1)
    expect(clampZoom(20, 4)).toBe(8)
    expect(clampZoom(20, 12)).toBe(12)
    expect(clampZoom(3, 4)).toBe(3)
  })
})

describe('virtualRange', () => {
  test('visible items plus overscan, clamped to the list', () => {
    expect(virtualRange(0, 500, 100, 1000, 2)).toEqual([0, 6])
    expect(virtualRange(1050, 500, 100, 1000, 2)).toEqual([8, 17])
    expect(virtualRange(99_000, 1000, 100, 1000, 2)).toEqual([988, 999])
  })
  test('empty list', () => {
    expect(virtualRange(0, 500, 100, 0, 2)).toEqual([0, -1])
  })
})

describe('strip preferences', () => {
  test('defaults: docked at the bottom, open', () => {
    expect(DEFAULT_STRIP).toEqual({ dock: 'bottom', collapsed: false, size: 84 })
    expect(parseStripPrefs(null)).toEqual(DEFAULT_STRIP)
  })
  test('valid values round-trip; malformed values fall back per field', () => {
    expect(parseStripPrefs('{"dock":"left","collapsed":true}')).toEqual({ dock: 'left', collapsed: true, size: 84 })
    expect(parseStripPrefs('{"dock":"middle","collapsed":"yes"}')).toEqual(DEFAULT_STRIP)
    expect(parseStripPrefs('not json')).toEqual(DEFAULT_STRIP)
    expect(parseStripPrefs('{"dock":"top"}')).toEqual({ dock: 'top', collapsed: false, size: 84 })
  })
})
