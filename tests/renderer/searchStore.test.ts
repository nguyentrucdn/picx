import { expect, test } from 'vitest'
import { useApp } from '../../src/renderer/src/store'

test('a selection never outlives the content results it was made in', () => {
  const s = useApp.getState()
  s.setQuery({ text: 'beach' })
  s.select([1], 'replace')
  s.setSearch(5) // results arrive below the name matches: nothing disappears
  expect([...useApp.getState().selection]).toEqual([1])
  s.setSearch(undefined) // a repeat search failed: its photos left the screen
  expect(useApp.getState().selection.size).toBe(0)
  s.setSearch(6)
  s.select([2], 'replace')
  s.setSearch(7)
  expect(useApp.getState().selection.size).toBe(0)
})
