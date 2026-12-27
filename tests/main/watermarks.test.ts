import { existsSync } from 'fs'
import { readdir, writeFile } from 'fs/promises'
import { join } from 'path'
import sharp from 'sharp'
import { expect, test } from 'vitest'
import { openDb } from '../../src/main/db/db'
import {
  getExportWatermark,
  importLogo,
  listWatermarks,
  saveWatermarks,
  setExportWatermark,
  watermarkRoute
} from '../../src/main/library/watermarks'
import { DEFAULT_WATERMARK } from '../../src/shared/types'
import { tmpDir } from '../fixtures/make'

const setup = async (): Promise<{ db: ReturnType<typeof openDb>; dir: string; logos: string }> => {
  const dir = await tmpDir()
  return { db: openDb(join(dir, 'l.db')), dir, logos: join(dir, 'watermarks') }
}

test('watermarks are kept, cleaned and clamped', async () => {
  const { db, logos } = await setup()
  expect(listWatermarks(db)).toEqual([])
  await saveWatermarks(
    db,
    [{ name: ' Proof ', kind: 'text', text: 'PROOF' }, { name: 'proof', kind: 'text', text: 'x' }, { name: '' }, null, 7],
    logos
  )
  expect(listWatermarks(db)).toEqual([{ ...DEFAULT_WATERMARK, name: 'proof', text: 'x' }])
  await saveWatermarks(db, [{ name: 'A', size: 500, margin: -1, opacity: 0, place: 'nowhere', text: 'y'.repeat(300), logo: 'nothex' }], logos)
  expect(listWatermarks(db)).toEqual([
    { ...DEFAULT_WATERMARK, name: 'A', size: 80, margin: 0, opacity: 5, place: 'bottom-right', text: 'y'.repeat(200), logo: null }
  ])
  await saveWatermarks(db, [{ name: 'B', place: 'centre', colour: 'black', kind: 'logo', size: 2.5 }], logos)
  expect(listWatermarks(db)[0]).toMatchObject({ place: 'centre', colour: 'black', kind: 'logo', size: 2.5 })
  db.prepare("UPDATE settings SET value = 'junk' WHERE key = 'watermarks'").run()
  expect(listWatermarks(db)).toEqual([])
  db.close()
})

test('the export choice reads as none once its watermark is gone', async () => {
  const { db, logos } = await setup()
  expect(getExportWatermark(db)).toBeNull()
  await saveWatermarks(db, [{ name: 'A' }, { name: 'B' }], logos)
  setExportWatermark(db, 'B')
  expect(getExportWatermark(db)).toBe('B')
  await saveWatermarks(db, [{ name: 'A' }], logos)
  expect(getExportWatermark(db)).toBeNull()
  setExportWatermark(db, 'A')
  setExportWatermark(db, null)
  expect(getExportWatermark(db)).toBeNull()
  db.close()
})

test('logos are imported as PNG and removed when unused', async () => {
  const { db, dir, logos } = await setup()
  const src = join(dir, 'logo.jpg')
  await writeFile(src, await sharp({ create: { width: 5000, height: 100, channels: 3, background: '#ff0000' } }).jpeg().toBuffer())
  const hash = await importLogo(src, logos)
  expect(hash).toMatch(/^[0-9a-f]{64}$/)
  const file = join(logos, `${hash}.png`)
  const m = await sharp(file).metadata()
  expect([m.format, m.width]).toEqual(['png', 4096])
  expect(await importLogo(src, logos)).toBe(hash)
  await writeFile(join(logos, 'keep.txt'), 'x')
  await saveWatermarks(db, [{ name: 'L', kind: 'logo', logo: hash }], logos)
  expect(existsSync(file)).toBe(true)
  await saveWatermarks(db, [{ name: 'T' }], logos)
  expect(existsSync(file)).toBe(false)
  expect(await readdir(logos)).toEqual(['keep.txt'])
  db.close()
})

test('a file that is not a picture is refused', async () => {
  const { dir, logos } = await setup()
  const src = join(dir, 'x.png')
  await writeFile(src, 'not a picture')
  await expect(importLogo(src, logos)).rejects.toThrow()
})

test('logos are served at picx://watermark/<sha256>, nothing else is', async () => {
  const { dir, logos } = await setup()
  const src = join(dir, 'logo.png')
  await writeFile(src, await sharp({ create: { width: 20, height: 10, channels: 4, background: '#00ff0080' } }).png().toBuffer())
  const hash = await importLogo(src, logos)
  const route = watermarkRoute(logos)
  const res = await route(`picx://watermark/${hash}`)
  expect(res?.status).toBe(200)
  expect(res?.headers.get('content-type')).toBe('image/png')
  expect((await sharp(Buffer.from(await res!.arrayBuffer())).metadata()).width).toBe(20)
  expect((await route(`picx://watermark/${'a'.repeat(64)}`))?.status).toBe(404)
  expect((await route('picx://watermark/../l.db'))?.status).toBe(404)
  expect(await route('picx://preview/1')).toBeNull()
})
