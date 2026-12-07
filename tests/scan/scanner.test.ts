import { chmod, rename, rm, utimes, writeFile } from 'fs/promises'
import { join } from 'path'
import { describe, expect, test } from 'vitest'
import { addFolder, listFolders } from '../../src/main/library/folders'
import { addToAlbum, createAlbum } from '../../src/main/library/albums'
import { getByPath, getDetail, listMedia, setFlag, setRating, setThumbState } from '../../src/main/library/media'
import { scanFolder } from '../../src/main/scan/scanner'
import { makeFile, makeJpeg, tmpDir } from '../fixtures/make'
import { memDb } from '../helpers/db'

const q = { sort: 'taken_desc' as const }

async function setup() {
  const root = await tmpDir()
  await makeJpeg(join(root, 'a.jpg'), { exif: { DateTimeOriginal: '2024:01:01 10:00:00' } })
  await makeJpeg(join(root, 'sub', 'b.jpg'), { color: '#00ff00' })
  await makeJpeg(join(root, 'c.jpg'), { color: '#ff0000' })
  await makeFile(join(root, 'IMG_1.heic'), Buffer.alloc(2048, 7))
  await makeFile(join(root, 'IMG_1.mov'), Buffer.alloc(4096, 8))
  const db = memDb()
  const { folder } = addFolder(db, root)
  return { root, db, folder }
}

