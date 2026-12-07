import { EventEmitter } from 'events'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, expect, test } from 'vitest'
import { ContentSearch } from '../../src/main/contentSearch'
import { EngineSupervisor } from '../../src/main/engine/supervisor'
import { addFolder } from '../../src/main/library/folders'
import { listMedia } from '../../src/main/library/media'
import { analyzed, insert, memDb } from '../helpers/db'

let sup: EngineSupervisor | undefined
afterEach(async () => {
  await sup?.dispose()
  sup = undefined
})

function make(env: Record<string, string> = {}) {
  const db = memDb()
  const id = insert(db, addFolder(db, '/lib').folder.id)
  analyzed(db, id)
  sup = new EngineSupervisor({
    command: {
      cmd: process.execPath,
      args: [join(__dirname, '../engine/fake-engine.mjs')],
      env: { FAKE_HITS: JSON.stringify([[id, 0.5]]), FAKE_STATE: join(mkdtempSync(join(tmpdir(), 'picx-fe-')), 'n'), ...env }
    },
    dbPath: '/tmp/x.db',
    cacheDir: '/tmp/cache',
    backoffMs: [20, 20, 20]
  })
  const cs = new ContentSearch(db, sup)
  const found = (token: number | null): number[] => listMedia(db, { sort: 'taken_desc', text: 'zzz', search: token ?? -1 }, 0, 9).map((m) => m.id)
  return { cs, id, found, sup }
}

test('asks the engine and keeps the result', async () => {
  const { cs, id, found } = make()
  const r = await cs.search('  beach ')
  expect(r.unanalyzed).toBe(3)
  expect(found(r.token)).toEqual([id])
})

test('an engine that exits as the search arrives is asked once more', async () => {
  const { cs, id, found, sup } = make({ FAKE_SEARCH_EXITS: '1' })
  expect(found((await cs.search('beach')).token)).toEqual([id])
  expect(sup.available).toBe(true)
})

test('searches that keep failing say so, and leave analysis available', async () => {
  const { cs, sup } = make({ FAKE_SEARCH_EXITS: '99' })
  for (let i = 0; i < 4; i++) expect((await cs.search('beach')).token).toBeNull()
  expect(sup.available).toBe(true)
  expect(await sup.call('status')).toMatchObject({ state: 'idle' })
})

test('a missing text model means content search is unavailable', async () => {
  const { cs } = make({ FAKE_NO_TEXT: '1' })
  expect((await cs.search('beach')).token).toBeNull()
  await expect(cs.embed('beach')).rejects.toThrow('TextUnavailable')
})

test('words too short to mean anything never reach the engine', async () => {
  const { cs, sup, found } = make()
  for (const t of ['', '   ', 'ab ', '🎂']) expect(found((await cs.search(t)).token)).toEqual([])
  expect(sup.isRunning).toBe(false)
})

test('embed returns the raw vector', async () => {
  const { cs } = make()
  expect((await cs.embed('beach')).length).toBe(4)
})

test('long text is never cut through the middle of an emoji', async () => {
  const sent: string[] = []
  const spy = Object.assign(new EventEmitter(), {
    available: true,
    call: async (_m: string, p?: Record<string, unknown>) => (sent.push(p!.text as string), { hits: [], unanalyzed: 0, embedding: '' }),
    callIfRunning: async () => null
  })
  const cs = new ContentSearch(memDb(), spy)
  await cs.search('a' + '🎂'.repeat(400))
  await cs.embed('a' + '🎂'.repeat(400))
  expect(sent.length).toBe(2)
  for (const t of sent) expect(t.isWellFormed()).toBe(true)
})
