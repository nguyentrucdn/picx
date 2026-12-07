import { describe, expect, test } from 'vitest'
import {
  addSavedSearch, CollectionExistsError, deleteCollection, excludeFromCollection, listCollections, putBackInCollection, renameCollection, setCollectionHidden
} from '../../src/main/library/collections'
import { addFolder } from '../../src/main/library/folders'
import { setStatus } from '../../src/main/library/media'
import { analyzed, insert, memDb } from '../helpers/db'

const VEC = Buffer.from([1, 2, 3, 4])

function setup() {
  const db = memDb()
  const { folder } = addFolder(db, '/lib')
  const p = Array.from({ length: 7 }, () => insert(db, folder.id))
  analyzed(db, ...p)
  const topic = (id: number, name: string, n: number): void => {
    db.prepare("INSERT INTO collections (id, kind, key, name, created_at) VALUES (?, 'topic', ?, ?, 0)").run(id, name, name)
    p.slice(0, n).forEach((m, i) => db.prepare('INSERT INTO collection_items VALUES (?, ?, ?)').run(id, m, i / 10))
  }
  topic(1, 'Beach', 5)
  topic(2, 'Dogs', 6)
  topic(3, 'Cars', 4)
  const list = () => listCollections(db).map((c) => [c.name, c.count])
  const get = (id: number) => listCollections(db).find((c) => c.id === id)
  return { db, p, list, get }
}

describe('collections', () => {
  test('biggest first; a topic shows at 5 photos; the cover is the best match', () => {
    const { list, get, p } = setup()
    expect(list()).toEqual([['Dogs', 6], ['Beach', 5]])
    expect(get(1)).toEqual({ id: 1, kind: 'topic', name: 'Beach', count: 5, removed: 0, coverId: p[4], hidden: false })
  })

  test('missing photos and photos taken out do not count; putting back restores', () => {
    const { db, p, get } = setup()
    setStatus(db, [p[5]], 'missing')
    expect(get(2)).toMatchObject({ count: 5, coverId: p[4] })
    excludeFromCollection(db, 2, [p[4]], false)
    expect(get(2)).toMatchObject({ count: 4, removed: 1, coverId: p[3] }) // still listed: it has removed photos to put back
    excludeFromCollection(db, 2, [p[4]], false)
    putBackInCollection(db, 2, [p[4]])
    expect(get(2)).toMatchObject({ count: 5, removed: 0 })
    excludeFromCollection(db, 999, [p[0]], false) // a collection deleted meanwhile
  })

  test('a photo replaced on disk does not count until it is analyzed again', () => {
    const { db, p, get } = setup()
    db.prepare("UPDATE media SET content_hash = 'new' WHERE id = ?").run(p[5])
    expect(get(2)).toMatchObject({ count: 5, coverId: p[4] })
  })

  test('taking out a stack takes out the whole group', () => {
    const { db, p, get } = setup()
    db.prepare('INSERT INTO groups (id, created_at) VALUES (1, 0)').run()
    for (const m of [p[0], p[1], p[6]]) db.prepare('INSERT INTO group_members (media_id, group_id, rank, best, score) VALUES (?, 1, 1, 0, 1)').run(m)
    excludeFromCollection(db, 2, [p[0], p[5]], true)
    expect(get(2)).toMatchObject({ count: 3 })
    expect(db.prepare('SELECT count(*) AS n FROM collection_excluded').get()).toEqual({ n: 4 })
  })

  test('hiding keeps it in the list, marked; a hidden topic is listed at any size', () => {
    const { db, get } = setup()
    setCollectionHidden(db, 1, true)
    setCollectionHidden(db, 3, true)
    expect(get(1)!.hidden).toBe(true)
    expect(get(3)!.hidden).toBe(true)
    setCollectionHidden(db, 1, false)
    expect(get(1)!.hidden).toBe(false)
  })

  test('a saved search always shows; its words are unique, ignoring case and spaces', () => {
    const { db, get } = setup()
    const id = addSavedSearch(db, ' Cake ', '', VEC)
    expect(get(id)).toMatchObject({ kind: 'search', name: 'Cake', count: 0, coverId: null })
    expect(() => addSavedSearch(db, 'cake', 'Other', VEC)).toThrow(CollectionExistsError)
    expect(() => addSavedSearch(db, '  CAKE', 'x', VEC)).toThrow(CollectionExistsError)
    addSavedSearch(db, 'Bãi', 'x', VEC)
    expect(() => addSavedSearch(db, 'BÃI'.normalize('NFD'), 'x', VEC)).toThrow(CollectionExistsError)
    expect(() => addSavedSearch(db, '  ', 'x', VEC)).toThrow()
  })

  test('renaming changes only the name', () => {
    const { db, get } = setup()
    const id = addSavedSearch(db, 'cake', 'Cakes', VEC)
    renameCollection(db, id, '  Sweets ')
    renameCollection(db, 1, 'Seaside')
    expect([get(id)!.name, get(1)!.name]).toEqual(['Sweets', 'Seaside'])
    const row = db.prepare('SELECT query, embedding FROM collections WHERE id = ?').get(id) as { query: string; embedding: Uint8Array }
    expect([row.query, [...row.embedding]]).toEqual(['cake', [1, 2, 3, 4]])
    expect(() => renameCollection(db, 1, '  ')).toThrow()
  })

  test('only a saved search can be deleted, and no photo goes with it', () => {
    const { db, p, get } = setup()
    const id = addSavedSearch(db, 'cake', 'Cakes', VEC)
    db.prepare('INSERT INTO collection_items VALUES (?, ?, 1)').run(id, p[0])
    deleteCollection(db, id)
    expect(get(id)).toBeUndefined()
    expect(() => deleteCollection(db, 1)).toThrow()
    expect(get(1)).toBeDefined()
    expect(db.prepare('SELECT count(*) AS n FROM media').get()).toEqual({ n: 7 })
  })
})
