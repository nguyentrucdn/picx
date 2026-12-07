import { describe, expect, test } from 'vitest'
import { EditHistory } from '../../src/renderer/src/editor/history'

describe('EditHistory', () => {
  test('push, undo and redo', () => {
    const h = new EditHistory({ v: 0 })
    h.set({ v: 1 })
    h.set({ v: 2 })
    expect(h.current).toEqual({ v: 2 })
    expect(h.undo()).toEqual({ v: 1 })
    expect(h.undo()).toEqual({ v: 0 })
    expect(h.canUndo).toBe(false)
    expect(h.redo()).toEqual({ v: 1 })
    h.set({ v: 9 }) // a new change drops the redo branch
    expect(h.canRedo).toBe(false)
  })

  test('a slider drag (same key until commit) is one undo step', () => {
    const h = new EditHistory({ v: 0 })
    h.set({ v: 1 }, 'exposure')
    h.set({ v: 2 }, 'exposure')
    h.set({ v: 3 }, 'exposure')
    h.commit()
    h.set({ v: 4 }, 'exposure') // a new drag after pointer-up is a new step
    expect(h.undo()).toEqual({ v: 3 })
    expect(h.undo()).toEqual({ v: 0 })
  })

  test('history is capped at 200 steps', () => {
    const h = new EditHistory({ v: 0 })
    for (let i = 1; i <= 250; i++) h.set({ v: i })
    let n = 0
    while (h.canUndo) {
      h.undo()
      n++
    }
    expect(n).toBe(200)
    expect(h.current).toEqual({ v: 50 })
  })

  test('dirty tracks changes from the saved state', () => {
    const h = new EditHistory({ v: 0 })
    expect(h.dirty).toBe(false)
    h.set({ v: 1 })
    expect(h.dirty).toBe(true)
    h.undo()
    expect(h.dirty).toBe(false)
  })
})
