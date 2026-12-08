import { existsSync } from 'fs'
import { mkdir, realpath, symlink } from 'fs/promises'
import { join, resolve } from 'path'
import { pathToFileURL } from 'url'
import { describe, expect, test } from 'vitest'
import { openDb } from '../../src/main/db/db'
import { addFolder } from '../../src/main/library/folders'
import { filesFromArgs, findInLibrary, folderFiles, QuickFiles } from '../../src/main/quick'
import { makeQuickTemp, removeQuickTemp } from '../../src/main/quickTemp'
import { scanFolder } from '../../src/main/scan/scanner'
import { makeFile, makeJpeg, tmpDir } from '../fixtures/make'

describe('filesFromArgs', () => {
  test('photos and videos only, made absolute, once each', () => {
    const cwd = resolve('/some/dir')
    const abs = resolve('/x/b c.MOV')
    expect(filesFromArgs(['picx.jpg', '--flag=a.jpg', '.', 'out/main/index.js', 'a.jpg', abs, abs, 'http://x.test/a.jpg', pathToFileURL(resolve('/x/é 1.png')).href], cwd)).toEqual([
      join(cwd, 'a.jpg'),
      abs,
      resolve('/x/é 1.png')
    ])
  })
})

describe('folderFiles', () => {
  test('photos and videos by name, numbers in order; no subfolders, hidden files or Live Photo clips', async () => {
    const d = await tmpDir()
    for (const n of ['b10.jpg', 'b2.jpg', 'A1.png', 'v.mp4', 'notes.txt', '.hidden.jpg', 'live.heic', 'live.mov']) await makeFile(join(d, n))
    await mkdir(join(d, 'sub.jpg'))
    const names = async (n: string) => (await folderFiles(join(d, n))).map((p) => p.slice(d.length + 1))
    expect(await names('b2.jpg')).toEqual(['A1.png', 'b2.jpg', 'b10.jpg', 'live.heic', 'v.mp4'])
    // the opened file is always there, even a clip that would be skipped
    expect(await names('live.mov')).toEqual(['A1.png', 'b2.jpg', 'b10.jpg', 'live.heic', 'live.mov', 'v.mp4'])
  })

  test('an unreadable folder still has the opened file', async () => {
    expect(await folderFiles(resolve('/nope/x.jpg'))).toEqual([resolve('/nope/x.jpg')])
  })
})

test('findInLibrary finds a photo by its real path, and nothing is written', async () => {
  const lib = await realpath(await tmpDir())
  const other = await realpath(await tmpDir())
  await makeJpeg(join(lib, 'a.jpg'))
  await makeJpeg(join(other, 'o.jpg'))
  const db = openDb(join(await tmpDir(), 'l.db'))
  const { folder } = addFolder(db, lib)
  await scanFolder(db, folder)
  const id = (db.prepare('SELECT id FROM media').get() as { id: number }).id
  expect(findInLibrary(db, join(lib, 'a.jpg'))).toBe(id)
  expect(findInLibrary(db, join(other, 'o.jpg'))).toBeNull()
  expect(findInLibrary(db, join(lib, 'gone.jpg'))).toBeNull()
  if (process.platform !== 'win32') {
    await symlink(lib, join(other, 'link'))
    expect(findInLibrary(db, join(other, 'link', 'a.jpg'))).toBe(id)
  }
  expect((db.prepare('SELECT count(*) AS n FROM media').get() as { n: number }).n).toBe(1)
  db.close()
})

describe('QuickFiles', () => {
  test('one file: shown at once, then its folder around it', async () => {
    const d = await tmpDir()
    for (const n of ['a.jpg', 'b.jpg', 'c.webm']) await makeFile(join(d, n))
    const q = new QuickFiles('/tmp/x')
    const done = q.open([join(d, 'b.jpg')])
    const first = q.state!
    expect(first.items).toMatchObject([{ name: 'b.jpg', kind: 'photo' }])
    expect(await done).toBe(true)
    expect(q.state!.items.map((i) => i.name)).toEqual(['a.jpg', 'b.jpg', 'c.webm'])
    expect(q.state!.items[1].token).toBe(first.items[0].token)
    expect(q.state).toMatchObject({ openId: first.openId, start: first.items[0].token })
  })

  test('several files: just those', async () => {
    const q = new QuickFiles('/tmp/x')
    await q.open(['/d/z.jpg', '/d/a.mp4'].map((p) => resolve(p)))
    expect(q.state!.items.map((i) => [i.name, i.kind])).toEqual([['z.jpg', 'photo'], ['a.mp4', 'video']])
  })

  test('a newer open wins over a slow folder listing', async () => {
    const d = await tmpDir()
    for (const n of ['a.jpg', 'b.jpg']) await makeFile(join(d, n))
    const q = new QuickFiles('/tmp/x')
    const slow = q.open([join(d, 'a.jpg')])
    await q.open([resolve('/e/1.jpg'), resolve('/e/2.jpg')])
    expect(await slow).toBe(false)
    expect(q.state!.items.map((i) => i.name)).toEqual(['1.jpg', '2.jpg'])
  })

  test('only opened files are served; HEIC and TIFF as temporary JPEGs; older tokens stop working', async () => {
    const q = new QuickFiles(resolve('/tmp/x'))
    const p = ['/d/z.jpg', '/d/a.heic', '/d/t.tif', '/d/v.mp4'].map((x) => resolve(x))
    await q.open(p)
    const t = q.state!.items.map((i) => i.token)
    expect(q.resolve(`picx://quick/${t[0]}`)).toEqual({ file: p[0], mime: 'image/jpeg' })
    expect(q.resolve(`picx://quick/${t[1]}`)).toEqual({ file: join(resolve('/tmp/x'), `${t[1]}.jpg`), mime: 'image/jpeg', generateFrom: p[1] })
    expect(q.resolve(`picx://quick/${t[2]}`)).toMatchObject({ generateFrom: p[2] })
    expect(q.resolve(`picx://quick/${t[3]}`)).toEqual({ file: p[3], mime: 'video/mp4' })
    for (const bad of ['picx://quick/nope', 'picx://quick/..%2F..%2Fetc', `picx://original/${t[0]}`, 'junk']) expect(q.resolve(bad)).toBeNull()
    await q.open([resolve('/e/1.jpg'), resolve('/e/2.jpg')])
    expect(q.resolve(`picx://quick/${t[0]}`)).toBeNull()
    expect(q.pathOf(t[0])).toBeNull()
  })
})

test('only picx’s own temporary folder can be removed', async () => {
  const temp = await tmpDir()
  const own = makeQuickTemp(temp)
  const photos = join(temp, 'photos')
  const elsewhere = join(photos, 'picx-quick-x')
  await mkdir(elsewhere, { recursive: true })
  for (const bad of [photos, elsewhere, temp, join(own, '..')]) expect(() => removeQuickTemp(bad, temp)).toThrow('not a picx temporary folder')
  removeQuickTemp(own, temp)
  expect([existsSync(own), existsSync(elsewhere)]).toEqual([false, true])
})
