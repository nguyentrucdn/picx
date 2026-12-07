import { EventEmitter } from 'events'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { AnalysisService } from '../../src/main/analysis'
import { addFolder } from '../../src/main/library/folders'
import { insert, memDb } from '../helpers/db'

class FakeSupervisor extends EventEmitter {
  available = true
  running = false
  calls: [string, Record<string, unknown>][] = []
  async call(method: string, params: Record<string, unknown> = {}) {
    this.calls.push([method, params])
    if (method === 'analyze') this.running = true
    return { queued: 1 }
  }
  async callIfRunning(method: string, params: Record<string, unknown> = {}) {
    if (!this.running) return null
    return this.call(method, params)
  }
  methods() {
    return this.calls.map((c) => c[0])
  }
}

let sup: FakeSupervisor
let svc: AnalysisService
beforeEach(() => {
  vi.useFakeTimers()
  sup = new FakeSupervisor()
})
afterEach(() => {
  svc?.dispose()
  vi.useRealTimers()
})

function setup() {
  const db = memDb()
  const { folder } = addFolder(db, '/lib')
  const ids = [insert(db, folder.id), insert(db, folder.id), insert(db, folder.id, { kind: 'video', path: '/lib/v.mp4' })]
  svc = new AnalysisService(db, sup, { activityQuietMs: 3000, startDelayMs: 10_000, drainDebounceMs: 5000 })
  return { db, folder, ids }
}

describe('AnalysisService', () => {
  test('starts a background library run shortly after launch', async () => {
    setup()
    svc.start()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(sup.calls[0]).toEqual(['analyze', { ids: null, mode: 'auto', foreground: false }])
  })

  test('activity pauses a background run and resumes after 3 s of quiet', async () => {
    setup()
    await svc.analyze({ kind: 'library' }, 'auto', false)
    svc.reportActivity()
    await vi.advanceTimersByTimeAsync(0)
    expect(sup.methods()).toContain('pause')
    svc.reportActivity()
    await vi.advanceTimersByTimeAsync(2000)
    expect(sup.methods()).not.toContain('resume')
    await vi.advanceTimersByTimeAsync(1500)
    expect(sup.methods().filter((m) => m === 'resume')).toHaveLength(1)
  })

  test('foreground runs ignore activity', async () => {
    setup()
    await svc.analyze({ kind: 'library' }, 'auto', true)
    svc.reportActivity()
    await vi.advanceTimersByTimeAsync(5000)
    expect(sup.methods()).toEqual(['analyze'])
  })

  test('a user pause is not undone by the activity timer', async () => {
    setup()
    await svc.analyze({ kind: 'library' }, 'auto', false)
    await svc.pause()
    svc.reportActivity()
    await vi.advanceTimersByTimeAsync(5000)
    expect(sup.methods().filter((m) => m === 'resume')).toHaveLength(0)
    expect(svc.status.state).toBe('paused')
  })

  test('scopes resolve to photo ids', async () => {
    const { folder, ids } = setup()
    await svc.analyze({ kind: 'folder', id: folder.id }, 'full')
    expect(sup.calls.at(-1)).toEqual(['analyze', { ids: [ids[0], ids[1]], mode: 'full', foreground: true }])
    await svc.analyze({ kind: 'ids', ids: [ids[1]] }, 'auto')
    expect(sup.calls.at(-1)![1].ids).toEqual([ids[1]])
  })

  test('thumbnail drains trigger one debounced background run', async () => {
    setup()
    svc.onThumbsDrained()
    svc.onThumbsDrained()
    await vi.advanceTimersByTimeAsync(5000)
    expect(sup.calls).toEqual([['analyze', { ids: null, mode: 'auto', foreground: false }]])
  })

  test('engine events update status and announce group changes', async () => {
    setup()
    const changed = vi.fn()
    svc.on('groupsChanged', changed)
    await svc.analyze({ kind: 'library' }, 'auto')
    sup.emit('event', { event: 'progress', phase: 'analyzing', done: 3, total: 10, current: 4 })
    expect(svc.status).toMatchObject({ state: 'running', phase: 'analyzing', done: 3, total: 10, foreground: true })
    sup.emit('event', { event: 'groups', count: 2 })
    expect(changed).toHaveBeenCalledOnce()
    expect(svc.status.state).toBe('idle')
  })

  test('an unavailable engine is reported and calls are skipped', async () => {
    setup()
    sup.available = false
    expect(svc.status.available).toBe(false)
    await svc.analyze({ kind: 'library' }, 'auto')
    expect(sup.calls).toEqual([])
  })
})

describe('automatic analysis switch', () => {
  test('when automatic analysis is off, launch and thumbnail drains start nothing', async () => {
    const db = memDb()
    svc = new AnalysisService(db, sup, { startDelayMs: 10, drainDebounceMs: 10, autoEnabled: () => false })
    svc.start()
    svc.onThumbsDrained()
    await vi.advanceTimersByTimeAsync(100)
    expect(sup.calls).toEqual([])
    await svc.analyze({ kind: 'library' }, 'auto')
    expect(sup.methods()).toEqual(['analyze'])
  })
})

describe('regroup requests during background work', () => {
  test('a regroup does not switch off activity pausing for the running background job', async () => {
    const db = memDb()
    svc = new AnalysisService(db, sup, { activityQuietMs: 3000 })
    await svc.analyze({ kind: 'library' }, 'auto', false)
    await svc.analyze({ kind: 'library' }, 'regroup', true)
    svc.reportActivity()
    await vi.advanceTimersByTimeAsync(0)
    expect(sup.methods()).toContain('pause')
  })
})

describe('pause carries over to a new engine', () => {
  test('after a user pause, a newly started run is paused before it begins', async () => {
    const db = memDb()
    svc = new AnalysisService(db, sup)
    await svc.pause() // no engine running yet: nothing to tell
    await svc.analyze({ kind: 'library' }, 'auto', false)
    expect(sup.methods()).toEqual(['pause', 'analyze'])
    expect(svc.status.state).toBe('paused')
  })
})
