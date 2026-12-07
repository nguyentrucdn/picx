import { describe, expect, test } from 'vitest'
import { addFolder } from '../../src/main/library/folders'
import { listMedia } from '../../src/main/library/media'
import { insert, memDb } from '../helpers/db'

const q = { sort: 'taken_desc' as const }

describe('text search with non-ASCII names', () => {
  test('matches Vietnamese and German capitals regardless of case', () => {
    const db = memDb()
    const { folder } = addFolder(db, '/lib')
    const a = insert(db, folder.id, { name: 'Đà Lạt.jpg', path: '/lib/Đà Lạt.jpg' })
    const b = insert(db, folder.id, { name: 'x.jpg', path: '/lib/Ürlaub 2024/x.jpg' })
    const ids = (text: string) => listMedia(db, { ...q, text }, 0, 10).map((m) => m.id)
    expect(ids('đà lạt')).toEqual([a])
    expect(ids('ĐÀ LẠT')).toEqual([a])
    expect(ids('ürlaub')).toEqual([b])
    expect(ids('ÜRLAUB')).toEqual([b])
  })

  test('decomposed (macOS) file names match composed queries', () => {
    const db = memDb()
    const { folder } = addFolder(db, '/lib')
    const nfd = 'Huế'.normalize('NFD') + '.jpg'
    const id = insert(db, folder.id, { name: nfd, path: '/lib/' + nfd })
    expect(listMedia(db, { ...q, text: 'huế' }, 0, 10).map((m) => m.id)).toEqual([id])
  })

  test('camera model is searchable case-insensitively', () => {
    const db = memDb()
    const { folder } = addFolder(db, '/lib')
    const id = insert(db, folder.id, { cameraModel: 'ÉCLAIR X' })
    expect(listMedia(db, { ...q, text: 'éclair' }, 0, 10).map((m) => m.id)).toEqual([id])
  })
})
