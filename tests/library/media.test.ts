import { describe, expect, test } from 'vitest'
import { addFolder } from '../../src/main/library/folders'
import {
  countMedia, findRelinkCandidate, getDetail, listDirs, listMedia, locateMedia, mediaPosition, setFlag, setRating, setStatus, timeline
} from '../../src/main/library/media'
import type { SortOrder } from '../../src/shared/types'
import { insert, memDb } from '../helpers/db'

const q = { sort: 'taken_desc' as const }

function setup() {
  const db = memDb()
  const { folder } = addFolder(db, '/lib')
  return { db, fid: folder.id }
}

describe('media queries', () => {
  test('sorted by taken date, newest first, and ascending on request', () => {
    const { db, fid } = setup()
    const a = insert(db, fid, { takenAt: 1000 })
    const b = insert(db, fid, { takenAt: 3000 })
    const c = insert(db, fid, { takenAt: 2000 })
    expect(listMedia(db, q, 0, 10).map((m) => m.id)).toEqual([b, c, a])
    expect(listMedia(db, { sort: 'taken_asc' }, 0, 10).map((m) => m.id)).toEqual([a, c, b])
    expect(listMedia(db, q, 1, 1).map((m) => m.id)).toEqual([c])
  })

  test('sorted by name, size, rating and when added', () => {
    const { db, fid } = setup()
    const a = insert(db, fid, { name: 'b.jpg', size: 30, takenAt: 3 })
    const b = insert(db, fid, { name: 'A.jpg', size: 10, takenAt: 2 })
    const c = insert(db, fid, { name: 'c.jpg', size: 20, takenAt: 1 })
    setRating(db, [c], 5)
    const ids = (sort: SortOrder): number[] => listMedia(db, { sort }, 0, 10).map((m) => m.id)
    expect(ids('name_asc')).toEqual([b, a, c])
    expect(ids('name_desc')).toEqual([c, a, b])
    expect(ids('size_desc')).toEqual([a, c, b])
    expect(ids('size_asc')).toEqual([b, c, a])
    expect(ids('rating_desc')).toEqual([c, a, b])
    expect(ids('rating_asc')).toEqual([a, b, c])
    expect(ids('added_desc')).toEqual([c, b, a])
    expect(ids('added_asc')).toEqual([a, b, c])
    expect(ids('album')).toEqual([a, b, c]) // not in an album: newest first
    expect(mediaPosition(db, { sort: 'name_asc' }, c)).toBe(2)
  })

  test('only a list by date is split into months', () => {
    const { db, fid } = setup()
    expect(timeline(db, { sort: 'name_asc' })).toEqual([])
    insert(db, fid, { takenAt: new Date(2026, 10, 3).getTime() })
    insert(db, fid, { takenAt: new Date(2026, 11, 3).getTime() })
    expect(timeline(db, { sort: 'name_asc' })).toEqual([{ key: '', count: 2 }])
  })

  test('filters by kind, rating, flag and text', () => {
    const { db, fid } = setup()
    const v = insert(db, fid, { kind: 'video', name: 'clip.mp4', path: '/lib/clip.mp4' })
    const r = insert(db, fid, { cameraModel: 'Canon EOS R6' })
    insert(db, fid)
    setRating(db, [r], 4)
    setFlag(db, [v], 'pick')
    expect(listMedia(db, { ...q, kind: 'video' }, 0, 10).map((m) => m.id)).toEqual([v])
    expect(listMedia(db, { ...q, minRating: 3 }, 0, 10).map((m) => m.id)).toEqual([r])
    expect(listMedia(db, { ...q, flag: 'pick' }, 0, 10).map((m) => m.id)).toEqual([v])
    expect(listMedia(db, { ...q, text: 'canon' }, 0, 10).map((m) => m.id)).toEqual([r])
    expect(listMedia(db, { ...q, text: 'CLIP' }, 0, 10).map((m) => m.id)).toEqual([v])
    expect(countMedia(db, { ...q, minRating: 3 })).toBe(1)
  })

  test('filters by date range', () => {
    const { db, fid } = setup()
    insert(db, fid, { takenAt: 100 })
    const mid = insert(db, fid, { takenAt: 200 })
    insert(db, fid, { takenAt: 300 })
    expect(listMedia(db, { ...q, dateFrom: 150, dateTo: 250 }, 0, 10).map((m) => m.id)).toEqual([mid])
  })

  test('missing media are hidden; offline media stay visible', () => {
    const { db, fid } = setup()
    const gone = insert(db, fid)
    const off = insert(db, fid)
    setStatus(db, [gone], 'missing')
    setStatus(db, [off], 'offline')
    const items = listMedia(db, q, 0, 10)
    expect(items.map((m) => m.id)).toEqual([off])
    expect(items[0].status).toBe('offline')
    expect(countMedia(db, q)).toBe(1)
  })

  test('timeline buckets by local month, newest first', () => {
    const { db, fid } = setup()
    insert(db, fid, { takenAt: new Date(2026, 11, 3).getTime() })
    insert(db, fid, { takenAt: new Date(2026, 11, 28, 23, 30).getTime() })
    insert(db, fid, { takenAt: new Date(2026, 10, 1, 0, 10).getTime() })
    expect(timeline(db, q)).toEqual([
      { key: '2026-12', count: 2 },
      { key: '2026-11', count: 1 }
    ])
    expect(timeline(db, { sort: 'taken_asc' })[0].key).toBe('2026-11')
  })

  test('rating outside 0-5 is rejected; flag round-trips', () => {
    const { db, fid } = setup()
    const id = insert(db, fid)
    expect(() => setRating(db, [id], 6)).toThrow()
    setFlag(db, [id], 'reject')
    expect(getDetail(db, id)!.flag).toBe('reject')
  })

  test('relink candidate matches hash+size only for missing or offline rows', () => {
    const { db, fid } = setup()
    const id = insert(db, fid, { contentHash: 'abc', size: 42 })
    expect(findRelinkCandidate(db, 'abc', 42)).toBeNull()
    setStatus(db, [id], 'missing')
    expect(findRelinkCandidate(db, 'abc', 42)?.id).toBe(id)
    expect(findRelinkCandidate(db, 'abc', 43)).toBeNull()
  })

  test('detail includes path and companions', () => {
    const { db, fid } = setup()
    const id = insert(db, fid, { path: '/lib/x.heic', name: 'x.heic' })
    db.prepare("INSERT INTO companions (media_id, path, role) VALUES (?, '/lib/x.mov', 'live_video')").run(id)
    const d = getDetail(db, id)!
    expect(d.path).toBe('/lib/x.heic')
    expect(d.companions).toEqual([{ path: '/lib/x.mov', role: 'live_video' }])
    expect(listMedia(db, q, 0, 1)[0].companionRoles).toEqual(['live_video'])
  })
})

