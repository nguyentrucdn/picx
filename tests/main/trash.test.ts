import { readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import { describe, expect, test } from 'vitest'
import { addFolder } from '../../src/main/library/folders'
import { getById } from '../../src/main/library/media'
import { listTrashLog, trashMedia, trashSummary } from '../../src/main/trash'
import { pendingRemovals, recordCopied, syncWithLibrary, upsertPhone } from '../../src/main/phone/records'
import { insert, memDb } from '../helpers/db'

function setup() {
  const db = memDb()
  const { folder } = addFolder(db, '/lib')
  const live = insert(db, folder.id, { path: '/lib/IMG_1.heic', name: 'IMG_1.heic' })
  db.prepare("INSERT INTO companions (media_id, path, role) VALUES (?, '/lib/IMG_1.mov', 'live_video')").run(live)
  db.prepare("INSERT INTO companions (media_id, path, role) VALUES (?, '/lib/IMG_1.dng', 'raw')").run(live)
  const plain = insert(db, folder.id, { path: '/lib/b.jpg', name: 'b.jpg' })
  return { db, live, plain }
}

describe('trashMedia', () => {
  test('trashes companions then the primary, removes the row and logs it', async () => {
    const { db, live } = setup()
    const calls: string[] = []
    const r = await trashMedia(db, [live], async (p) => void calls.push(p))
    expect(calls).toEqual(['/lib/IMG_1.dng', '/lib/IMG_1.mov', '/lib/IMG_1.heic'])
    expect(r).toEqual({ trashed: [live], failed: [] })
    expect(getById(db, live)).toBeNull()
    const log = listTrashLog(db)
    expect(log).toHaveLength(1)
    expect(log[0].path).toBe('/lib/IMG_1.heic')
    expect(log[0].companionPaths).toEqual(['/lib/IMG_1.dng', '/lib/IMG_1.mov'])
  })

  test('a failing item is reported and kept; the others are still trashed', async () => {
    const { db, live, plain } = setup()
    const r = await trashMedia(db, [live, plain], async (p) => {
      if (p === '/lib/IMG_1.mov') throw new Error('no trash on this volume')
    })
    expect(r.trashed).toEqual([plain])
    expect(r.failed).toEqual([{ id: live, path: '/lib/IMG_1.heic', error: 'no trash on this volume' }])
    expect(getById(db, live)).not.toBeNull()
    expect(getById(db, plain)).toBeNull()
    expect(listTrashLog(db).map((e) => e.path)).toEqual(['/lib/b.jpg'])
  })

  test('trashing a photo copied from a phone marks it for removal from the phone; a failed trash does not', async () => {
    const { db, live, plain } = setup()
    const phone = upsertPhone(db, 'SERIAL-1', 'iPhone')
    const rec = (k: string, path: string) =>
      recordCopied(db, phone.id, k, { files: [], sha256: {}, mediaPath: path, state: 'copied', ...(db.prepare('SELECT content_hash AS contentHash, size FROM media WHERE path = ?').get(path) as { contentHash: string; size: number }) })
    rec('a', '/lib/IMG_1.heic')
    rec('b', '/lib/b.jpg')
    syncWithLibrary(db)
    await trashMedia(db, [live, plain], async (p) => {
      if (p === '/lib/IMG_1.mov') throw new Error('no trash on this volume')
    })
    expect(pendingRemovals(db, phone.id).map((i) => i.key)).toEqual(['b'])
  })

  test('unknown ids are ignored', async () => {
    const { db } = setup()
    expect(await trashMedia(db, [999], async () => {})).toEqual({ trashed: [], failed: [] })
  })

  test('trashSummary counts linked files by role, across many ids', () => {
    const { db, live, plain } = setup()
    const many = [...Array.from({ length: 1200 }, (_, i) => 10_000 + i), live, plain]
    expect(trashSummary(db, many)).toEqual({ live: 1, raw: 1, original: 0, other: 0 })
    expect(trashSummary(db, [])).toEqual({ live: 0, raw: 0, original: 0, other: 0 })
  })

  test('trashSummary counts iPhone originals of edited photos on their own', () => {
    const { db, live } = setup()
    db.prepare("INSERT INTO companions (media_id, path, role) VALUES (?, '/lib/IMG_O1.AAE', 'aae')").run(live)
    db.prepare("INSERT INTO companions (media_id, path, role) VALUES (?, '/lib/IMG_0001.HEIC', 'original')").run(live)
    expect(trashSummary(db, [live])).toEqual({ live: 1, raw: 1, original: 1, other: 1 })
  })

  test('main-process source never deletes files directly', () => {
    const files: string[] = []
    const walk = (d: string): void => {
      for (const f of readdirSync(d)) {
        const p = join(d, f)
        if (statSync(p).isDirectory()) walk(p)
        else if (p.endsWith('.ts')) files.push(p)
      }
    }
    walk(join(__dirname, '../../src/main'))
    const offenders = files.filter((f) => {
      const src = readFileSync(f, 'utf8')
      // These only remove their own temp/cache files under userData, never library files;
      // export.ts removes only its own `*.picx-tmp` files (guarded in removeOwnTemp).
      if (f.endsWith(join('thumbs', 'render.ts')) || f.endsWith(join('main', 'paths.ts'))) return false
      if (f.endsWith(join('main', 'export.ts'))) return false
      // cacheUpkeep.ts removes only files under <userData>/cache (guarded by a prefix check).
      if (f.endsWith(join('main', 'cacheUpkeep.ts'))) return false
      // phone/archive.ts removes only its own hidden `.<name>.picx-part` files (guarded in removeOwnPart).
      if (f.endsWith(join('phone', 'archive.ts'))) return false
      // video/edit.ts removes only its own `*.picx-tmp` files (guarded in removeOwnTemp).
      if (f.endsWith(join('video', 'edit.ts'))) return false
      // clipboard/keeper.ts removes only its own `<id>.png` pictures (guarded in removeFile); clipboard/watcher.ts only
      // the files it was handed in its own temp folder (guarded in removeOwn).
      if (f.endsWith(join('clipboard', 'keeper.ts')) || f.endsWith(join('clipboard', 'watcher.ts'))) return false
      // models/store.ts removes only its own `<id>.onnx` models and `.part` files in <userData>/models, and the styled
      // pictures made with a model in <userData>/cache/styled (ids checked against MODEL_ID).
      if (f.endsWith(join('models', 'store.ts'))) return false
      // models/aiTools.ts removes only enlarge's own `picx-enlarge-<hex>-{in,out}.png` temp files (guarded in removeOwnTemp).
      if (f.endsWith(join('models', 'aiTools.ts'))) return false
      // library/watermarks.ts removes only its own `<sha256>.png` logos in <userData>/watermarks (guarded in removeOwnLogo).
      if (f.endsWith(join('library', 'watermarks.ts'))) return false
      // quickTemp.ts removes only its own temporary folder (guarded in removeQuickTemp).
      if (f.endsWith(join('main', 'quickTemp.ts'))) return false
      return /\b(unlink|unlinkSync|rmSync|rmdir)\s*\(|\brm\s*\(/.test(src)
    })
    expect(offenders).toEqual([])
  })
})
