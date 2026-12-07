import { describe, expect, test } from 'vitest'
import { addToAlbum, createAlbum } from '../../src/main/library/albums'
import { addFolder } from '../../src/main/library/folders'
import { countMedia, listMedia, mediaPosition, setStatus, timeline } from '../../src/main/library/media'
import { saveHits } from '../../src/main/library/search'
import type { MediaQuery } from '@shared/types'
import { analyzed, insert, memDb } from '../helpers/db'

function setup() {
  const db = memDb()
  const { folder } = addFolder(db, '/lib')
  const at = (d: number): number => new Date(2026, 5, d).getTime()
  const add = (name: string, day: number, over = {}): number => insert(db, folder.id, { name, path: `/lib/${name}`, takenAt: at(day), ...over })
  const named1 = add('beach1.jpg', 1)
  const named2 = add('beach2.jpg', 2)
  const weak = add('a.jpg', 3)
  const strong = add('b.jpg', 4)
  const none = add('c.jpg', 5)
  analyzed(db, named1, named2, weak, strong, none)
  const token = saveHits(db, [[strong, 0.09], [named1, 0.08], [weak, 0.03]])
  const q: MediaQuery = { sort: 'taken_desc', text: 'beach', search: token }
  const ids = (over: Partial<MediaQuery> = {}): number[] => listMedia(db, { ...q, ...over }, 0, 50).map((m) => m.id)
  const group = (best: number, ...members: number[]): void => {
    db.prepare('INSERT INTO groups (id, created_at) VALUES (?, 0)').run(best)
    for (const m of [best, ...members]) db.prepare('INSERT INTO group_members (media_id, group_id, rank, best, score) VALUES (?, ?, 1, ?, 1)').run(m, best, m === best ? 1 : 0)
    db.prepare('INSERT INTO group_best (group_id, media_id) VALUES (?, ?)').run(best, best)
  }
  return { db, folder, add, named1, named2, weak, strong, none, q, ids, group, token }
}

