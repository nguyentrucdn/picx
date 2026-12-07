import { describe, expect, test } from 'vitest'
import { reviewKeyAllowed } from '../../src/renderer/src/lib/reviewKeys'

describe('review shortcuts', () => {
  test('work on the review screen itself', () => {
    expect(reviewKeyAllowed({ key: 'a', targetTag: 'BODY', dialogOpen: false })).toBe(true)
    expect(reviewKeyAllowed({ key: 'Enter', targetTag: 'DIV', dialogOpen: false })).toBe(true)
  })
  test('never while a dialog is open or text is being typed', () => {
    expect(reviewKeyAllowed({ key: 'a', targetTag: 'BODY', dialogOpen: true })).toBe(false)
    expect(reviewKeyAllowed({ key: 'x', targetTag: 'INPUT', dialogOpen: false })).toBe(false)
    expect(reviewKeyAllowed({ key: 'x', targetTag: 'TEXTAREA', dialogOpen: false })).toBe(false)
    expect(reviewKeyAllowed({ key: 'x', targetTag: 'SELECT', dialogOpen: false })).toBe(false)
  })
  test('Enter and Space press a focused button instead of acting on the photo', () => {
    expect(reviewKeyAllowed({ key: 'Enter', targetTag: 'BUTTON', dialogOpen: false })).toBe(false)
    expect(reviewKeyAllowed({ key: ' ', targetTag: 'BUTTON', dialogOpen: false })).toBe(false)
    expect(reviewKeyAllowed({ key: 'k', targetTag: 'BUTTON', dialogOpen: false })).toBe(true)
  })
})
