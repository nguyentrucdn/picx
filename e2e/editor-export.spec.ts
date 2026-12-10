import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import exifr from 'exifr'
import { mkdtemp, readdir } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import piexif from 'piexifjs'
import { writeFile } from 'fs/promises'
import sharp from 'sharp'
import { DEFAULT_EDITS } from '../src/shared/edits'
import type {} from '../src/preload/index.d'
import { skipWithoutWebGL } from './webgl'

let app: ElectronApplication
let win: Page
let lib: string
let id: number

test.beforeAll(async () => {
  lib = await mkdtemp(join(tmpdir(), 'picx-exp-lib-'))
  const ud = await mkdtemp(join(tmpdir(), 'picx-exp-ud-'))
  // Stored 300×200: top half red, bottom half blue. Orientation 6 displays it 200×300 with
  // the stored top on the right: left half blue, right half red.
  const red = await sharp({ create: { width: 300, height: 100, channels: 3, background: '#ff0000' } }).png().toBuffer()
  const jpeg = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#0000ff' } })
    .composite([{ input: red, top: 0, left: 0 }])
    .jpeg({ quality: 95 })
    .toBuffer()
  const exif = piexif.dump({
    '0th': { [piexif.ImageIFD.Make]: 'Canon', [piexif.ImageIFD.Model]: 'EOS R5', [piexif.ImageIFD.Orientation]: 6 }
  })
  await writeFile(join(lib, 'turned.jpg'), Buffer.from(piexif.insert(exif, jpeg.toString('binary')), 'binary'))
  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0' }
  })
  win = await app.firstWindow()
  await skipWithoutWebGL(win)
  await win.setViewportSize({ width: 1400, height: 860 })
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.getByTestId('status')).toHaveText(/Up to date/, { timeout: 30_000 })
  id = await win.evaluate(() => window.picx.queryMedia({ sort: 'taken_desc' }, 0, 10).then((r) => r[0].id))
  // Saved crop: the right half of the upright photo (the red half).
  const preview = await sharp({ create: { width: 10, height: 30, channels: 3, background: '#ff0000' } }).jpeg().toBuffer()
  await win.evaluate(
    ([i, p, b]) => window.picx.saveEdits(i as number, p as never, new Uint8Array(b as number[])),
    [id, { ...DEFAULT_EDITS, crop: { x: 0.5, y: 0, w: 0.5, h: 1 } }, [...preview]] as const
  )
})

test.afterAll(async () => {
  await app?.close()
})

test('export an orientation-6 JPEG with a crop: upright, cropped, EXIF kept, never overwrites', async () => {
  await expect(win.getByTestId('tile').first().locator('img')).toBeVisible({ timeout: 20_000 }) // thumbnail ready
  await win.getByTestId('tile').first().dblclick()
  await win.getByTestId('edit').click()
  await expect(win.getByTestId('editor-canvas')).toBeVisible()
  for (const name of ['turned-edited.jpg', 'turned-edited-2.jpg']) {
    await win.getByRole('button', { name: 'Export…' }).click()
    await expect(win.getByRole('heading', { name: 'Export photo' })).toBeVisible()
    await win.getByTestId('export-go').click()
    await expect(win.getByTestId('export-done')).toHaveText(`Saved as ${name}`, { timeout: 20_000 })
    await expect(win.getByTestId('export-note')).toHaveCount(0)
    await win.getByRole('button', { name: 'Close' }).click()
  }
  const out = join(lib, 'turned-edited.jpg')
  const m = await sharp(out).metadata()
  expect([m.width, m.height, m.orientation ?? 1]).toEqual([100, 300, 1])
  const { channels } = await sharp(out).stats()
  expect(channels[0].mean).toBeGreaterThan(200) // red half
  expect(channels[2].mean).toBeLessThan(60)
  const e = await exifr.parse(out)
  expect([e.Make, e.Model]).toEqual(['Canon', 'EOS R5'])
  expect((await readdir(lib)).filter((f) => f.endsWith('.picx-tmp'))).toEqual([])
})

