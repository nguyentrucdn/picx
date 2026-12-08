import { join, resolve } from 'path'
import { expect, test } from 'vitest'
import sharp from 'sharp'
import { openDb } from '../../src/main/db/db'
import { addFolder } from '../../src/main/library/folders'
import { resolveMediaUrl } from '../../src/main/mediaUrl'
import { QuickFiles } from '../../src/main/quick'
import { makeQuickThumb } from '../../src/main/quickThumb'
import { scanFolder } from '../../src/main/scan/scanner'
import { makeFile, makeJpeg, tmpDir } from '../fixtures/make'

test('a Live Photo’s clip is served with its photo, whether one file or several were opened', async () => {
  const dir = await tmpDir()
  for (const n of ['a.heic', 'a.mov', 'b.jpg']) await makeFile(join(dir, n))
  for (const open of [['a.heic'], ['a.heic', 'b.jpg']]) {
    const q = new QuickFiles(resolve('/tmp/x'))
    await q.open(open.map((n) => join(dir, n)))
    expect(q.state!.items.map((i) => [i.name, i.live])).toEqual([['a.heic', true], ['b.jpg', false]])
    const [a, b] = q.state!.items
    expect(q.resolve(`picx://quicklive/${a.token}`)).toEqual({ file: join(dir, 'a.mov'), mime: 'video/quicktime' })
    expect(q.resolve(`picx://quicklive/${b.token}`)).toBeNull()
    expect(q.resolve('picx://quicklive/nope')).toBeNull()
  }
})

test('a library Live Photo’s clip', async () => {
  const dir = await tmpDir()
  await makeJpeg(join(dir, 'a.jpg'))
  await makeFile(join(dir, 'a.mov'))
  await makeJpeg(join(dir, 'b.jpg'), { color: '#123456' })
  const db = openDb(join(await tmpDir(), 'l.db'))
  await scanFolder(db, addFolder(db, dir).folder)
  const id = (n: string): number => (db.prepare('SELECT id FROM media WHERE name = ?').get(n) as { id: number }).id
  expect(resolveMediaUrl(db, '/u', `picx://live/${id('a.jpg')}`)).toMatchObject({ mime: 'video/quicktime', file: expect.stringMatching(/a\.mov$/) })
  expect(resolveMediaUrl(db, '/u', `picx://live/${id('b.jpg')}`)).toBeNull()
  db.close()
})

test('strip thumbnails are small and upright; a broken photo has none', async () => {
  const dir = await tmpDir()
  const p = await makeJpeg(join(dir, 'a.jpg'), { width: 900, height: 600, exif: { Orientation: 6 } })
  expect(await makeQuickThumb(p, join(dir, 't.webp'))).toBe(true)
  const m = await sharp(join(dir, 't.webp')).metadata()
  expect([m.format, m.width, m.height]).toEqual(['webp', 213, 320])
  expect(await makeQuickThumb(await makeFile(join(dir, 'x.jpg')), join(dir, 'x.webp'))).toBe(false)
  const q = new QuickFiles(dir)
  await q.open([p, join(dir, 'v.mp4')])
  const [a, v] = q.state!.items
  expect(q.resolve(`picx://quickthumb/${a.token}`)).toEqual({ file: join(dir, `${a.token}.webp`), mime: 'image/webp', generateFrom: p, thumb: true })
  expect(q.resolve(`picx://quickthumb/${v.token}`)).toBeNull()
})
