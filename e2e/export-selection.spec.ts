import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import { copyFile, mkdir, mkdtemp, readdir, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import { DEFAULT_EDITS } from '../src/shared/edits'
import { DEFAULT_WATERMARK } from '../src/shared/types'
import type {} from '../src/preload/index.d'
import { skipWithoutWebGL } from './webgl'

let app: ElectronApplication
let win: Page
let lib: string
let out: string

const tile = (n: string): ReturnType<Page['locator']> =>
  win.locator(`[data-testid="tile"][title="${n}"]`)
const choose = async (label: string): Promise<void> => {
  await win.getByLabel('More', { exact: true }).last().click()
  await win.locator('.menu').getByText(label, { exact: true }).click()
}
const idOf = (n: string): Promise<number> =>
  win.evaluate(
    (name) =>
      window.picx
        .queryMedia({ sort: 'taken_desc' }, 0, 50)
        .then((l) => l.find((m) => m.name === name)!.id),
    n
  )
/** Select every photo and the video. */
const selectAll = async (): Promise<void> => {
  await tile('x.jpg').nth(0).click()
  await tile('x.jpg')
    .nth(1)
    .click({ modifiers: ['ControlOrMeta'] })
  await tile('y.jpg').click({ modifiers: ['ControlOrMeta'] })
  await tile('v.webm').click({ modifiers: ['ControlOrMeta'] })
}
const exported = async (): Promise<string[]> => (await readdir(out)).sort()

test.beforeAll(async () => {
  lib = await mkdtemp(join(tmpdir(), 'picx-xsel-lib-'))
  out = await mkdtemp(join(tmpdir(), 'picx-xsel-out-'))
  const ud = await mkdtemp(join(tmpdir(), 'picx-xsel-ud-'))
  for (const [dir, name, colour] of [
    ['a', 'x.jpg', '#ff0000'],
    ['b', 'x.jpg', '#00ff00'],
    ['c', 'y.jpg', '#0000ff']
  ]) {
    await mkdir(join(lib, dir))
    await sharp({ create: { width: 3000, height: 2000, channels: 3, background: colour } })
      .jpeg()
      .toFile(join(lib, dir, name))
  }
  await copyFile(resolve('e2e/fixtures/clip.webm'), join(lib, 'v.webm'))
  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0' }
  })
  win = await app.firstWindow()
  await skipWithoutWebGL(win)
  await win.setViewportSize({ width: 1400, height: 860 })
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.getByTestId('status')).toHaveText(/Up to date/, { timeout: 30_000 })
  for (const n of ['x.jpg', 'y.jpg'])
    await expect(tile(n).first().locator('img')).toBeVisible({ timeout: 20_000 })
  await expect(tile('v.webm')).toBeVisible({ timeout: 20_000 })
  // y.jpg: its left half
  const preview = [
    ...(await sharp({ create: { width: 10, height: 10, channels: 3, background: '#0000ff' } })
      .jpeg()
      .toBuffer())
  ]
  await win.evaluate(
    ([i, p, b]) => window.picx.saveEdits(i as number, p as never, new Uint8Array(b as number[])),
    [
      await idOf('y.jpg'),
      { ...DEFAULT_EDITS, crop: { x: 0, y: 0, w: 0.5, h: 1 } },
      preview
    ] as const
  )
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (() => Promise.resolve({ canceled: false, filePaths: [path] })) as never
  }, out)
})

test.afterAll(async () => {
  await app?.close()
})

test.beforeEach(async () => {
  await rm(out, { recursive: true, force: true })
  await mkdir(out)
})

const startExport = async (): Promise<void> => {
  await selectAll()
  await choose('Export…')
  await expect(win.getByRole('heading', { name: 'Export 3 photos' })).toBeVisible()
  await expect(win.getByTestId('export-dialog')).toContainText('1 video is left out')
  await win.getByTestId('export-dialog').getByRole('button', { name: 'Choose…' }).click()
  await expect(win.getByTestId('export-dialog')).toContainText(out.split(/[\\/]/).pop()!)
}

test('exports the photos of a selection into a chosen folder, each with its own edits', async () => {
  await startExport()
  await win.getByTestId('export-go').click()
  await expect(win.getByTestId('export-done')).toHaveText('3 photos exported', { timeout: 60_000 })
  expect(await exported()).toEqual(['x-edited-2.jpg', 'x-edited.jpg', 'y-edited.jpg'])
  expect((await sharp(join(out, 'y-edited.jpg')).metadata()).width).toBe(1500)
  expect((await sharp(join(out, 'x-edited.jpg')).metadata()).width).toBe(3000)
  await win.getByRole('button', { name: 'Close' }).click()
})

test('a chosen size applies to every photo', async () => {
  await startExport()
  await win.getByTestId('export-size').selectOption('1600')
  await win.getByTestId('export-go').click()
  await expect(win.getByTestId('export-done')).toHaveText('3 photos exported', { timeout: 60_000 })
  for (const f of await exported()) {
    const m = await sharp(join(out, f)).metadata()
    expect(Math.max(m.width!, m.height!)).toBe(1600)
  }
  await win.getByRole('button', { name: 'Close' }).click()
})

test('stop after the current photo', async () => {
  await startExport()
  await win.getByTestId('export-format').selectOption('png')
  await win.getByTestId('export-go').click()
  await expect(win.getByTestId('batch-progress')).toBeVisible()
  await win.getByTestId('export-dialog').getByRole('button', { name: 'Stop' }).click()
  await expect(win.getByTestId('export-done')).toBeVisible({ timeout: 60_000 })
  expect((await exported()).length).toBeLessThan(3)
  await win.getByRole('button', { name: 'Close' }).click()
})

test('a missing logo is counted, the rest go on', async () => {
  await win.evaluate((wm) => window.picx.saveWatermarks([wm as never]), {
    ...DEFAULT_WATERMARK,
    name: 'Logo',
    kind: 'logo',
    logo: 'a'.repeat(64)
  })
  await startExport()
  await win.getByTestId('export-watermark').selectOption('Logo')
  await win.getByTestId('export-go').click()
  await expect(win.getByTestId('export-done')).toHaveText('3 photos exported', { timeout: 60_000 })
  await expect(win.getByTestId('export-note')).toHaveText(
    '3 photos were exported without their watermark (logo missing).'
  )
  expect(await exported()).toHaveLength(3)
  await win.getByRole('button', { name: 'Close' }).click()
})

test('only videos: no dialog', async () => {
  await tile('v.webm').click()
  await choose('Export…')
  await expect(win.getByText('Only photos can be exported this way.')).toBeVisible()
  await expect(win.getByTestId('export-dialog')).toHaveCount(0)
})

test('one photo from a selection: exact width, no wrong height', async () => {
  await tile('y.jpg').click()
  await choose('Export…')
  await expect(win.getByRole('heading', { name: 'Export photo' })).toBeVisible()
  await win.getByTestId('export-dialog').getByRole('button', { name: 'Choose…' }).click()
  await win.getByTestId('export-size').selectOption('exact')
  await expect(win.getByTestId('export-dialog').getByLabel('Height')).toHaveCount(0)
  await expect(win.getByTestId('export-dialog')).toContainText('the height follows')
  await win.getByTestId('export-dialog').getByLabel('Width').fill('750')
  await win.getByTestId('export-go').click()
  await expect(win.getByTestId('export-done')).toHaveText('Saved as y-edited.jpg', {
    timeout: 60_000
  })
  const m = await sharp(join(out, 'y-edited.jpg')).metadata()
  expect([m.width, m.height]).toEqual([750, 1000])
  await win.getByRole('button', { name: 'Close' }).click()
})
