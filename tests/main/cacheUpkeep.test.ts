import { existsSync } from 'fs'
import { mkdir, utimes, writeFile } from 'fs/promises'
import { dirname, join } from 'path'
import { describe, expect, test } from 'vitest'
import { DEFAULT_EDITS } from '../../src/shared/edits'
import { cacheUsage, cleanCache, countMissing, removeMissing } from '../../src/main/cacheUpkeep'
import { createHash } from 'crypto'
import { pointsSpec, strokesHash } from '../../src/main/models/aiTools'
import { addFolder } from '../../src/main/library/folders'
import { saveEdits } from '../../src/main/library/edits'
import {
  editedPreviewPath,
  editedThumbPath,
  fullresPath,
  previewPath,
  thumbPath
} from '../../src/main/paths'
import { tmpDir } from '../fixtures/make'
import { insert, memDb } from '../helpers/db'

const put = async (p: string, bytes = 10): Promise<string> => {
  await mkdir(dirname(p), { recursive: true })
  await writeFile(p, Buffer.alloc(bytes))
  return p
}

describe('cache upkeep', () => {
  test('keeps what the library uses, removes orphans and old edit versions', async () => {
    const ud = await tmpDir()
    const db = memDb()
    const { folder } = addFolder(db, '/lib')
    const id = insert(db, folder.id, { contentHash: 'aa000001' })
    const off = insert(db, folder.id, { path: '/lib/off.jpg', contentHash: 'bb000002' })
    db.prepare("UPDATE media SET status = 'offline' WHERE id = ?").run(off)
    const v1 = saveEdits(db, id, { ...DEFAULT_EDITS, contrast: 5 })
    const v2 = saveEdits(db, id, { ...DEFAULT_EDITS, contrast: 9 })
    const keep = [
      await put(thumbPath(ud, 'aa000001')),
      await put(previewPath(ud, 'aa000001')),
      await put(fullresPath(ud, 'aa000001')),
      await put(thumbPath(ud, 'bb000002')), // offline media keeps its cache
      await put(editedThumbPath(ud, 'aa000001', v2)),
      await put(editedPreviewPath(ud, 'aa000001', v2)),
      await put(join(ud, 'cache', 'thumbs', 'aa', 'aa000001.webp.1234.tmp')), // fresh temp: a write in flight
      await put(join(ud, 'library.db'))
    ]
    const gone = [
      await put(thumbPath(ud, 'cc000003'), 100),
      await put(previewPath(ud, 'cc000003'), 100),
      await put(fullresPath(ud, 'dd000004'), 100),
      await put(editedThumbPath(ud, 'aa000001', v1), 100),
      await put(editedPreviewPath(ud, 'aa000001', v1), 100),
      await put(join(ud, 'cache', 'previews', 'aa', 'old.jpg.5678.tmp'), 100)
    ]
    const old = new Date(Date.now() - 3 * 3600_000)
    for (const p of gone) await utimes(p, old, old) // written well before the cleanup
    expect(await cacheUsage(ud)).toEqual({ bytes: 7 * 10 + 6 * 100, files: 13 })
    expect(await cleanCache(db, ud)).toEqual({ removed: 6, freedBytes: 600 })
    for (const p of keep) expect(existsSync(p), p).toBe(true)
    for (const p of gone) expect(existsSync(p), p).toBe(false)
  })

  test('cacheUpkeep trims styled pictures: keeps the style a saved edit uses, removes the rest', async () => {
    const ud = await tmpDir()
    const db = memDb()
    const { folder } = addFolder(db, '/lib')
    const id = insert(db, folder.id, { contentHash: 'aa000001' })
    saveEdits(db, id, { ...DEFAULT_EDITS, style: { id: 'anime-hayao', strength: 80 } })
    const styled = join(ud, 'cache', 'styled')
    const keep = await put(join(styled, `${id}-100-5-anime-hayao.png`))
    const gone = [
      await put(join(styled, `${id}-100-5-paint-candy.png`), 100), // a preview tile never chosen
      await put(join(styled, `999-100-5-anime-hayao.png`), 100), // a photo no longer in the library
      await put(join(styled, 'clip-0123456789abcdef-100-5-anime-hayao.png'), 100) // made again when needed
    ]
    const old = new Date(Date.now() - 3 * 3600_000)
    for (const p of [keep, ...gone]) await utimes(p, old, old)
    expect(await cleanCache(db, ud)).toEqual({ removed: 3, freedBytes: 300 })
    expect(existsSync(keep)).toBe(true)
    for (const p of gone) expect(existsSync(p), p).toBe(false)
  })

  test('upkeep keeps AI results a saved edit uses and removes others', async () => {
    const ud = await tmpDir()
    const db = memDb()
    const { folder } = addFolder(db, '/lib')
    const id = insert(db, folder.id, { contentHash: 'aa000002' })
    const plain = insert(db, folder.id, { contentHash: 'aa000003', name: 'plain.jpg' })
    const stroke = { pts: [[0.5, 0.5]] as [number, number][], r: 0.05, amount: 1 }
    saveEdits(db, id, {
      ...DEFAULT_EDITS,
      colorize: 60,
      haze: 20,
      areas: [
        {
          id: 't',
          name: 'Boat',
          kind: 'ai',
          hidden: false,
          invert: false,
          ai: { model: 'esam', parts: [], points: [{ x: 0.5, y: 0.5, on: true }], pick: null },
          strokes: { add: [], remove: [] },
          adjust: {}
        },
        {
          id: 'a',
          name: 'Sky',
          kind: 'ai',
          hidden: false,
          invert: false,
          ai: { model: 'scene', parts: ['water', 'sky'] },
          strokes: { add: [], remove: [] },
          adjust: {}
        }
      ],
      erasures: [{ id: 'e', strokes: [stroke] }]
    })
    const c = join(ud, 'cache')
    const h = strokesHash([stroke])
    const sel = createHash('sha256')
      .update(pointsSpec([{ x: 0.5, y: 0.5, on: true }]))
      .digest('hex')
      .slice(0, 16)
    const keep = [
      await put(join(c, 'masks', `${id}-100-5-scene-abcdef12-sky+water.png`)),
      await put(join(c, 'colorized', `${id}-100-5-ddcolor-abcdef12.png`)),
      await put(join(c, 'erase', `${id}-100-5-lama-abcdef12-${h}.png`)),
      await put(join(c, 'erase', `${id}-100-5-lama-abcdef12-${h}.json`)),
      await put(join(c, 'select', `${id}-100-5-esam-abcdef12-${sel}-1.png`)),
      await put(join(c, 'select', `${id}-100-5-esam-abcdef12-${sel}.json`)),
      await put(join(c, 'depth', `${id}-100-5-dav2-abcdef12.png`))
    ]
    const gone = [
      await put(join(c, 'masks', `${id}-100-5-scene-abcdef12-sky.png`), 100), // a part no longer used
      await put(join(c, 'masks', `${plain}-100-5-scene-abcdef12-sky+water.png`), 100),
      await put(join(c, 'colorized', `${plain}-100-5-ddcolor-abcdef12.png`), 100),
      await put(join(c, 'erase', `${id}-100-5-lama-abcdef12-${'0'.repeat(16)}.png`), 100), // an undone erasure
      await put(join(c, 'select', `${id}-100-5-esam-abcdef12-${'1'.repeat(16)}-0.png`), 100), // other clicks
      await put(join(c, 'deblurred', `${id}-100-5-nafnet-abcdef12.png`), 100) // not asked for
    ]
    const old = new Date(Date.now() - 3 * 3600_000)
    for (const p of [...keep, ...gone]) await utimes(p, old, old)
    expect(await cleanCache(db, ud)).toEqual({ removed: 6, freedBytes: 600 })
    for (const p of keep) expect(existsSync(p), p).toBe(true)
    for (const p of gone) expect(existsSync(p), p).toBe(false)
  })

  test('files written while the cleanup runs (a photo being imported or an edit being saved) are kept', async () => {
    const ud = await tmpDir()
    const db = memDb()
    // not in the database yet: its row and thumbnail are being written right now
    const fresh = await put(thumbPath(ud, 'ee000005'))
    const soon = new Date(Date.now() + 60_000)
    await utimes(fresh, soon, soon)
    const freshEdit = await put(editedThumbPath(ud, 'ee000005', 999))
    await utimes(freshEdit, soon, soon)
    expect(await cleanCache(db, ud)).toEqual({ removed: 0, freedBytes: 0 })
    expect(existsSync(fresh)).toBe(true)
    expect(existsSync(freshEdit)).toBe(true)
  })

  test('an empty or absent cache is fine', async () => {
    const ud = await tmpDir()
    expect(await cacheUsage(ud)).toEqual({ bytes: 0, files: 0 })
    expect(await cleanCache(memDb(), ud)).toEqual({ removed: 0, freedBytes: 0 })
  })

  test('remove missing items deletes only missing rows, with their edits', () => {
    const db = memDb()
    const { folder } = addFolder(db, '/lib')
    const a = insert(db, folder.id, { path: '/lib/a.jpg' })
    const b = insert(db, folder.id, { path: '/lib/b.jpg' })
    const c = insert(db, folder.id, { path: '/lib/c.jpg' })
    db.prepare("UPDATE media SET status = 'missing' WHERE id = ?").run(b)
    db.prepare("UPDATE media SET status = 'offline' WHERE id = ?").run(c)
    saveEdits(db, b, { ...DEFAULT_EDITS, tint: 3 })
    expect(countMissing(db)).toBe(1)
    expect(removeMissing(db)).toBe(1)
    expect(countMissing(db)).toBe(0)
    expect(
      (db.prepare('SELECT id FROM media ORDER BY id').all() as { id: number }[]).map((r) => r.id)
    ).toEqual([a, c])
    expect(db.prepare('SELECT COUNT(*) AS n FROM edits').get()).toEqual({ n: 0 })
  })
})
