import { describe, expect, test } from 'vitest'
import { transaction } from '../../src/main/db/db'
import { addToAlbum, createAlbum, removeFromAlbum } from '../../src/main/library/albums'
import { addFolder } from '../../src/main/library/folders'
import { countMedia, setFlag, setRating, setStatus } from '../../src/main/library/media'
import { insert, memDb } from '../helpers/db'

describe('bulk updates beyond the SQLite variable limit', () => {
  test('status, rating, flag and album removal work for 33,000 ids', () => {
    const db = memDb()
    const { folder } = addFolder(db, '/lib')
    const ids = transaction(db, () => Array.from({ length: 33_000 }, (_, i) => insert(db, folder.id, { path: `/lib/x${i}.jpg` })))
    setStatus(db, ids, 'offline')
    expect(countMedia(db, { sort: 'taken_desc' })).toBe(33_000)
    setRating(db, ids, 3)
    setFlag(db, ids, 'pick')
    expect(countMedia(db, { sort: 'taken_desc', minRating: 3, flag: 'pick' })).toBe(33_000)
    const a = createAlbum(db, 'Big')
    addToAlbum(db, a.id, ids)
    removeFromAlbum(db, a.id, ids)
    expect(countMedia(db, { sort: 'taken_desc', albumId: a.id })).toBe(0)
    setStatus(db, ids, 'missing')
    expect(countMedia(db, { sort: 'taken_desc' })).toBe(0)
  }, 60_000)
})
