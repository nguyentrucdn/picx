import { spawn } from 'child_process'
import { createHash } from 'crypto'
import { existsSync, readdirSync, statSync } from 'fs'
import { mkdir, readFile, rename, rm, utimes, writeFile } from 'fs/promises'
import { join, resolve } from 'path'
import { afterEach, describe, expect, test } from 'vitest'
import { addFolder, listFolders } from '../../src/main/library/folders'
import { getByPath } from '../../src/main/library/media'
import { listItems, pendingRemovals } from '../../src/main/phone/records'
import { trashMedia } from '../../src/main/trash'
import { PhoneService, type PhoneStatus } from '../../src/main/phone/service'
import { scanFolder } from '../../src/main/scan/scanner'
import { makeJpeg, tmpDir } from '../fixtures/make'
import { memDb } from '../helpers/db'
import type { Db } from '../../src/main/db/db'

const FAKE = resolve(__dirname, '../../scripts/fake-phone.mjs')
const NOV = new Date(2026, 10, 7, 8, 47)
const DEC = new Date(2026, 11, 6, 18, 37)

async function phoneDir(): Promise<string> {
  const dir = await tmpDir()
  await writeFile(join(dir, 'device.json'), JSON.stringify({ key: 'SERIAL-1', name: 'Truc’s iPhone' }))
  const put = async (folder: string, name: string, when: Date, color: string) => {
    await mkdir(join(dir, folder), { recursive: true })
    const p = join(dir, folder, name)
    if (name.endsWith('.AAE')) await writeFile(p, `<plist>${name}</plist>`)
    else await makeJpeg(p, { color })
    await utimes(p, when, when)
  }
  await put('202611_a', 'IMG_8756.JPG', NOV, '#112233')
  await put('202612_a', 'IMG_8813.JPG', DEC, '#445566')
  await put('202612_a', 'IMG_E8813.JPG', DEC, '#778899')
  await put('202612_a', 'IMG_8813.AAE', DEC, '')
  return dir
}

const services: PhoneService[] = []
afterEach(async () => {
  for (const s of services.splice(0)) await s.stop()
})

function start(db: Db, dir: string, extra: Partial<ConstructorParameters<typeof PhoneService>[0]> = {}): PhoneService {
  const scanAll = async () => {
    for (const f of listFolders(db)) await scanFolder(db, f)
  }
  const s = new PhoneService({
    db,
    spawnHelper: () => spawn(process.execPath, [FAKE], { env: { ...process.env, PICX_FAKE_PHONE_DIR: dir }, stdio: 'pipe' }),
    ensureLibraryFolder: async (path) => {
      if (!listFolders(db).some((f) => path === f.path || path.startsWith(f.path + '/'))) addFolder(db, path)
    },
    afterCopy: scanAll,
    restartDelayMs: 50,
    ...extra
  })
  services.push(s)
  s.start()
  return s
}

async function until(s: PhoneService, ok: (p: PhoneStatus | undefined) => boolean, ms = 10_000): Promise<PhoneStatus | undefined> {
  const t = Date.now()
  for (;;) {
    const p = s.status()[0]
    if (ok(p)) return p
    if (Date.now() - t > ms) throw new Error(`timed out; last status ${JSON.stringify(s.status())}`)
    await new Promise((r) => setTimeout(r, 25))
  }
}

const files = (dir: string): string[] =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((d) => d.isFile())
        .map((d) => join(d.parentPath, d.name).slice(dir.length + 1))
        .sort()
    : []

// No phone support on Windows yet (no helper is started there), and these use POSIX paths.
const posix = process.platform !== 'win32'