test('PNG at a chosen size', async () => {
  await win.getByRole('button', { name: 'Export…' }).click()
  await win.getByTestId('export-format').selectOption('png')
  await win.getByTestId('export-size').selectOption('2048')
  await win.getByTestId('export-go').click()
  await expect(win.getByTestId('export-done')).toHaveText('Saved as turned-edited.png', { timeout: 20_000 })
  await win.getByRole('button', { name: 'Close' }).click()
  const m = await sharp(join(lib, 'turned-edited.png')).metadata()
  expect([m.format, m.width, m.height]).toEqual(['png', 100, 300]) // never upscaled
})

test('a graphics limit smaller than the photo downscales and says so', async () => {
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, file) => {
    const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } })
    void w.loadFile(file)
  }, resolve('out/renderer/pipeline-check.html'))
  const page = await opened
  await page.waitForFunction(() => 'picxRenderFullRes' in window)
  const run = (gpuLimit: number | undefined): Promise<{ width: number; height: number; downscaled: boolean; limit: number }> =>
    page.evaluate(
      ([i, limit]) =>
        (window as unknown as { picxRenderFullRes: (...a: unknown[]) => Promise<{ width: number; height: number; downscaled: boolean; limit: number }> })
          .picxRenderFullRes(i, {}, null, limit),
      [id, gpuLimit] as const
    )
  expect(await run(undefined)).toMatchObject({ width: 200, height: 300, downscaled: false })
  expect(await run(150)).toMatchObject({ width: 100, height: 150, downscaled: true, limit: 150 })
  await page.close()
})

test('a border makes the export bigger, in its colour', async () => {
  await win.getByRole('button', { name: 'Cancel' }).click()
  if (await win.getByRole('button', { name: 'Discard' }).isVisible()) await win.getByRole('button', { name: 'Discard' }).click()
  const preview = [...(await sharp({ create: { width: 10, height: 30, channels: 3, background: '#ff0000' } }).jpeg().toBuffer())]
  await win.evaluate(
    ([i, p, b]) => window.picx.saveEdits(i as number, p as never, new Uint8Array(b as number[])),
    [id, { ...DEFAULT_EDITS, crop: { x: 0.5, y: 0, w: 0.5, h: 1 }, border: { width: 10, color: '#000000' } }, preview] as const
  )
  await win.getByTestId('edit').click()
  await expect(win.getByTestId('editor-canvas')).toBeVisible()
  await win.getByRole('button', { name: 'Export…' }).click()
  await win.getByTestId('export-format').selectOption('png')
  await win.getByTestId('export-go').click()
  await expect(win.getByTestId('export-done')).toHaveText(/Saved as turned-edited-\d\.png|Saved as turned-edited\.png/, { timeout: 20_000 })
  const name = (await win.getByTestId('export-done').textContent())!.replace('Saved as ', '')
  await win.getByRole('button', { name: 'Close' }).click()
  const file = join(lib, name)
  const m = await sharp(file).metadata()
  expect([m.width, m.height]).toEqual([160, 360]) // 100 × 300 and 30 px all round (10 % of 300)
  const part = async (left: number, top: number, size: number) =>
    sharp(await sharp(file).extract({ left, top, width: size, height: size }).toBuffer()).stats()
  const corner = await part(2, 2, 4)
  expect(corner.channels[0].mean).toBeLessThan(20)
  const mid = await part(70, 170, 20)
  expect(mid.channels[0].mean).toBeGreaterThan(200)
})

test('an exact size keeps the shape', async () => {
  await win.getByRole('button', { name: 'Export…' }).click()
  await win.getByTestId('export-format').selectOption('png')
  await win.getByTestId('export-size').selectOption('exact')
  await win.getByLabel('Width').fill('80')
  await expect(win.getByLabel('Height')).toHaveValue('180')
  await win.getByTestId('export-go').click()
  await expect(win.getByTestId('export-done')).toHaveText(/Saved as/, { timeout: 20_000 })
  const name = (await win.getByTestId('export-done').textContent())!.replace('Saved as ', '')
  await win.getByRole('button', { name: 'Close' }).click()
  const m = await sharp(join(lib, name)).metadata()
  expect([m.width, m.height]).toEqual([80, 180])
})
