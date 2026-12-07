import { describe, expect, test } from 'vitest'
import { addFolder, removeFolder } from '../../src/main/library/folders'
import { setStatus } from '../../src/main/library/media'
import {
  getItem,
  itemKey,
  libraryCandidates,
  markTrashed,
  pendingRemovals,
  recordCopied,
  removeItem,
  setArchive,
  strandedItems,
  syncWithLibrary,
  upsertPhone
} from '../../src/main/phone/records'
import { insert, memDb } from '../helpers/db'

const FILES = [{ folder: '202611_a', name: 'IMG_8756.JPG', size: 289008 }]
const SHA = { 'IMG_8756.JPG': 'ab'.repeat(32) }

function setup() {
  const db = memDb()
  const { folder } = addFolder(db, '/arch')
  const phone = upsertPhone(db, 'SERIAL-1', 'Truc’s iPhone')
  const key = itemKey('202611_a', '8756', 1_762_480_070_000, 289008)
  return { db, folderId: folder.id, phone, key }
}

// No phone support on Windows yet (no helper is started there), and these use POSIX paths.
describe.runIf(process.platform !== 'win32')('phone records', () => {
  test('a phone keeps its id and archive when its name changes', () => {
    const { db, phone } = setup()
    setArchive(db, phone.id, '/arch')
    const again = upsertPhone(db, 'SERIAL-1', 'Work iPhone')
    expect(again).toMatchObject({ id: phone.id, name: 'Work iPhone', archivePath: '/arch' })
    expect(upsertPhone(db, 'SERIAL-2', 'Other').id).not.toBe(phone.id)
  })

  test('item keys differ by folder, asset, date and size', () => {
    const k = itemKey('202611_a', '8756', 1, 10)
    expect(new Set([k, itemKey('202611_b', '8756', 1, 10), itemKey('202611_a', '8757', 1, 10), itemKey('202611_a', '8756', 2, 10), itemKey('202611_a', '8756', 1, 11)]).size).toBe(5)
  })

  test('a copy is linked to its library photo once the scanner has indexed it', () => {
    const { db, folderId, phone, key } = setup()
    recordCopied(db, phone.id, key, { files: FILES, sha256: SHA, mediaPath: '/arch/2026-11/IMG_8756.JPG', state: 'copied', contentHash: 'H', size: 289008 })
    expect(getItem(db, phone.id, key)).toMatchObject({ state: 'copied', mediaId: null })
    const id = insert(db, folderId, { path: '/arch/2026-11/IMG_8756.JPG', contentHash: 'H', size: 289008 })
    syncWithLibrary(db)
    expect(getItem(db, phone.id, key)).toMatchObject({ state: 'copied', mediaId: id, files: FILES, sha256: SHA })
  })

  test('trashing in picx marks the phone item for removal; other photos are untouched', () => {
    const { db, folderId, phone, key } = setup()
    const id = insert(db, folderId, { path: '/arch/2026-11/IMG_8756.JPG', contentHash: 'H', size: 289008 })
    const other = insert(db, folderId)
    recordCopied(db, phone.id, key, { files: FILES, sha256: SHA, mediaPath: '/arch/2026-11/IMG_8756.JPG', state: 'copied', contentHash: 'H', size: 289008 })
    markTrashed(db, other)
    expect(pendingRemovals(db, phone.id)).toEqual([])
    markTrashed(db, id)
    db.prepare('DELETE FROM media WHERE id = ?').run(id) // as trashMedia does next
    syncWithLibrary(db)
    expect(pendingRemovals(db, phone.id).map((i) => i.key)).toEqual([key])
  })

  test('a file deleted outside picx is stranded, not marked; it recovers when the file is back', () => {
    const { db, folderId, phone, key } = setup()
    const id = insert(db, folderId, { path: '/arch/2026-11/IMG_8756.JPG', contentHash: 'H', size: 289008 })
    recordCopied(db, phone.id, key, { files: FILES, sha256: SHA, mediaPath: '/arch/2026-11/IMG_8756.JPG', state: 'copied', contentHash: 'H', size: 289008 })
    setStatus(db, [id], 'missing')
    syncWithLibrary(db)
    expect(pendingRemovals(db, phone.id)).toEqual([])
    expect(strandedItems(db, phone.id).map((i) => i.key)).toEqual([key])
    setStatus(db, [id], 'ok')
    syncWithLibrary(db)
    expect(strandedItems(db, phone.id)).toEqual([])
    expect(getItem(db, phone.id, key)!.state).toBe('copied')
  })

  test('a trashed copy restored into the archive is no longer marked', () => {
    const { db, folderId, phone, key } = setup()
    const id = insert(db, folderId, { path: '/arch/2026-11/IMG_8756.JPG', contentHash: 'H', size: 289008 })
    recordCopied(db, phone.id, key, { files: FILES, sha256: SHA, mediaPath: '/arch/2026-11/IMG_8756.JPG', state: 'copied', contentHash: 'H', size: 289008 })
    markTrashed(db, id)
    db.prepare('DELETE FROM media WHERE id = ?').run(id)
    const back = insert(db, folderId, { path: '/arch/2026-11/IMG_8756.JPG', contentHash: 'H', size: 289008 })
    syncWithLibrary(db)
    expect(getItem(db, phone.id, key)).toMatchObject({ state: 'copied', mediaId: back })
  })

  test('removing the archive folder from the library clears links but keeps the items, unmarked', () => {
    const { db, folderId, phone, key } = setup()
    insert(db, folderId, { path: '/arch/2026-11/IMG_8756.JPG', contentHash: 'H', size: 289008 })
    recordCopied(db, phone.id, key, { files: FILES, sha256: SHA, mediaPath: '/arch/2026-11/IMG_8756.JPG', state: 'copied', contentHash: 'H', size: 289008 })
    removeFolder(db, folderId)
    syncWithLibrary(db)
    expect(getItem(db, phone.id, key)).toMatchObject({ state: 'copied', mediaId: null })
    expect(pendingRemovals(db, phone.id)).toEqual([])
    expect(strandedItems(db, phone.id)).toEqual([])
  })

  test('library candidates for an already-present photo: same size, available files only', () => {
    const { db, folderId } = setup()
    const a = insert(db, folderId, { path: '/old/a.jpg', size: 289008 })
    const gone = insert(db, folderId, { path: '/old/b.jpg', size: 289008 })
    insert(db, folderId, { path: '/old/c.jpg', size: 5 })
    setStatus(db, [gone], 'missing')
    expect(libraryCandidates(db, 289008)).toEqual([{ id: a, path: '/old/a.jpg' }])
  })

  test('removeItem forgets an item (after it is deleted from the phone)', () => {
    const { db, phone, key } = setup()
    recordCopied(db, phone.id, key, { files: FILES, sha256: SHA, mediaPath: '/x', state: 'copied', contentHash: 'H', size: 289008 })
    removeItem(db, getItem(db, phone.id, key)!.id)
    expect(getItem(db, phone.id, key)).toBeNull()
  })

  test('a different photo later stored at the same path is never taken for the phone photo', async () => {
    const { db, folderId, phone, key } = setup()
    const id = insert(db, folderId, { path: '/arch/2026-11/IMG_8756.JPG', contentHash: 'H', size: 289008 })
    recordCopied(db, phone.id, key, { files: FILES, sha256: SHA, mediaPath: '/arch/2026-11/IMG_8756.JPG', state: 'copied', contentHash: 'H', size: 289008 })
    setStatus(db, [id], 'missing') // deleted in Finder
    syncWithLibrary(db)
    expect(strandedItems(db, phone.id)).toHaveLength(1)
    // another phone's photo lands on the same path; the scanner reuses the row
    db.prepare("UPDATE media SET content_hash = 'OTHER', size = 5000, status = 'ok' WHERE id = ?").run(id)
    syncWithLibrary(db)
    expect(getItem(db, phone.id, key)).toMatchObject({ state: 'gone_from_laptop', mediaId: null })
    markTrashed(db, id)
    expect(pendingRemovals(db, phone.id)).toEqual([])
  })

  test('a pending removal is not cancelled by a different photo taking its path', async () => {
    const { db, folderId, phone, key } = setup()
    const id = insert(db, folderId, { path: '/arch/2026-11/IMG_8756.JPG', contentHash: 'H', size: 289008 })
    recordCopied(db, phone.id, key, { files: FILES, sha256: SHA, mediaPath: '/arch/2026-11/IMG_8756.JPG', state: 'copied', contentHash: 'H', size: 289008 })
    markTrashed(db, id)
    db.prepare('DELETE FROM media WHERE id = ?').run(id)
    insert(db, folderId, { path: '/arch/2026-11/IMG_8756.JPG', contentHash: 'OTHER', size: 5000 })
    syncWithLibrary(db)
    expect(getItem(db, phone.id, key)).toMatchObject({ state: 'removed_in_picx', mediaId: null })
  })

  test('a photo is not offered for removal while another file of it is still a photo in the library', () => {
    const { db, folderId, phone } = setup()
    const files = [
      { folder: 'a', name: 'IMG_E4139.JPG', size: 10 },
      { folder: 'a', name: 'IMG_4139.JPG', size: 20 }
    ]
    const edit = insert(db, folderId, { path: '/arch/2026-11/IMG_E4139.JPG', contentHash: 'E', size: 10 })
    const orig = insert(db, folderId, { path: '/arch/2026-11/IMG_4139.JPG', contentHash: 'O', size: 20 })
    recordCopied(db, phone.id, 'k', { files, sha256: {}, mediaPath: '/arch/2026-11/IMG_E4139.JPG', state: 'copied', contentHash: 'E', size: 10 })
    markTrashed(db, edit)
    db.prepare('DELETE FROM media WHERE id = ?').run(edit)
    expect(pendingRemovals(db, phone.id)).toEqual([]) // the user kept the original
    db.prepare('DELETE FROM media WHERE id = ?').run(orig)
    expect(pendingRemovals(db, phone.id)).toHaveLength(1)
  })
})