describe.runIf(posix)('PhoneService (fake phone)', () => {
  test('first connection asks for a folder, then copies everything into month folders; reconnecting copies nothing', async () => {
    const db = memDb()
    const dir = await phoneDir()
    const archive = join(await tmpDir(), 'Truc’s iPhone')
    const s = start(db, dir)
    const p = await until(s, (p) => p?.state === 'needs-archive')
    expect(p).toMatchObject({ name: 'Truc’s iPhone', archivePath: null })
    await s.setArchive(p!.id, archive)
    await until(s, (p) => p?.state === 'ready' && p.done === 2)
    expect(files(archive)).toEqual(['2026-11/IMG_8756.JPG', '2026-12/IMG_8813.AAE', '2026-12/IMG_8813.JPG', '2026-12/IMG_E8813.JPG'])
    expect(await readFile(join(archive, '2026-12/IMG_E8813.JPG'))).toEqual(await readFile(join(dir, '202612_a/IMG_E8813.JPG')))
    const items = listItems(db, p!.id)
    expect(items.map((i) => [i.state, i.mediaPath, i.files.length, Object.keys(i.sha256).length])).toEqual([
      ['copied', join(archive, '2026-11/IMG_8756.JPG'), 1, 1],
      ['copied', join(archive, '2026-12/IMG_E8813.JPG'), 3, 3]
    ])
    expect(items.every((i) => i.mediaId != null)).toBe(true) // linked to the scanned library photos
    expect(getByPath(db, join(archive, '2026-12/IMG_8813.JPG'))).toBeFalsy() // the original is a linked file of the edit

    await s.stop()
    const again = start(db, dir)
    await until(again, (p) => p?.state === 'ready')
    expect(again.status()[0]).toMatchObject({ done: 0, total: 0 })
    expect(files(archive)).toHaveLength(4)
  })

  test('"ready" is never shown before everything is copied: not while the list is read, nor as copying starts', async () => {
    const db = memDb()
    const dir = await phoneDir()
    const archive = join(await tmpDir(), 'iPhone')
    const early: string[] = []
    const watch = (s: PhoneService): PhoneService => {
      s.on('status', (l: PhoneStatus[]) => {
        if (l[0]?.state === 'ready' && files(archive).filter((f) => !f.includes('picx-part')).length < 4) early.push(JSON.stringify(l[0]))
      })
      return s
    }
    const s = watch(start(db, dir))
    const p = await until(s, (p) => p?.state === 'needs-archive')
    await s.setArchive(p!.id, archive)
    await until(s, (p) => p?.state === 'ready')
    expect(files(archive)).toHaveLength(4)
    await s.stop()
    // again, with the folder already known: connected, but its photos not listed yet
    const t = start(db, dir)
    const states: string[] = []
    t.on('status', (l: PhoneStatus[]) => states.push(l[0]?.state))
    await until(t, (p) => p?.state === 'ready')
    expect(early).toEqual([])
    expect(states[0]).toBe('checking')
  })

  test('a photo the library already has is linked, not copied', async () => {
    const db = memDb()
    const dir = await phoneDir()
    const old = await tmpDir()
    await makeJpeg(join(old, 'from-last-year.jpg'), { color: '#112233' }) // same bytes as IMG_8756.JPG
    const same = await readFile(join(old, 'from-last-year.jpg'))
    expect(same).toEqual(await readFile(join(dir, '202611_a/IMG_8756.JPG')))
    await scanFolder(db, addFolder(db, old).folder)
    const archive = join(await tmpDir(), 'iPhone')
    const s = start(db, dir)
    const p = await until(s, (p) => p?.state === 'needs-archive')
    await s.setArchive(p!.id, archive)
    await until(s, (p) => p?.state === 'ready' && p.done === 2)
    expect(files(archive)).not.toContain('2026-11/IMG_8756.JPG')
    const linked = listItems(db, p!.id).find((i) => i.files[0].name === 'IMG_8756.JPG')!
    expect(linked).toMatchObject({ state: 'linked', mediaPath: join(old, 'from-last-year.jpg') })
    expect(linked.mediaId).toBe(getByPath(db, join(old, 'from-last-year.jpg'))!.id)
  })

  test('the finished copy of an edited photo that picx sent is linked to it, not copied back', async () => {
    const db = memDb()
    const dir = await phoneDir()
    const old = await tmpDir()
    await makeJpeg(join(old, 'mine.jpg'), { color: '#abcdef' })
    await scanFolder(db, addFolder(db, old).folder)
    const mine = getByPath(db, join(old, 'mine.jpg'))!
    const sha = createHash('sha256').update(await readFile(join(dir, '202611_a/IMG_8756.JPG'))).digest('hex')
    db.prepare("INSERT INTO phone_sent (content_hash, size, state, sha256, tries) VALUES (?, ?, 'sent', ?, 1)").run(mine.contentHash, mine.size, sha)
    const archive = join(await tmpDir(), 'iPhone')
    const s = start(db, dir)
    const p = await until(s, (p) => p?.state === 'needs-archive')
    await s.setArchive(p!.id, archive)
    await until(s, (p) => p?.state === 'ready' && p.done === 2)
    expect(files(archive)).not.toContain('2026-11/IMG_8756.JPG')
    expect(listItems(db, p!.id).find((i) => i.files[0].name === 'IMG_8756.JPG')).toMatchObject({ state: 'linked', mediaId: mine.id })
  })

  test('a photo with several files is copied whole even if the library has its edited version', async () => {
    const db = memDb()
    const dir = await phoneDir()
    const old = await tmpDir()
    await makeJpeg(join(old, 'edited-export.jpg'), { color: '#778899' }) // same bytes as IMG_E8813.JPG
    expect(await readFile(join(old, 'edited-export.jpg'))).toEqual(await readFile(join(dir, '202612_a/IMG_E8813.JPG')))
    await scanFolder(db, addFolder(db, old).folder)
    const archive = join(await tmpDir(), 'iPhone')
    const s = start(db, dir)
    const p = await until(s, (p) => p?.state === 'needs-archive')
    await s.setArchive(p!.id, archive)
    await until(s, (p) => p?.state === 'ready' && p.done === 2)
    expect(files(archive)).toEqual(['2026-11/IMG_8756.JPG', '2026-12/IMG_8813.AAE', '2026-12/IMG_8813.JPG', '2026-12/IMG_E8813.JPG'])
    expect(listItems(db, p!.id).map((i) => i.state)).toEqual(['copied', 'copied'])
  })

  test('an identical file already in place (an interrupted copy) is used; a different one is kept beside the copy', async () => {
    const db = memDb()
    const dir = await phoneDir()
    const archive = join(await tmpDir(), 'iPhone')
    await mkdir(join(archive, '2026-11'), { recursive: true })
    await mkdir(join(archive, '2026-12'), { recursive: true })
    await writeFile(join(archive, '2026-11/IMG_8756.JPG'), await readFile(join(dir, '202611_a/IMG_8756.JPG')))
    await writeFile(join(archive, '2026-12/IMG_8813.AAE'), 'someone else’s file')
    const s = start(db, dir)
    const p = await until(s, (p) => p?.state === 'needs-archive')
    await s.setArchive(p!.id, archive)
    await until(s, (p) => p?.state === 'ready' && p.done === 2)
    expect(files(archive)).toEqual([
      '2026-11/IMG_8756.JPG',
      '2026-12/IMG_8813 (2).AAE',
      '2026-12/IMG_8813.AAE',
      '2026-12/IMG_8813.JPG',
      '2026-12/IMG_E8813.JPG'
    ])
    expect(await readFile(join(archive, '2026-12/IMG_8813.AAE'), 'utf8')).toBe('someone else’s file')
    expect(listItems(db, p!.id)[0]).toMatchObject({ state: 'copied', mediaPath: join(archive, '2026-11/IMG_8756.JPG') })
  })

  test('copied files carry the capture time as their file date', async () => {
    const db = memDb()
    const dir = await phoneDir()
    const archive = join(await tmpDir(), 'iPhone')
    const s = start(db, dir)
    const p = await until(s, (p) => p?.state === 'needs-archive')
    await s.setArchive(p!.id, archive)
    await until(s, (p) => p?.state === 'ready' && p.done === 2)
    expect(Math.abs(statSync(join(archive, '2026-12/IMG_E8813.JPG')).mtimeMs - DEC.getTime())).toBeLessThan(1000)
  })

  test('a cable pulled mid-file leaves no file and no record; the next connection finishes the copy', async () => {
    const db = memDb()
    const dir = await phoneDir()
    await writeFile(join(dir, 'fail-after'), '1') // the second download dies half way
    const archive = join(await tmpDir(), 'iPhone')
    const s = start(db, dir)
    const p = await until(s, (p) => p?.state === 'needs-archive')
    await s.setArchive(p!.id, archive)
    await until(s, () => listItems(db, p!.id).length === 1 && s.status().length === 0) // helper gone = phone gone
    expect(files(archive).filter((f) => !f.endsWith('IMG_8756.JPG'))).toEqual([]) // no half or hidden part files
    await rm(join(dir, 'fail-after'))
    await until(s, (p) => p?.state === 'ready' && listItems(db, p.id).length === 2)
    expect(files(archive)).toHaveLength(4)
  })

  test('a phone that stops answering ends the copy with an error instead of hanging', async () => {
    const db = memDb()
    const dir = await phoneDir()
    await writeFile(join(dir, 'hang'), '')
    const archive = join(await tmpDir(), 'iPhone')
    const s = start(db, dir, { callTimeoutMs: () => 300 })
    const p = await until(s, (p) => p?.state === 'needs-archive')
    await s.setArchive(p!.id, archive)
    const done = await until(s, (p) => p?.state === 'ready' && p.error != null)
    expect(done!.error).toMatch(/did not answer/)
    expect(files(archive)).toEqual([])
    expect(listItems(db, p!.id)).toEqual([])
  })

  test('a locked phone copies nothing until it is unlocked', async () => {
    const db = memDb()
    const dir = await phoneDir()
    await writeFile(join(dir, 'locked'), '')
    const archive = join(await tmpDir(), 'iPhone')
    const s = start(db, dir)
    const p = await until(s, (p) => p?.state === 'locked')
    await s.setArchive(p!.id, archive)
    await new Promise((r) => setTimeout(r, 300))
    expect(files(archive)).toEqual([])
    expect(s.status()[0].state).toBe('locked')
    await rm(join(dir, 'locked'))
    await until(s, (p) => p?.state === 'ready' && p.done === 2)
  })

  test('an archive folder that is not there (drive unplugged) stops copying and says so', async () => {
    const db = memDb()
    const dir = await phoneDir()
    const s = start(db, dir)
    const p = await until(s, (p) => p?.state === 'needs-archive')
    const drive = await tmpDir()
    await s.setArchive(p!.id, join(drive, 'iPhone'))
    await until(s, (p) => p?.state === 'ready' && p.done === 2)
    await s.stop()
    await rm(drive, { recursive: true })
    const again = start(db, dir)
    await until(again, (p) => p?.state === 'archive-unavailable')
  })

  test('files deleted outside picx are offered as "copy again", and copying again restores them', async () => {
    const db = memDb()
    const dir = await phoneDir()
    const archive = join(await tmpDir(), 'iPhone')
    const s = start(db, dir)
    const p = await until(s, (p) => p?.state === 'needs-archive')
    await s.setArchive(p!.id, archive)
    await until(s, (p) => p?.state === 'ready' && p.done === 2)
    await rm(join(archive, '2026-11/IMG_8756.JPG'))
    await scanFolder(db, listFolders(db)[0])
    s.libraryChanged()
    await until(s, (p) => p?.stranded === 1)
    await s.copyAgain(p!.id)
    await until(s, (p) => p?.state === 'ready' && p.stranded === 0)
    expect(files(archive)).toContain('2026-11/IMG_8756.JPG')
  })
})

