import { existsSync } from 'fs'
import { realpath, rename } from 'fs/promises'
import { basename, join } from 'path'
import { expect, test } from 'vitest'
import sharp from 'sharp'
import { copyPng } from '../../src/main/copyImage'
import { openDb } from '../../src/main/db/db'
import { addFolder } from '../../src/main/library/folders'
import { QuickFiles } from '../../src/main/quick'
import { linkedFiles, trashQuick } from '../../src/main/quickTrash'
import { scanFolder } from '../../src/main/scan/scanner'
import { listTrashLog } from '../../src/main/trash'
import { makeFile, makeJpeg, tmpDir } from '../fixtures/make'

const setup = async () => {
  const dir = await realpath(await tmpDir())
  const bin = await tmpDir()
  const db = openDb(join(await tmpDir(), 'l.db'))
  return { dir, db, trash: (p: string) => rename(p, join(bin, basename(p))) }
}

test('a photo outside the library goes to the trash with its Live Photo clip, and nothing else', async () => {
  const { dir, db, trash } = await setup()
  for (const n of ['a.jpg', 'a.mov', 'b.jpg', 'b.txt', 'c.mp4']) await makeFile(join(dir, n))
  const linked = await linkedFiles(db, join(dir, 'a.jpg'))
  expect(linked).toEqual([join(dir, 'a.mov')])
  expect(await linkedFiles(db, join(dir, 'a.mov'))).toEqual([]) // the clip alone leaves its photo
  expect(await linkedFiles(db, join(dir, 'b.jpg'))).toEqual([])
  await trashQuick(db, join(dir, 'a.jpg'), linked, trash)
  expect(['a.jpg', 'a.mov', 'b.jpg', 'b.txt', 'c.mp4'].map((n) => existsSync(join(dir, n)))).toEqual([false, false, true, true, true])
  expect(listTrashLog(db)).toMatchObject([{ path: join(dir, 'a.jpg'), companionPaths: linked }])
  db.close()
})

test('a library photo leaves the library too', async () => {
  const { dir, db, trash } = await setup()
  await makeJpeg(join(dir, 'a.jpg'))
  await scanFolder(db, addFolder(db, dir).folder)
  await trashQuick(db, join(dir, 'a.jpg'), await linkedFiles(db, join(dir, 'a.jpg')), trash)
  expect(db.prepare('SELECT count(*) AS n FROM media').get()).toEqual({ n: 0 })
  expect(listTrashLog(db)).toHaveLength(1)
  db.close()
})

test('a refused deletion is reported, and not logged', async () => {
  const { dir, db } = await setup()
  await makeFile(join(dir, 'a.jpg'))
  const refuse = async (): Promise<void> => {
    throw new Error('no')
  }
  await expect(trashQuick(db, join(dir, 'a.jpg'), [], refuse)).rejects.toThrow('no')
  expect(listTrashLog(db)).toEqual([])
  db.close()
})

test('deleted files leave the quick window, even when the folder was listed before', async () => {
  const dir = await tmpDir()
  for (const n of ['a.jpg', 'b.jpg', 'c.jpg']) await makeFile(join(dir, n))
  const q = new QuickFiles('/tmp/x')
  const listing = q.open([join(dir, 'b.jpg')])
  const token = q.state!.start
  q.remove([join(dir, 'b.jpg')])
  expect(q.pathOf(token)).toBeNull()
  await listing
  expect(q.state!.items.map((i) => i.name)).toEqual(['a.jpg', 'c.jpg'])
})

test('a copied photo is upright, turned as shown, and at most 4096 pixels', async () => {
  const dir = await tmpDir()
  const p = await makeJpeg(join(dir, 'o.jpg'), { width: 60, height: 40, exif: { Orientation: 6 } })
  const size = async (f: string, t: number) => {
    const m = await sharp(await copyPng(f, t)).metadata()
    return [m.format, m.width, m.height]
  }
  expect(await size(p, 0)).toEqual(['png', 40, 60])
  expect(await size(p, 1)).toEqual(['png', 60, 40])
  const big = join(dir, 'big.png')
  await sharp({ create: { width: 5000, height: 1000, channels: 3, background: 'red' } }).png().toFile(big)
  expect(await size(big, 3)).toEqual(['png', 819, 4096])
})
