import { describe, expect, test } from 'vitest'
import { addToAlbum, createAlbum } from '../../src/main/library/albums'
import { addFolder } from '../../src/main/library/folders'
import { mergeUserData } from '../../src/main/library/merge'
import { setFlag, setRating } from '../../src/main/library/media'
import { insert, memDb } from '../helpers/db'

function two() {
  const db = memDb()
  const { folder } = addFolder(db, '/lib')
  const from = insert(db, folder.id, { path: '/lib/IMG_4139.JPG', name: 'IMG_4139.JPG' })
  const to = insert(db, folder.id, { path: '/lib/IMG_E4139.JPG', name: 'IMG_E4139.JPG' })
  return { db, from, to, folderId: folder.id }
}
const getById = (db: ReturnType<typeof two>['db'], id: number) =>
  db.prepare('SELECT rating, flag FROM media WHERE id = ?').get(id) as { rating: number; flag: string }
const albumsOf = (db: ReturnType<typeof two>['db'], id: number) =>
  (db.prepare('SELECT album_id AS a FROM album_items WHERE media_id = ? ORDER BY a').all(id) as { a: number }[]).map((r) => r.a)

describe('mergeUserData', () => {
  test('rating: the higher one wins', () => {
    const { db, from, to } = two()
    setRating(db, [from], 4)
    setRating(db, [to], 2)
    mergeUserData(db, from, to)
    expect(getById(db, to)!.rating).toBe(4)
  })

  test.each([
    ['pick', 'none', 'pick'],
    ['none', 'pick', 'pick'],
    ['pick', 'reject', 'pick'],
    ['reject', 'none', 'none'],
    ['none', 'reject', 'none'],
    ['reject', 'reject', 'reject']
  ] as const)('flag %s + %s → %s', (a, b, want) => {
    const { db, from, to } = two()
    setFlag(db, [from], a)
    setFlag(db, [to], b)
    mergeUserData(db, from, to)
    expect(getById(db, to)!.flag).toBe(want)
  })

  test('albums: union, including albums both are in', () => {
    const { db, from, to } = two()
    const x = createAlbum(db, 'x').id
    const y = createAlbum(db, 'y').id
    addToAlbum(db, x, [from])
    addToAlbum(db, y, [from, to])
    mergeUserData(db, from, to)
    expect(albumsOf(db, to)).toEqual([x, y])
  })

  test('review decision and edits move only when the target has none', () => {
    const { db, from, to } = two()
    db.prepare("INSERT INTO review_decisions (media_id, decision, decided_at) VALUES (?, 'keep', 1)").run(from)
    db.prepare("INSERT INTO edits (media_id, params, version, updated_at) VALUES (?, '{\"a\":1}', 3, 1)").run(from)
    mergeUserData(db, from, to)
    expect(db.prepare('SELECT decision FROM review_decisions WHERE media_id = ?').get(to)).toEqual({ decision: 'keep' })
    expect(db.prepare('SELECT params FROM edits WHERE media_id = ?').get(to)).toEqual({ params: '{"a":1}' })

    const b = two()
    db.close()
    b.db.prepare("INSERT INTO review_decisions (media_id, decision, decided_at) VALUES (?, 'reject', 1)").run(b.from)
    b.db.prepare("INSERT INTO review_decisions (media_id, decision, decided_at) VALUES (?, 'best', 2)").run(b.to)
    b.db.prepare("INSERT INTO edits (media_id, params, version, updated_at) VALUES (?, '{\"a\":1}', 3, 1)").run(b.from)
    b.db.prepare("INSERT INTO edits (media_id, params, version, updated_at) VALUES (?, '{\"b\":2}', 4, 1)").run(b.to)
    mergeUserData(b.db, b.from, b.to)
    expect(b.db.prepare('SELECT decision FROM review_decisions WHERE media_id = ?').get(b.to)).toEqual({ decision: 'best' })
    expect(b.db.prepare('SELECT params FROM edits WHERE media_id = ?').get(b.to)).toEqual({ params: '{"b":2}' })
  })

  test('group constraints move to the target, never pairing it with itself', () => {
    const { db, from, to, folderId } = two()
    const other = insert(db, folderId)
    const pair = (a: number, b: number, k: string) =>
      db.prepare('INSERT INTO group_constraints (media_a, media_b, kind) VALUES (?, ?, ?)').run(Math.min(a, b), Math.max(a, b), k)
    pair(from, other, 'cannot_link')
    pair(from, to, 'must_link')
    mergeUserData(db, from, to)
    db.prepare('DELETE FROM media WHERE id = ?').run(from) // as the scanner does
    expect(db.prepare('SELECT media_a, media_b, kind FROM group_constraints').all()).toEqual([
      { media_a: Math.min(to, other), media_b: Math.max(to, other), kind: 'cannot_link' }
    ])
  })

  test('being taken out of a collection moves too', () => {
    const { db, from, to } = two()
    db.exec("INSERT INTO collections (id, kind, key, name, created_at) VALUES (1, 'topic', 'a', 'A', 0), (2, 'topic', 'b', 'B', 0)")
    db.prepare('INSERT INTO collection_excluded VALUES (1, ?), (2, ?), (2, ?)').run(from, from, to)
    mergeUserData(db, from, to)
    expect(db.prepare('SELECT collection_id AS c FROM collection_excluded WHERE media_id = ? ORDER BY c').all(to)).toEqual([{ c: 1 }, { c: 2 }])
  })

  test('being taken out of a person moves too', () => {
    const { db, from, to } = two()
    db.exec('INSERT INTO people (id, created_at) VALUES (1, 0), (2, 0)')
    db.prepare('INSERT INTO person_excluded VALUES (1, ?, NULL), (2, ?, NULL), (2, ?, NULL)').run(from, from, to)
    mergeUserData(db, from, to)
    expect(db.prepare('SELECT person_id AS p FROM person_excluded WHERE media_id = ? ORDER BY p').all(to)).toEqual([{ p: 1 }, { p: 2 }])
  })
})
