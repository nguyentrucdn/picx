import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp, readdir } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import { DEFAULT_WATERMARK } from '../src/shared/types'
import type {} from '../src/preload/index.d'
import { skipWithoutWebGL } from './webgl'

let app: ElectronApplication
let win: Page
let lib: string

test.beforeAll(async () => {
  lib = await mkdtemp(join(tmpdir(), 'picx-wm-lib-'))
  const ud = await mkdtemp(join(tmpdir(), 'picx-wm-ud-'))
  await sharp({ create: { width: 400, height: 300, channels: 3, background: '#808080' } }).jpeg({ quality: 95 }).toFile(join(lib, 'grey.jpg'))
  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0' }
  })
  win = await app.firstWindow()
  await skipWithoutWebGL(win)
  await win.setViewportSize({ width: 1400, height: 860 })
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.getByTestId('status')).toHaveText(/Up to date/, { timeout: 30_000 })
  await win.evaluate(
    (wm) => window.picx.saveWatermarks([wm as never]),
    { ...DEFAULT_WATERMARK, name: 'Me', text: 'ME', size: 40, opacity: 100 }
  )
  await expect(win.getByTestId('tile').first().locator('img')).toBeVisible({ timeout: 20_000 })
  await win.getByTestId('tile').first().dblclick()
  await win.getByTestId('edit').click()
  await expect(win.getByTestId('editor-canvas')).toBeVisible()
})

test.afterAll(async () => {
  await app?.close()
})

const exportPng = async (watermark: string): Promise<string> => {
  const before = new Set(await readdir(lib))
  await win.getByRole('button', { name: 'Export…' }).click()
  await win.getByTestId('export-watermark').selectOption(watermark)
  await win.getByTestId('export-format').selectOption('png')
  await win.getByTestId('export-go').click()
  await expect(win.getByTestId('export-done')).toBeVisible({ timeout: 20_000 })
  const made = (await readdir(lib)).filter((f) => !before.has(f))
  expect(made).toHaveLength(1)
  return join(lib, made[0])
}
const region = async (file: string, left: number, top: number): Promise<{ maxRed: number; min: number; max: number }> => {
  const cut = await sharp(file).extract({ left, top, width: 160, height: 60 }).png().toBuffer()
  const channels = (await sharp(cut).stats()).channels.slice(0, 3) // stats() of a pipeline ignores extract; no alpha
  return { maxRed: channels[0].max, min: Math.min(...channels.map((c) => c.min)), max: Math.max(...channels.map((c) => c.max)) }
}

test('a white text watermark lands in the bottom-right corner', async () => {
  const file = await exportPng('Me')
  expect((await region(file, 240, 230)).maxRed).toBeGreaterThan(230)
  const tl = await region(file, 0, 0)
  expect(tl.min).toBeGreaterThanOrEqual(110)
  expect(tl.max).toBeLessThanOrEqual(150)
  await win.getByRole('button', { name: 'Close' }).click()
})

test('the choice is remembered', async () => {
  await win.getByRole('button', { name: 'Export…' }).click()
  await expect(win.getByTestId('export-watermark')).toHaveValue('Me')
  await win.getByTestId('export-dialog').getByRole('button', { name: 'Cancel' }).click()
})

test('no watermark leaves the photo clean', async () => {
  const file = await exportPng('')
  expect((await region(file, 240, 230)).maxRed).toBeLessThanOrEqual(150)
  await win.getByRole('button', { name: 'Close' }).click()
})

test('a missing logo exports without the mark and says so', async () => {
  await win.evaluate(
    (wm) => window.picx.saveWatermarks([wm as never]),
    { ...DEFAULT_WATERMARK, name: 'Logo', kind: 'logo', logo: 'a'.repeat(64) }
  )
  await exportPng('Logo')
  await expect(win.getByTestId('export-note')).toContainText('without its watermark')
  await win.getByRole('button', { name: 'Close' }).click()
})