describe.runIf(posix)('Android (fake phone)', () => {
  test('copies visible photos from every folder, and removes only the one deleted in picx, even with equal names', async () => {
    const db = memDb()
    const dir = await tmpDir()
    await writeFile(join(dir, 'device.json'), JSON.stringify({ key: 'A-1', name: 'Nokia 7.2', kind: 'android' }))
    const put = async (path: string, color: string) => {
      await mkdir(join(dir, path, '..'), { recursive: true })
      await makeJpeg(join(dir, path), { color })
      await utimes(join(dir, path), NOV, NOV)
    }
    await put('DCIM/Camera/same.jpg', '#110000')
    await put('Pictures/Camera/same.jpg', '#001100')
    await put('DCIM/Camera/.trashed-1-old.jpg', '#000011')
    await put('Pictures/.thumbnails/9.jpg', '#222222')
    const archive = join(await tmpDir(), 'Nokia 7.2')
    const s = start(db, dir)
    const p = await until(s, (p) => p?.state === 'needs-archive')
    expect(p!.kind).toBe('android')
    await s.setArchive(p!.id, archive)
    await until(s, (p) => p?.state === 'ready' && p.done === 2)
    expect(files(archive)).toEqual(['2026-11/same (2).jpg', '2026-11/same.jpg'])

    const second = getByPath(db, join(archive, '2026-11/same (2).jpg'))!
    const trash = await tmpDir()
    await trashMedia(db, [second.id], (path) => rename(path, join(trash, 'x.jpg')))
    s.libraryChanged()
    const [item] = s.removals(p!.id)
    expect(await s.removeFromPhone(p!.id, [item.itemId])).toEqual({ removed: 1, skipped: [] })
    expect(existsSync(join(dir, 'DCIM/Camera/same.jpg'))).toBe(true)
    expect(existsSync(join(dir, 'Pictures/Camera/same.jpg'))).toBe(false)
    expect(existsSync(join(dir, 'DCIM/Camera/.trashed-1-old.jpg'))).toBe(true)
  })
})

