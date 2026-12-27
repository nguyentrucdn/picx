import { expect, test } from 'vitest'
import { maxSideFor } from '../../src/renderer/src/editor/exportSize'

test('the long edge for each export size', () => {
  expect(maxSideFor(null, 2000, 1000)).toBeNull()
  expect(maxSideFor({ longEdge: 1600 }, 2000, 1000)).toBe(1600)
  expect(maxSideFor({ width: 800 }, 2000, 1000)).toBe(800)
  expect(maxSideFor({ width: 800 }, 1000, 2000)).toBe(1600)
  expect(maxSideFor({ width: 0 }, 1000, 2000)).toBe(2) // never below 1 px wide
})
