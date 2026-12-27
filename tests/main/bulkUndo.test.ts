import { expect, test } from 'vitest'
import { clearBulkRun, getBulkRun, recordBulkRun } from '../../src/main/library/bulkUndo'
import { addFolder } from '../../src/main/library/folders'
import { DEFAULT_EDITS } from '../../src/shared/edits'
import { insert, memDb } from '../helpers/db'

const setup = () => {
  const db = memDb()
  const { folder } = addFolder(db, '/lib')
  return { db, a: insert(db, folder.id, { path: '/lib/a.jpg' }), b: insert(db, folder.id, { path: '/lib/b.jpg' }) }
}

test('a run is recorded and read back', () => {
  const { db, a, b } = setup()
  expect(getBulkRun(db)).toBeNull()
  recordBulkRun(db, 'Paste edits', [
    { mediaId: a, params: { ...DEFAULT_EDITS, exposure: 1 }, versionAfter: 7 },
    { mediaId: b, params: null, versionAfter: 8 }
  ])
  const r = getBulkRun(db)!
  expect(r.label).toBe('Paste edits')
  expect(typeof r.madeAt).toBe('number')
  expect(r.entries).toEqual([
    { mediaId: a, params: { ...DEFAULT_EDITS, exposure: 1 }, versionAfter: 7 },
    { mediaId: b, params: null, versionAfter: 8 }
  ])
})

test('a new run replaces the old one', () => {
  const { db, a, b } = setup()
  recordBulkRun(db, 'A', [{ mediaId: a, params: null, versionAfter: 1 }])
  recordBulkRun(db, 'B', [{ mediaId: b, params: null, versionAfter: 2 }])
  expect(getBulkRun(db)).toMatchObject({ label: 'B', entries: [{ mediaId: b, params: null, versionAfter: 2 }] })
})

test('an empty run changes nothing', () => {
  const { db, a } = setup()
  recordBulkRun(db, 'A', [{ mediaId: a, params: null, versionAfter: 1 }])
  recordBulkRun(db, 'X', [])
  expect(getBulkRun(db)?.label).toBe('A')
})

test('removed photos leave the run', () => {
  const { db, a, b } = setup()
  recordBulkRun(db, 'A', [
    { mediaId: a, params: null, versionAfter: 1 },
    { mediaId: b, params: null, versionAfter: 2 }
  ])
  db.prepare('DELETE FROM media WHERE id = ?').run(a)
  expect(getBulkRun(db)?.entries.map((e) => e.mediaId)).toEqual([b])
  db.prepare('DELETE FROM media WHERE id = ?').run(b)
  expect(getBulkRun(db)).toBeNull()
})

test('clear', () => {
  const { db, a } = setup()
  recordBulkRun(db, 'A', [{ mediaId: a, params: null, versionAfter: 1 }])
  clearBulkRun(db)
  expect(getBulkRun(db)).toBeNull()
})