describe('content search results', () => {
  test('name matches by date, then content matches best first; every view of the list agrees', () => {
    const { db, named1, named2, weak, strong, none, q, ids } = setup()
    expect(ids()).toEqual([named2, named1, strong, weak]) // named1 is in both: once, under names
    expect(ids({ sort: 'taken_asc' })).toEqual([named1, named2, strong, weak])
    expect(countMedia(db, q)).toBe(4)
    expect(timeline(db, q)).toEqual([
      { key: 'name', label: 'Name matches (2)', count: 2 },
      { key: 'content', label: 'Looks like “beach” (2)', count: 2 }
    ])
    expect([named2, named1, strong, weak, none].map((i) => mediaPosition(db, q, i))).toEqual([0, 1, 2, 3, -1])
    expect(listMedia(db, q, 1, 2).map((m) => m.id)).toEqual([named1, strong])
  })

  test('an empty section is left out', () => {
    const { db, q } = setup()
    expect(timeline(db, { ...q, text: 'zzz' }).map((b) => b.key)).toEqual(['content'])
    expect(timeline(db, { ...q, search: saveHits(db, []) }).map((b) => b.key)).toEqual(['name'])
  })

  test('filters, folders and albums narrow both; in an album the sections replace its order', () => {
    const { db, named1, strong, weak, ids } = setup()
    expect(ids({ kind: 'video' })).toEqual([])
    db.prepare('UPDATE media SET rating = 4 WHERE id IN (?, ?)').run(named1, weak)
    expect(ids({ minRating: 4 })).toEqual([named1, weak])
    const al = createAlbum(db, 'x').id
    addToAlbum(db, al, [weak, strong, named1])
    expect(ids({ albumId: al })).toEqual([named1, strong, weak])
    expect(timeline(db, { sort: 'taken_desc', text: 'beach', search: 1, albumId: al }).map((b) => b.count)).toEqual([1, 2])
    const other = addFolder(db, '/other').folder.id
    expect(ids({ folderId: other })).toEqual([])
  })

  test('missing photos never appear', () => {
    const { db, named2, named1, weak, strong, ids } = setup()
    setStatus(db, [strong], 'missing')
    expect(ids()).toEqual([named2, named1, weak])
  })

  test('a photo replaced since the search is not a match, nor is a new photo that got a trashed one’s id', () => {
    const { db, named2, named1, strong, weak, none, ids, group } = setup()
    db.prepare("UPDATE media SET content_hash = 'new' WHERE id = ?").run(strong)
    expect(ids()).toEqual([named2, named1, weak])
    group(none, weak)
    db.prepare("UPDATE media SET content_hash = 'new2' WHERE id = ?").run(weak)
    expect(ids({ stacks: true })).toEqual([named2, named1])
  })

  test('grouped: the best pick stands for a member that matches, by content or by name', () => {
    const { db, add, named1, named2, strong, weak, none, ids, group } = setup()
    group(none, weak) // `weak` matches, its best pick `none` does not
    const plain = add('plain.jpg', 6)
    group(plain, named1)
    expect(ids({ stacks: true })).toEqual([plain, named2, strong, none])
    setStatus(db, [weak], 'missing')
    expect(ids({ stacks: true })).toEqual([plain, named2, strong])
  })

  test('odd words are taken literally', () => {
    const { add, ids } = setup()
    const odd = add('50%_off.jpg', 9)
    expect(ids({ text: '50%_' })[0]).toBe(odd)
    expect(ids({ text: "it's “ok” 🎂" })).toHaveLength(3) // only the content matches
  })

  test('an unknown result set is simply no content matches, and only the newest 20 are kept', () => {
    const { db, named1, named2, ids, token } = setup()
    expect(ids({ search: 999 })).toEqual([named2, named1])
    for (let i = 0; i < 20; i++) saveHits(db, [])
    expect(ids({ search: token })).toEqual([named2, named1])
    const fresh = memDb()
    expect(listMedia(fresh, { sort: 'taken_desc', text: 'x', search: 1 }, 0, 5)).toEqual([])
  })
})

describe('collections as queries', () => {
  test('a collection shows its photos except those taken out, which have their own list', () => {
    const { db, weak, strong, none, group } = setup()
    db.exec("INSERT INTO collections (id, kind, key, name, created_at) VALUES (7, 'topic', 'k', 'K', 0)")
    for (const m of [weak, strong]) db.prepare('INSERT INTO collection_items VALUES (7, ?, 1)').run(m)
    const c = (over: Partial<MediaQuery> = {}): number[] => listMedia(db, { sort: 'taken_desc', collectionId: 7, ...over }, 0, 9).map((m) => m.id)
    expect(c()).toEqual([strong, weak])
    db.prepare("UPDATE media SET content_hash = 'h-new' WHERE id = ?").run(strong) // replaced on disk, not analyzed yet
    expect(c()).toEqual([weak])
    analyzed(db, strong)
    group(none, weak)
    expect(c({ stacks: true })).toEqual([none, strong])
    db.prepare('INSERT INTO collection_excluded VALUES (7, ?)').run(weak)
    expect(c()).toEqual([strong])
    expect(c({ stacks: true })).toEqual([strong])
    expect(listMedia(db, { sort: 'taken_desc', removedFrom: 7 }, 0, 9).map((m) => m.id)).toEqual([weak])
    expect(timeline(db, { sort: 'taken_desc', collectionId: 7 })).toEqual([{ key: '2026-06', count: 1 }])
  })

  test('a search inside a collection narrows it', () => {
    const { db, strong, none, q } = setup()
    db.exec("INSERT INTO collections (id, kind, key, name, created_at) VALUES (7, 'topic', 'k', 'K', 0)")
    for (const m of [none, strong]) db.prepare('INSERT INTO collection_items VALUES (7, ?, 1)').run(m)
    expect(listMedia(db, { ...q, collectionId: 7 }, 0, 9).map((m) => m.id)).toEqual([strong])
  })
})
