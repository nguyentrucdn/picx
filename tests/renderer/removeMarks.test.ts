import { expect, test } from 'vitest'
import { marksSelectionNote } from '../../src/renderer/src/components/marksLimit'

test('a selection of up to 100 photos can be reviewed', () => {
  expect(marksSelectionNote(0)).toBe('Only photos can be edited this way.')
  expect(marksSelectionNote(1)).toBeNull()
  expect(marksSelectionNote(100)).toBeNull()
  expect(marksSelectionNote(101)).toBe('Choose up to 100 photos at a time.')
})
