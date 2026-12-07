import { existsSync } from 'fs'
import { join } from 'path'
import sharp from 'sharp'
import { describe, expect, test } from 'vitest'
import { DEFAULT_EDITS } from '../../src/shared/edits'
import { addFolder } from '../../src/main/library/folders'
import { getEdits, revertEdits, saveEdits } from '../../src/main/library/edits'
import { getDetail, listMedia } from '../../src/main/library/media'
import { editedPreviewPath, editedThumbPath, editStateFor, saveEditedDerivatives, saveEditsAndDerivatives } from '../../src/main/paths'
import { trashMedia } from '../../src/main/trash'
import { countMedia } from '../../src/main/library/media'
import { tmpDir } from '../fixtures/make'
import { insert, memDb } from '../helpers/db'

const q = { sort: 'taken_desc' as const }

describe('edits storage', () => {
  test('edited filter lists and counts only edited photos', () => {
    const db = memDb()
    const { folder } = addFolder(db, '/lib')
    const a = insert(db, folder.id)
    insert(db, folder.id)
    saveEdits(db, a, { ...DEFAULT_EDITS, contrast: 10 })
    expect(listMedia(db, { ...q, edited: true }, 0, 10).map((m) => m.id)).toEqual([a])
    expect(countMedia(db, { ...q, edited: true })).toBe(1)
    expect(listMedia(db, q, 0, 10)).toHaveLength(2)
  })

  test('trashing an edited photo removes its edits', async () => {
    const db = memDb()
    const { folder } = addFolder(db, '/lib')
    const id = insert(db, folder.id)
    saveEdits(db, id, { ...DEFAULT_EDITS, contrast: 10 })
    await trashMedia(db, [id], async () => {})
    expect(db.prepare('SELECT COUNT(*) AS n FROM edits').get()).toEqual({ n: 0 })
  })

  test('save, read back, and versions only ever increase', () => {
    const db = memDb()
    const { folder } = addFolder(db, '/lib')
    const id = insert(db, folder.id)
    expect(getEdits(db, id)).toBeNull()
    const v1 = saveEdits(db, id, { ...DEFAULT_EDITS, exposure: 1 })
    const v2 = saveEdits(db, id, { ...DEFAULT_EDITS, exposure: 2, bogus: 1 } as never)
    expect(v2).toBeGreaterThan(v1)
    expect(getEdits(db, id)).toEqual({ params: { ...DEFAULT_EDITS, exposure: 2 }, version: v2 })
    expect(listMedia(db, q, 0, 10)[0].editVersion).toBe(v2)
  })

  test('identity edits and revert remove the row; a later edit gets a fresh version', () => {
    const db = memDb()
    const { folder } = addFolder(db, '/lib')
    const id = insert(db, folder.id)
    const v1 = saveEdits(db, id, { ...DEFAULT_EDITS, tint: 5 })
    expect(saveEdits(db, id, DEFAULT_EDITS)).toBe(0)
    expect(getEdits(db, id)).toBeNull()
    expect(getDetail(db, id)!.editVersion).toBe(0)
    const v3 = saveEdits(db, id, { ...DEFAULT_EDITS, tint: 6 })
    expect(v3).toBeGreaterThan(v1)
    revertEdits(db, id)
    expect(getEdits(db, id)).toBeNull()
  })

  test('edits stay attached when the file content changes', () => {
    const db = memDb()
    const { folder } = addFolder(db, '/lib')
    const id = insert(db, folder.id)
    saveEdits(db, id, { ...DEFAULT_EDITS, contrast: 10 })
    db.prepare("UPDATE media SET content_hash = 'changed' WHERE id = ?").run(id)
    expect(getEdits(db, id)?.params.contrast).toBe(10)
  })
})

describe('edited derivatives', () => {
  test('saving edits succeeds even when the edited preview cannot be written (rebuilt on next open)', async () => {
    const ud = await tmpDir()
    const db = memDb()
    const { folder } = addFolder(db, '/lib')
    const id = insert(db, folder.id, { contentHash: 'cc001100' })
    const v = await saveEditsAndDerivatives(db, ud, id, { ...DEFAULT_EDITS, contrast: 7 }, Buffer.from('not a jpeg'))
    expect(v).toBeGreaterThan(0)
    expect(getEdits(db, id)?.params.contrast).toBe(7)
    expect(editStateFor(db, ud, id)?.derivativesReady).toBe(false)
  })

  test('edit state reports missing derivatives once the file content changes', async () => {
    const ud = await tmpDir()
    const db = memDb()
    const { folder } = addFolder(db, '/lib')
    const id = insert(db, folder.id, { contentHash: 'aaaa0000' })
    const v = saveEdits(db, id, { ...DEFAULT_EDITS, contrast: 10 })
    expect(editStateFor(db, ud, id)).toEqual({ params: { ...DEFAULT_EDITS, contrast: 10 }, version: v, derivativesReady: false })
    const jpeg = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#a33' } }).jpeg().toBuffer()
    await saveEditedDerivatives(ud, 'aaaa0000', v, jpeg)
    expect(editStateFor(db, ud, id)?.derivativesReady).toBe(true)
    db.prepare("UPDATE media SET content_hash = 'bbbb1111' WHERE id = ?").run(id)
    expect(editStateFor(db, ud, id)?.derivativesReady).toBe(false)
    expect(editStateFor(db, ud, insert(db, folder.id, { path: '/lib/other.jpg' }))).toBeNull()
  })

  test('writes a preview and a 320 px thumb under an edit-specific key', async () => {
    const ud = await tmpDir()
    const jpeg = await sharp({ create: { width: 1600, height: 1200, channels: 3, background: '#a33' } }).jpeg().toBuffer()
    await saveEditedDerivatives(ud, 'abcd1234', 77, jpeg)
    expect(editedPreviewPath(ud, 'abcd1234', 77)).toBe(join(ud, 'cache', 'edited', 'ab', 'abcd1234-e77.jpg'))
    expect(existsSync(editedPreviewPath(ud, 'abcd1234', 77))).toBe(true)
    const t = await sharp(editedThumbPath(ud, 'abcd1234', 77)).metadata()
    expect([t.width, t.height, t.format]).toEqual([320, 240, 'webp'])
  })
})
