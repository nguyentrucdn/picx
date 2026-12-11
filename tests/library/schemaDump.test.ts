import { readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { expect, test } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { openDb } from '../../src/main/db/db'
import { migrations } from '../../src/main/db/schema'

const FIXTURE = join(__dirname, '../../engine/tests/fixtures/schema.sql')

/** The Python engine's tests build their DB from this dump; keep it identical to the app schema. */
export function dumpSchema(): string {
  const db = openDb(':memory:')
  const rows = db
    .prepare("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid")
    .all() as { sql: string }[]
  const { user_version: v } = db.prepare('PRAGMA user_version').get() as { user_version: number }
  return `${rows.map((r) => r.sql + ';').join('\n')}\nPRAGMA user_version = ${v};\n`
}

test('engine schema fixture matches the app schema (UPDATE_SCHEMA=1 to rewrite)', () => {
  const current = dumpSchema()
  if (process.env.UPDATE_SCHEMA) writeFileSync(FIXTURE, current)
  expect(readFileSync(FIXTURE, 'utf8')).toBe(current)
})

test('schema v3 has the phase 2 tables', () => {
  const sql = dumpSchema()
  for (const t of ['analysis', 'groups', 'group_members', 'review_decisions', 'group_constraints', 'settings']) {
    expect(sql).toContain(`CREATE TABLE ${t} (`)
  }
  expect(sql).toMatch(/PRAGMA user_version = ([3-9]|\d{2,});/)
})

test('companions accept the iPhone original role', () => {
  const db = openDb(':memory:')
  db.exec("INSERT INTO folders (id, path, added_at) VALUES (1, '/a', 0)")
  db.exec(
    "INSERT INTO media (id, folder_id, path, name, kind, size, mtime_ms, content_hash, taken_at, indexed_at) VALUES (1, 1, '/a/IMG_E1.JPG', 'IMG_E1.JPG', 'photo', 1, 0, 'h', 0, 0)"
  )
  db.prepare("INSERT INTO companions (media_id, path, role) VALUES (1, '/a/IMG_1.JPG', 'original')").run()
  expect(db.prepare('SELECT role FROM companions').all()).toEqual([{ role: 'original' }])
})

test('upgrading keeps existing linked files', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'picx-mig-')), 'lib.db')
  const old = new DatabaseSync(file)
  const before = migrations.length - 1
  for (const m of migrations.slice(0, before)) {
    if (typeof m === 'string') old.exec(m)
    else m(old)
  }
  old.exec(`PRAGMA user_version = ${before}`)
  old.exec("INSERT INTO folders (id, path, added_at) VALUES (1, '/a', 0)")
  old.exec(
    "INSERT INTO media (id, folder_id, path, name, kind, size, mtime_ms, content_hash, taken_at, indexed_at) VALUES (1, 1, '/a/x.HEIC', 'x.HEIC', 'photo', 1, 0, 'h', 0, 0)"
  )
  old.exec("INSERT INTO companions (media_id, path, role, size, mtime_ms) VALUES (1, '/a/x.MOV', 'live_video', 5, 7)")
  old.close()
  const db = openDb(file)
  expect(db.prepare('SELECT media_id, path, role, size, mtime_ms FROM companions').all()).toEqual([
    { media_id: 1, path: '/a/x.MOV', role: 'live_video', size: 5, mtime_ms: 7 }
  ])
  db.exec('DELETE FROM media WHERE id = 1')
  expect(db.prepare('SELECT count(*) AS n FROM companions').get()).toEqual({ n: 0 }) // cascade kept
})

test('upgrading a library adds empty collections; their rows go with the photo or the collection', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'picx-mig-')), 'lib.db')
  const old = new DatabaseSync(file)
  for (const m of migrations.slice(0, 6)) {
    if (typeof m === 'string') old.exec(m)
    else m(old)
  }
  old.exec('PRAGMA user_version = 6')
  old.exec("INSERT INTO folders (id, path, added_at) VALUES (1, '/a', 0)")
  old.exec(
    "INSERT INTO media (id, folder_id, path, name, kind, size, mtime_ms, content_hash, taken_at, indexed_at) VALUES (1, 1, '/a/x.jpg', 'x.jpg', 'photo', 1, 0, 'h', 0, 0), (2, 1, '/a/y.jpg', 'y.jpg', 'photo', 1, 0, 'h2', 0, 0)"
  )
  old.close()
  const db = openDb(file)
  const n = (t: string): number => (db.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n
  expect([n('media'), n('collections'), n('collection_items'), n('collection_excluded')]).toEqual([2, 0, 0, 0])
  db.exec("INSERT INTO collections (id, kind, key, name, created_at) VALUES (1, 'topic', 'beach', 'Beach', 0)")
  db.exec('INSERT INTO collection_items (collection_id, media_id, score) VALUES (1, 1, 1), (1, 2, 1)')
  db.exec('INSERT INTO collection_excluded (collection_id, media_id) VALUES (1, 1), (1, 2)')
  db.exec('DELETE FROM media WHERE id = 1')
  expect([n('collection_items'), n('collection_excluded')]).toEqual([1, 1])
  db.exec('DELETE FROM collections WHERE id = 1')
  expect([n('media'), n('collection_items'), n('collection_excluded')]).toEqual([1, 0, 0])
})

test('upgrading a library adds empty People tables; face data goes with the photo', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'picx-mig-')), 'lib.db')
  const old = new DatabaseSync(file)
  for (const m of migrations.slice(0, 7)) {
    if (typeof m === 'string') old.exec(m)
    else m(old)
  }
  old.exec('PRAGMA user_version = 7')
  old.exec("INSERT INTO folders (id, path, added_at) VALUES (1, '/a', 0)")
  old.exec(
    "INSERT INTO media (id, folder_id, path, name, kind, size, mtime_ms, content_hash, taken_at, indexed_at) VALUES (1, 1, '/a/x.jpg', 'x.jpg', 'photo', 1, 0, 'h', 0, 0)"
  )
  old.close()
  const db = openDb(file)
  const tables = ['faces', 'face_scans', 'people', 'person_faces', 'person_excluded']
  const n = (): number[] => tables.map((t) => (db.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n)
  expect(n()).toEqual([0, 0, 0, 0, 0])
  db.exec("INSERT INTO faces (id, media_id, content_hash, x, y, w, h, quality, clear, embedding) VALUES (1, 1, 'h', 0, 0, 1, 1, 1, 1, x'00')")
  db.exec("INSERT INTO face_scans VALUES (1, 'h', 1)")
  db.exec("INSERT INTO people (id, name, created_at) VALUES (1, 'Anna', 0)")
  db.exec('INSERT INTO person_faces VALUES (1, 1)')
  db.exec('INSERT INTO person_excluded VALUES (1, 1, 1)')
  db.exec('DELETE FROM faces WHERE id = 1')
  expect(n()).toEqual([0, 1, 1, 0, 1]) // the exclusion is about the photo: it outlives a re-scan
  db.exec('DELETE FROM media WHERE id = 1')
  expect(n()).toEqual([0, 0, 1, 0, 0])
})
