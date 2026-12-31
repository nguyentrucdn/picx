import { describe, expect, test } from 'vitest'
import {
  addToAlbum, AlbumExistsError, createAlbum, deleteAlbum, listAlbums, removeFromAlbum, renameAlbum
} from '../../src/main/library/albums'
import { addFolder } from '../../src/main/library/folders'
import { countMedia, listMedia } from '../../src/main/library/media'
import { insert, memDb } from '../helpers/db'

function setup() {
  const db = memDb()
  const { folder } = addFolder(db, '/lib')
  const ids = [insert(db, folder.id, { takenAt: 3 }), insert(db, folder.id, { takenAt: 2 }), insert(db, folder.id, { takenAt: 1 })]
  return { db, ids }
}

describe('albums', () => {
  test('create, rename and list with counts and cover', () => {
    const { db, ids } = setup()
    const a = createAlbum(db, '  Trip  ')
    expect(a).toMatchObject({ name: 'Trip', count: 0, coverId: null })
    renameAlbum(db, a.id, 'Trip 2026')
    addToAlbum(db, a.id, [ids[2], ids[0]])
    expect(listAlbums(db)).toEqual([{ id: a.id, name: 'Trip 2026', count: 2, coverId: ids[2] }])
  })

  test('empty or duplicate names are rejected (case-insensitive)', () => {
    const { db } = setup()
    createAlbum(db, 'Trip')
    expect(() => createAlbum(db, 'trip')).toThrow(AlbumExistsError)
    expect(() => createAlbum(db, '   ')).toThrow()
    const b = createAlbum(db, 'Other')
    expect(() => renameAlbum(db, b.id, 'TRIP')).toThrow(AlbumExistsError)
  })

  test('adding twice is idempotent and album queries keep insertion order', () => {
    const { db, ids } = setup()
    const a = createAlbum(db, 'A')
    addToAlbum(db, a.id, [ids[2], ids[0]])
    addToAlbum(db, a.id, [ids[0], ids[1]])
    expect(countMedia(db, { sort: 'taken_desc', albumId: a.id })).toBe(3)
    expect(listMedia(db, { sort: 'album', albumId: a.id }, 0, 10).map((m) => m.id)).toEqual([ids[2], ids[0], ids[1]])
    expect(listMedia(db, { sort: 'added_asc', albumId: a.id }, 0, 10).map((m) => m.id)).toEqual(ids)
  })

  test('removing from an album and deleting an album keep the media', () => {
    const { db, ids } = setup()
    const a = createAlbum(db, 'A')
    addToAlbum(db, a.id, ids)
    removeFromAlbum(db, a.id, [ids[1]])
    expect(listMedia(db, { sort: 'album', albumId: a.id }, 0, 10).map((m) => m.id)).toEqual([ids[0], ids[2]])
    deleteAlbum(db, a.id)
    expect(listAlbums(db)).toEqual([])
    expect(countMedia(db, { sort: 'taken_desc' })).toBe(3)
  })
})
