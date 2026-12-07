import { describe, expect, test } from 'vitest'
import { addFolder, listFolders, removeFolder, setFolderOnline, FolderOverlapError } from '../../src/main/library/folders'
import { listMedia } from '../../src/main/library/media'
import { insert, memDb } from '../helpers/db'

const q = { sort: 'taken_desc' as const }

describe('folders', () => {
  test('adding the same folder twice is rejected as already included', () => {
    const db = memDb()
    addFolder(db, '/photos')
    expect(() => addFolder(db, '/photos')).toThrow(FolderOverlapError)
    expect(() => addFolder(db, '/photos/')).toThrow('already-included')
  })

  test('adding a folder inside an existing one is rejected', () => {
    const db = memDb()
    addFolder(db, '/photos')
    expect(() => addFolder(db, '/photos/2024')).toThrow('already-included')
  })

  test('a sibling with a shared prefix is not treated as inside', () => {
    const db = memDb()
    addFolder(db, '/photos')
    expect(() => addFolder(db, '/photos-old')).not.toThrow()
  })

  test('adding a parent absorbs existing child folders and their media', () => {
    const db = memDb()
    const { folder: child } = addFolder(db, '/photos/2024')
    insert(db, child.id, { path: '/photos/2024/a.jpg' })
    insert(db, child.id, { path: '/photos/2024/b.jpg' })
    const { folder: parent, absorbed } = addFolder(db, '/photos')
    expect(absorbed).toEqual([child.id])
    expect(listFolders(db).map((f) => f.path)).toEqual([parent.path])
    expect(listMedia(db, { ...q, folderId: parent.id }, 0, 50)).toHaveLength(2)
  })

  test('removing a folder removes its media rows', () => {
    const db = memDb()
    const { folder } = addFolder(db, '/photos')
    insert(db, folder.id)
    removeFolder(db, folder.id)
    expect(listFolders(db)).toEqual([])
    expect(listMedia(db, q, 0, 50)).toEqual([])
  })

  test('online flag round-trips', () => {
    const db = memDb()
    const { folder } = addFolder(db, '/photos')
    expect(folder.online).toBe(true)
    setFolderOnline(db, folder.id, false)
    expect(listFolders(db)[0].online).toBe(false)
  })
})

describe('normalizeFolderPath', () => {
  test('keeps the separator on drive roots and trims it elsewhere', async () => {
    const { win32, posix } = await import('path')
    const { normalizeFolderPath } = await import('../../src/main/library/folders')
    expect(normalizeFolderPath('E:\\', win32)).toBe('E:\\')
    expect(normalizeFolderPath('E:', win32)).not.toBe('E:')
    expect(normalizeFolderPath('E:\\Photos\\', win32)).toBe('E:\\Photos')
    expect(normalizeFolderPath('/', posix)).toBe('/')
    expect(normalizeFolderPath('/photos/', posix)).toBe('/photos')
  })

  test('a folder inside a drive root counts as already included', async () => {
    const { win32 } = await import('path')
    const { isWithin } = await import('../../src/main/library/folders')
    expect(isWithin('E:\\', 'E:\\Photos', win32)).toBe(true)
    expect(isWithin('E:\\Photos', 'E:\\Photos-old', win32)).toBe(false)
  })
})