test.runIf(posix)('a phone that suddenly lists nothing at all (locked) does not make picx forget photos to remove', async () => {
  const db = memDb()
  const dir = await phoneDir()
  const archive = join(await tmpDir(), 'iPhone')
  const s = start(db, dir)
  const p = await until(s, (p) => p?.state === 'needs-archive')
  await s.setArchive(p!.id, archive)
  await until(s, (p) => p?.state === 'ready' && p.done === 2)
  const trash = await tmpDir()
  await trashMedia(db, [getByPath(db, join(archive, '2026-11/IMG_8756.JPG'))!.id], (path) => rename(path, join(trash, 'x.jpg')))
  s.libraryChanged()
  for (const f of ['202611_a', '202612_a']) await rename(join(dir, f), join(trash, f))
  await new Promise((r) => setTimeout(r, 400))
  const [item] = s.removals(p!.id)
  expect(await s.removeFromPhone(p!.id, [item.itemId])).toEqual({ removed: 0, skipped: [{ itemId: item.itemId, reason: 'failed' }] })
  expect(s.removals(p!.id)).toHaveLength(1)
})

describe.runIf(posix)('removing from the phone (fake phone)', () => {
  async function copied() {
    const db = memDb()
    const dir = await phoneDir()
    const archive = join(await tmpDir(), 'iPhone')
    const s = start(db, dir)
    const p = await until(s, (p) => p?.state === 'needs-archive')
    await s.setArchive(p!.id, archive)
    await until(s, (p) => p?.state === 'ready' && p.done === 2)
    const trash = await tmpDir()
    const trashIn = async (...names: string[]) => {
      const ids = names.map((n) => getByPath(db, join(archive, n))!.id)
      await trashMedia(db, ids, async (path) => {
        await rename(path, join(trash, path.split('/').pop()!))
      })
      s.libraryChanged()
    }
    return { db, dir, archive, s, id: p!.id, trashIn }
  }
  const onPhone = (dir: string) => files(dir).filter((f) => f.includes('/'))

  test('a photo deleted in picx is listed, and removing it deletes every file of it from the phone', async () => {
    const { dir, s, id, trashIn } = await copied()
    await trashIn('2026-12/IMG_E8813.JPG')
    await until(s, (p) => p?.pendingRemovals === 1)
    const list = s.removals(id)
    expect(list).toEqual([{ itemId: expect.any(Number), name: 'IMG_E8813.JPG', capturedAt: DEC.getTime(), files: 3 }])
    expect(await s.removeFromPhone(id, [list[0].itemId])).toEqual({ removed: 1, skipped: [] })
    expect(onPhone(dir)).toEqual(['202611_a/IMG_8756.JPG'])
    expect(s.status()[0].pendingRemovals).toBe(0)
  })

  test('a different photo now using the same name is skipped, never deleted', async () => {
    const { dir, s, id, trashIn } = await copied()
    await trashIn('2026-11/IMG_8756.JPG')
    await makeJpeg(join(dir, '202611_a/IMG_8756.JPG'), { color: '#ff00ff' })
    await utimes(join(dir, '202611_a/IMG_8756.JPG'), NOV, NOV)
    const [item] = s.removals(id)
    expect(await s.removeFromPhone(id, [item.itemId])).toEqual({ removed: 0, skipped: [{ itemId: item.itemId, reason: 'changed' }] })
    expect(onPhone(dir)).toContain('202611_a/IMG_8756.JPG')
    expect(s.removals(id)).toHaveLength(1) // still offered; the user decides
  })

  test('a photo already deleted on the phone is simply forgotten', async () => {
    const { dir, s, id, trashIn } = await copied()
    await trashIn('2026-11/IMG_8756.JPG')
    await rm(join(dir, '202611_a/IMG_8756.JPG'))
    await until(s, () => true)
    await new Promise((r) => setTimeout(r, 300)) // the phone sends its new catalog
    const [item] = s.removals(id)
    expect(await s.removeFromPhone(id, [item.itemId])).toEqual({ removed: 0, skipped: [{ itemId: item.itemId, reason: 'gone' }] })
    expect(s.removals(id)).toEqual([])
  })

  test('unticked photos stay on the phone and stay offered', async () => {
    const { dir, s, id, trashIn } = await copied()
    await trashIn('2026-11/IMG_8756.JPG', '2026-12/IMG_E8813.JPG')
    const list = s.removals(id)
    const keep = list.find((i) => i.name === 'IMG_8756.JPG')!
    const drop = list.find((i) => i.name === 'IMG_E8813.JPG')!
    expect(await s.removeFromPhone(id, [drop.itemId])).toEqual({ removed: 1, skipped: [] })
    expect(onPhone(dir)).toEqual(['202611_a/IMG_8756.JPG'])
    expect(s.removals(id).map((i) => i.itemId)).toEqual([keep.itemId])
  })

  test('a cable pulled while checking deletes nothing and keeps the photo offered', async () => {
    const { db, dir, s, id, trashIn } = await copied()
    await trashIn('2026-11/IMG_8756.JPG')
    await writeFile(join(dir, 'fail-after'), '0') // the next download dies
    const [item] = s.removals(id)
    expect(await s.removeFromPhone(id, [item.itemId])).toEqual({ removed: 0, skipped: [{ itemId: item.itemId, reason: 'failed' }] })
    expect(onPhone(dir)).toContain('202611_a/IMG_8756.JPG')
    expect(pendingRemovals(db, id)).toHaveLength(1)
  })
})

test('a helper that cannot start (e.g. an older macOS) is not restarted forever', async () => {
  const db = memDb()
  let starts = 0
  const s = new PhoneService({
    db,
    spawnHelper: () => {
      starts++
      return spawn(process.execPath, ['-e', 'process.exit(3)'], { stdio: 'pipe' })
    },
    ensureLibraryFolder: async () => {},
    afterCopy: async () => {},
    restartDelayMs: 10
  })
  services.push(s)
  s.start()
  await new Promise((r) => setTimeout(r, 1500))
  expect(starts).toBe(5)
})