describe('scanFolder', () => {
  test('first scan indexes primaries and companions', async () => {
    const { root, db, folder } = await setup()
    const r = await scanFolder(db, folder)
    expect(r.added).toHaveLength(4)
    const heic = getByPath(db, join(root, 'IMG_1.heic'))!
    expect(getDetail(db, heic.id)!.companions).toEqual([{ path: join(root, 'IMG_1.mov'), role: 'live_video' }])
    const a = getByPath(db, join(root, 'a.jpg'))!
    expect(a.takenAt).toBe(new Date(2024, 0, 1, 10).getTime())
    expect(a.thumbState).toBe('pending')
  })

  test('rescan without changes reports nothing', async () => {
    const { db, folder } = await setup()
    await scanFolder(db, folder)
    expect(await scanFolder(db, folder)).toEqual({ added: [], updated: [], relinked: [], missing: [] })
  })

  test('a renamed file is relinked and keeps its rating', async () => {
    const { root, db, folder } = await setup()
    await scanFolder(db, folder)
    const a = getByPath(db, join(root, 'a.jpg'))!
    setRating(db, [a.id], 4)
    await rename(join(root, 'a.jpg'), join(root, 'sub', 'renamed.jpg'))
    const r = await scanFolder(db, folder)
    expect(r.relinked).toEqual([a.id])
    expect(r.added).toEqual([])
    expect(getByPath(db, join(root, 'a.jpg'))).toBeNull()
    const moved = getDetail(db, a.id)!
    expect(moved.path).toBe(join(root, 'sub', 'renamed.jpg'))
    expect(moved.name).toBe('renamed.jpg')
    expect(moved.rating).toBe(4)
    expect(moved.status).toBe('ok')
  })

  test('a deleted file becomes missing and is hidden', async () => {
    const { root, db, folder } = await setup()
    await scanFolder(db, folder)
    const c = getByPath(db, join(root, 'c.jpg'))!
    await rm(join(root, 'c.jpg'))
    const r = await scanFolder(db, folder)
    expect(r.missing).toEqual([c.id])
    expect(listMedia(db, q, 0, 50).map((m) => m.id)).not.toContain(c.id)
  })

  test('unreachable folder goes offline without losing items, then comes back', async () => {
    const { root, db, folder } = await setup()
    await scanFolder(db, folder)
    await rename(root, root + '-away')
    try {
      const r = await scanFolder(db, folder)
      expect(r).toEqual({ added: [], updated: [], relinked: [], missing: [] })
      expect(listFolders(db)[0].online).toBe(false)
      const items = listMedia(db, q, 0, 50)
      expect(items).toHaveLength(4)
      expect(items.every((m) => m.status === 'offline')).toBe(true)
    } finally {
      await rename(root + '-away', root)
    }
    await scanFolder(db, folder)
    expect(listFolders(db)[0].online).toBe(true)
    expect(listMedia(db, q, 0, 50).every((m) => m.status === 'ok')).toBe(true)
  })

  test('a modified file is reported as updated and its thumbnail re-queued', async () => {
    const { root, db, folder } = await setup()
    await scanFolder(db, folder)
    const b = getByPath(db, join(root, 'sub', 'b.jpg'))!
    setThumbState(db, b.id, 'ready')
    await makeJpeg(join(root, 'sub', 'b.jpg'), { width: 80, height: 60, color: '#123456' })
    const r = await scanFolder(db, folder)
    expect(r.updated).toEqual([b.id])
    expect(getByPath(db, join(root, 'sub', 'b.jpg'))!.thumbState).toBe('pending')
  })

  test('videos use the probe for size and duration', async () => {
    const root = await tmpDir()
    await makeFile(join(root, 'clip.mp4'), Buffer.alloc(1000, 1))
    const db = memDb()
    const { folder } = addFolder(db, root)
    await scanFolder(db, folder, { probeVideo: async () => ({ width: 1920, height: 1080, durationMs: 5000 }) })
    const v = getByPath(db, join(root, 'clip.mp4'))!
    expect([v.kind, v.width, v.height, v.durationMs]).toEqual(['video', 1920, 1080, 5000])
  })

  test('large folders are processed in batches with progress and the db stays usable', async () => {
    const root = await tmpDir()
    for (let i = 0; i < 3000; i++) await writeFile(join(root, `f${i}.jpg`), `img-${i}`)
    const db = memDb()
    const { folder } = addFolder(db, root)
    const counts: number[] = []
    await scanFolder(db, folder, {
      onProgress: (p) => {
        counts.push(listMedia(db, q, 0, 10).length)
        expect(p.seen).toBeGreaterThan(0)
      }
    })
    expect(counts.length).toBeGreaterThanOrEqual(6)
    expect(listMedia(db, q, 0, 5000)).toHaveLength(3000)
  }, 60000)

  const canChmod = process.platform !== 'win32' && process.getuid?.() !== 0

  test.skipIf(!canChmod)('an unreadable root folder goes offline instead of losing its items', async () => {
    const { root, db, folder } = await setup()
    await scanFolder(db, folder)
    await chmod(root, 0o000)
    try {
      const r = await scanFolder(db, folder)
      expect(r.missing).toEqual([])
      expect(listFolders(db)[0].online).toBe(false)
      expect(listMedia(db, q, 0, 50)).toHaveLength(4)
    } finally {
      await chmod(root, 0o755)
    }
  })

  test.skipIf(!canChmod)('items in an unreadable subfolder are not marked missing', async () => {
    const { root, db, folder } = await setup()
    await scanFolder(db, folder)
    await chmod(join(root, 'sub'), 0o000)
    try {
      const r = await scanFolder(db, folder)
      expect(r.missing).toEqual([])
      expect(listMedia(db, q, 0, 50).map((m) => m.name)).toContain('b.jpg')
    } finally {
      await chmod(join(root, 'sub'), 0o755)
    }
  })

  test('a photo that becomes the original of a new iPhone edit hands its rating, pick and albums to the edit', async () => {
    const root = await tmpDir()
    await makeJpeg(join(root, 'IMG_4139.JPG'), { color: '#3366cc' })
    const db = memDb()
    const { folder } = addFolder(db, root)
    await scanFolder(db, folder)
    const orig = getByPath(db, join(root, 'IMG_4139.JPG'))!
    setRating(db, [orig.id], 5)
    setFlag(db, [orig.id], 'pick')
    const album = createAlbum(db, 'Trip').id
    addToAlbum(db, album, [orig.id])

    await makeJpeg(join(root, 'IMG_E4139.JPG'), { color: '#cc6633' })
    await makeFile(join(root, 'IMG_4139.AAE'), Buffer.from('<plist/>'))
    const t = new Date(2023, 10, 5, 8, 19, 19)
    for (const n of ['IMG_4139.JPG', 'IMG_E4139.JPG', 'IMG_4139.AAE']) await utimes(join(root, n), t, t)
    const r = await scanFolder(db, folder)
    const edit = getByPath(db, join(root, 'IMG_E4139.JPG'))!
    expect(db.prepare('SELECT rating, flag FROM media WHERE id = ?').get(edit.id)).toEqual({ rating: 5, flag: 'pick' })
    expect(db.prepare('SELECT media_id FROM album_items WHERE album_id = ?').all(album)).toEqual([{ media_id: edit.id }])
    expect(getByPath(db, join(root, 'IMG_4139.JPG'))).toBeFalsy()
    expect(r.missing).not.toContain(orig.id)
    expect(getDetail(db, edit.id)!.companions).toEqual([
      { path: join(root, 'IMG_4139.AAE'), role: 'aae' },
      { path: join(root, 'IMG_4139.JPG'), role: 'original' }
    ])
  })
})
