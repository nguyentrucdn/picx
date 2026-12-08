import { describe, expect, test } from 'vitest'
import { transaction, type Db } from '../../src/main/db/db'
import { addFolder } from '../../src/main/library/folders'
import { countGroups, listGroups, setDecision } from '../../src/main/library/groups'
import { countMedia, listMedia, timeline } from '../../src/main/library/media'
import { memDb } from '../helpers/db'

function bigLibrary(n: number, groupSize: number): Db {
  const db = memDb()
  const { folder } = addFolder(db, '/lib')
  transaction(db, () => {
    const ins = db.prepare(
      `INSERT INTO media (id, folder_id, path, name, kind, size, mtime_ms, content_hash, taken_at, indexed_at, thumb_state)
       VALUES (?, ?, ?, ?, 'photo', 1, 0, ?, ?, 0, 'ready')`
    )
    for (let i = 1; i <= n; i++) ins.run(i, folder.id, `/lib/${i}.jpg`, `${i}.jpg`, `h${i}`, i * 1000)
    const g = db.prepare('INSERT INTO groups (id, created_at) VALUES (?, 0)')
    const m = db.prepare('INSERT INTO group_members (media_id, group_id, rank, best, score) VALUES (?, ?, ?, ?, 0)')
    const b = db.prepare('INSERT INTO group_best (group_id, media_id) VALUES (?, ?)')
    for (let start = 1; start + groupSize - 1 <= n * 0.8; start += groupSize) {
      g.run(start)
      for (let k = 0; k < groupSize; k++) m.run(start + k, start, k + 1, k === 0 ? 1 : 0)
      b.run(start, start)
    }
    // 5% edited
    const e = db.prepare("INSERT INTO edits (media_id, params, version, updated_at) VALUES (?, '{}', ?, 0)")
    for (let i = 1; i <= n; i += 20) e.run(i, i)
  })
  return db
}

/** Median of 3 timed runs after a warm-up (a single run is too sensitive to machine load). */
function time(fn: () => unknown): number {
  fn() // warm up statement caches
  const runs = [0, 1, 2].map(() => {
    const t = performance.now()
    fn()
    return performance.now() - t
  })
  return runs.sort((a, b) => a - b)[1]
}

// Budgets are for a developer laptop; shared CI runners are several times slower (Linux: timeline 272 ms vs 66 ms
// locally), so CI gets 3× the time. Its Intel Macs get no limit: the same query has taken from 312 to 957 ms there.
// Regressions still show up in local runs and on the other runners.
const INTEL_MAC = process.platform === 'darwin' && process.arch === 'x64'
const SLACK = !process.env.CI ? 1 : INTEL_MAC ? Infinity : 3
const BUDGET = Object.fromEntries(
  Object.entries({ page: 100, count: 150, timeline: 200, groups: 100, countGroups: 100 }).map(([k, ms]) => [k, ms * SLACK])
) as Record<'page' | 'count' | 'timeline' | 'groups' | 'countGroups', number>

let shared: Db | null = null
const big = (): Db => (shared ??= bigLibrary(100_000, 4))

describe('group queries at 100k photos', () => {
  test('stacked grid pages, counts, timeline and group lists stay fast', () => {
    const db = bigLibrary(100_000, 4)
    setDecision(db, [8], 'best') // a user pick somewhere
    const q = { sort: 'taken_desc' as const, stacks: true }
    const timings = {
      page: time(() => listMedia(db, q, 50_000, 500)),
      count: time(() => countMedia(db, q)),
      timeline: time(() => timeline(db, q)),
      groups: time(() => listGroups(db, { needsReview: true }, 0, 200)),
      countGroups: time(() => countGroups(db, { needsReview: true }))
    }
    expect(countMedia(db, q)).toBe(100_000 - 20_000 * 3)
    console.log("TIMINGS", JSON.stringify(Object.fromEntries(Object.entries(timings).map(([k, v]) => [k, Math.round(v)]))))
    for (const [k, ms] of Object.entries(timings)) expect(ms, `${k} took ${ms.toFixed(0)} ms`).toBeLessThan(BUDGET[k as keyof typeof BUDGET])
  }, 120_000)

  test.each([
    ['plain', {}],
    ['edited', { edited: true }],
    ['text', { text: '99' }],
    ['stacks + edited + text', { stacks: true, edited: true, text: '9' }],
    ['picks, newest first', { flag: 'pick' as const }]
  ])('filtered grid queries stay fast: %s', (_name, filter) => {
    const db = big()
    const q = { sort: 'taken_desc' as const, ...filter }
    const timings = {
      page: time(() => listMedia(db, q, 0, 500)),
      count: time(() => countMedia(db, q)),
      timeline: time(() => timeline(db, q))
    }
    console.log('TIMINGS', _name, JSON.stringify(Object.fromEntries(Object.entries(timings).map(([k, v]) => [k, Math.round(v)]))))
    for (const [k, ms] of Object.entries(timings)) expect(ms, `${k} took ${ms.toFixed(0)} ms`).toBeLessThan(BUDGET[k as keyof typeof BUDGET])
  }, 120_000)
})