describe('same-folder query (dirOf) and mediaPosition', () => {
  test('lists only the siblings in the same directory, oldest first', () => {
    const { db, fid } = setup()
    const a = insert(db, fid, { path: '/lib/b/x2.jpg', takenAt: 2000 })
    const b = insert(db, fid, { path: '/lib/b/x1.jpg', takenAt: 1000 })
    insert(db, fid, { path: '/lib/bc/y.jpg', takenAt: 1500 }) // similarly named folder
    insert(db, fid, { path: '/lib/b/sub/z.jpg', takenAt: 1200 }) // subfolder
    insert(db, fid, { path: '/lib/top.jpg', takenAt: 1300 })
    const gone = insert(db, fid, { path: '/lib/b/gone.jpg', takenAt: 1100 })
    setStatus(db, [gone], 'missing')
    const fq = { sort: 'taken_asc' as const, dirOf: a }
    expect(listMedia(db, fq, 0, 100).map((m) => m.id)).toEqual([b, a])
    expect(countMedia(db, fq)).toBe(2)
  })

  test('Windows paths', () => {
    const db = memDb()
    const { folder } = addFolder(db, 'C:\\Photos')
    const a = insert(db, folder.id, { path: 'C:\\Photos\\Trip\\a.jpg', takenAt: 1 })
    const b = insert(db, folder.id, { path: 'C:\\Photos\\Trip\\b.jpg', takenAt: 2 })
    insert(db, folder.id, { path: 'C:\\Photos\\Trip\\Day2\\c.jpg', takenAt: 3 })
    insert(db, folder.id, { path: 'C:\\Photos\\Trip2\\d.jpg', takenAt: 4 })
    expect(listMedia(db, { sort: 'taken_asc', dirOf: b }, 0, 100).map((m) => m.id)).toEqual([a, b])
  })

  test('folder names with emoji (characters outside the BMP)', () => {
    const { db, fid } = setup()
    const a = insert(db, fid, { path: '/lib/📷 Trip/a.jpg', takenAt: 1 })
    const b = insert(db, fid, { path: '/lib/📷 Trip/b.jpg', takenAt: 2 })
    insert(db, fid, { path: '/lib/📷 Trip/sub/c.jpg', takenAt: 3 })
    expect(listMedia(db, { sort: 'taken_asc', dirOf: a }, 0, 10).map((m) => m.id)).toEqual([a, b])
  })

  test('an unknown id matches nothing', () => {
    const { db, fid } = setup()
    insert(db, fid, { path: '/lib/a.jpg' })
    expect(countMedia(db, { sort: 'taken_asc', dirOf: 9999 })).toBe(0)
  })

  test('mediaPosition is the index in the query order, or -1', () => {
    const { db, fid } = setup()
    const ids = [3000, 1000, 2000].map((t) => insert(db, fid, { path: `/lib/p${t}.jpg`, takenAt: t }))
    const asc = { sort: 'taken_asc' as const, dirOf: ids[0] }
    expect(ids.map((id) => mediaPosition(db, asc, id))).toEqual([2, 0, 1])
    expect(mediaPosition(db, q, ids[0])).toBe(0)
    expect(mediaPosition(db, asc, 12345)).toBe(-1)
  })
})

