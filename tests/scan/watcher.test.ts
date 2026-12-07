import { join } from 'path'
import { afterEach, describe, expect, test } from 'vitest'
import { LibraryWatcher } from '../../src/main/scan/watcher'
import { makeFile, tmpDir } from '../fixtures/make'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
let watcher: LibraryWatcher | undefined

afterEach(async () => {
  await watcher?.close()
  watcher = undefined
})

async function waitFor(cond: () => boolean, ms = 8000): Promise<void> {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout')
    await sleep(50)
  }
}

describe('LibraryWatcher', () => {
  test('a burst of new files triggers exactly one rescan', async () => {
    const root = await tmpDir()
    const calls: number[] = []
    watcher = new LibraryWatcher({ debounceMs: 200, stabilityMs: 100, rescan: async (id) => void calls.push(id) })
    await watcher.watch({ id: 7, path: root, online: true })
    await sleep(300) // macOS FSEvents can drop events in a just-created dir
    for (let i = 0; i < 5; i++) await makeFile(join(root, `a${i}.jpg`), 'x')
    await waitFor(() => calls.length > 0)
    await sleep(800)
    expect(calls).toEqual([7])
  })

  test('changes during a slow rescan cause exactly one follow-up, never overlapping', async () => {
    const root = await tmpDir()
    let running = 0
    let maxRunning = 0
    let calls = 0
    watcher = new LibraryWatcher({
      debounceMs: 100,
      stabilityMs: 100,
      rescan: async () => {
        calls++
        running++
        maxRunning = Math.max(maxRunning, running)
        await sleep(800)
        running--
      }
    })
    await watcher.watch({ id: 1, path: root, online: true })
    await sleep(300) // macOS FSEvents can drop events in a just-created dir
    await makeFile(join(root, 'a.jpg'), 'x')
    await waitFor(() => calls === 1)
    await makeFile(join(root, 'b.jpg'), 'x')
    await sleep(100)
    await makeFile(join(root, 'c.jpg'), 'x')
    await waitFor(() => calls === 2)
    await sleep(1500)
    expect(calls).toBe(2)
    expect(maxRunning).toBe(1)
  })

  test('unwatched folders no longer trigger rescans', async () => {
    const root = await tmpDir()
    let calls = 0
    watcher = new LibraryWatcher({ debounceMs: 100, stabilityMs: 100, rescan: async () => void calls++ })
    await watcher.watch({ id: 1, path: root, online: true })
    await sleep(300) // macOS FSEvents can drop events in a just-created dir
    await watcher.unwatch(1)
    await makeFile(join(root, 'a.jpg'), 'x')
    await sleep(800)
    expect(calls).toBe(0)
  })
})
