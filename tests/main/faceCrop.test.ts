import { mkdir } from 'fs/promises'
import { dirname } from 'path'
import { expect, test } from 'vitest'
import { faceCrop } from '../../src/main/faceCrop'
import sharp from '../../src/main/imaging'
import { addFolder } from '../../src/main/library/folders'
import { previewPath } from '../../src/main/paths'
import { insert, memDb } from '../helpers/db'
import { tmpDir } from '../fixtures/make'

test('a face is cut out of its photo, square, also at the edge; not from a replaced photo', async () => {
  const ud = await tmpDir()
  const db = memDb()
  const id = insert(db, addFolder(db, '/lib').folder.id, { contentHash: 'abcd' })
  const file = previewPath(ud, 'abcd')
  await mkdir(dirname(file), { recursive: true })
  const red = await sharp({ create: { width: 100, height: 100, channels: 3, background: '#f00' } }).png().toBuffer()
  await sharp({ create: { width: 800, height: 400, channels: 3, background: '#00f' } }).composite([{ input: red, left: 700, top: 0 }]).jpeg().toFile(file)
  db.prepare("INSERT INTO faces (id, media_id, content_hash, x, y, w, h, quality, clear, embedding) VALUES (5, ?, 'abcd', 0.875, 0, 0.125, 0.25, 1, 1, x'00')").run(id)
  const jpg = (await faceCrop(db, ud, 5))!
  const meta = await sharp(jpg).metadata()
  expect([meta.width, meta.height]).toEqual([256, 256])
  const [r, , b] = (await sharp(jpg).extract({ left: 200, top: 60, width: 1, height: 1 }).raw().toBuffer()) as unknown as number[]
  expect(r).toBeGreaterThan(b)
  expect(await faceCrop(db, ud, 99)).toBeNull()
  db.prepare("UPDATE media SET content_hash = 'new' WHERE id = ?").run(id)
  expect(await faceCrop(db, ud, 5)).toBeNull()
})