describe('browsing by directory', () => {
  function tree() {
    const { db, fid } = setup()
    const a = insert(db, fid, { path: '/lib/a.jpg', name: 'a.jpg', takenAt: 1 })
    const b = insert(db, fid, { path: '/lib/trip/b.jpg', name: 'b.jpg', takenAt: 2 })
    const c = insert(db, fid, { path: '/lib/trip/day2/c.jpg', name: 'c.jpg', takenAt: 3 })
    const c2 = insert(db, fid, { path: '/lib/trip/day2/c2.jpg', name: 'c2.jpg', takenAt: 4 })
    const d = insert(db, fid, { path: '/lib/tripx/d.jpg', name: 'd.jpg', takenAt: 5 })
    const gone = insert(db, fid, { path: '/lib/old/e.jpg', name: 'e.jpg', takenAt: 6 })
    setStatus(db, [gone], 'missing')
    return { db, fid, a, b, c, c2, d }
  }

  test('listDirs: each directory that holds items, with its direct count (missing items skipped)', () => {
    const { db, fid } = tree()
    expect(listDirs(db, fid)).toEqual([
      { path: '/lib/', count: 1 },
      { path: '/lib/trip/', count: 1 },
      { path: '/lib/trip/day2/', count: 2 },
      { path: '/lib/tripx/', count: 1 }
    ])
  })

  test('dirPath shows one directory; recursive adds everything below it (not look-alike siblings)', () => {
    const { db, fid, b, c, c2 } = tree()
    const ids = (q: object) => listMedia(db, { sort: 'taken_asc', folderId: fid, ...q }, 0, 50).map((m) => m.id)
    expect(ids({ dirPath: '/lib/trip/' })).toEqual([b])
    expect(ids({ dirPath: '/lib/trip/', recursive: true })).toEqual([b, c, c2])
    expect(countMedia(db, { sort: 'taken_asc', folderId: fid, dirPath: '/lib/trip/day2/' })).toBe(2)
  })

  test('locateMedia gives the library folder and directory of an item', () => {
    const { db, fid, c } = tree()
    expect(locateMedia(db, c)).toEqual({ folderId: fid, dir: '/lib/trip/day2/' })
    expect(locateMedia(db, 9999)).toBeNull()
  })

  test('Windows directories', () => {
    const db = memDb()
    const { folder } = addFolder(db, 'C:\\P')
    const x = insert(db, folder.id, { path: 'C:\\P\\T\\x.jpg', name: 'x.jpg' })
    insert(db, folder.id, { path: 'C:\\P\\T\\U\\y.jpg', name: 'y.jpg' })
    expect(listDirs(db, folder.id).map((d) => d.path)).toEqual(['C:\\P\\T\\', 'C:\\P\\T\\U\\'])
    expect(listMedia(db, { sort: 'taken_asc', folderId: folder.id, dirPath: 'C:\\P\\T\\' }, 0, 9).map((m) => m.id)).toEqual([x])
    expect(locateMedia(db, x)?.dir).toBe('C:\\P\\T\\')
  })
})
