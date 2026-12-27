import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import { mkdtemp } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import type {} from '../src/preload/index.d'

let app: ElectronApplication
let win: Page
let logo: string

const section = (): ReturnType<Page['locator']> => win.getByTestId('watermarks')
const stored = (): Promise<
  {
    name: string
    kind: string
    place: string
    opacity: number
    size: number
    logo: string | null
  }[]
> => win.evaluate(() => window.picx.listWatermarks())

test.beforeAll(async () => {
  const ud = await mkdtemp(join(tmpdir(), 'picx-wms-ud-'))
  logo = join(await mkdtemp(join(tmpdir(), 'picx-wms-logo-')), 'logo.png')
  await sharp({ create: { width: 200, height: 80, channels: 4, background: '#ff000080' } })
    .png()
    .toFile(logo)
  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0' }
  })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1400, height: 860 })
  const lib = await mkdtemp(join(tmpdir(), 'picx-wms-lib-'))
  await sharp({ create: { width: 64, height: 48, channels: 3, background: '#468' } })
    .jpeg()
    .toFile(join(lib, 'a.jpg'))
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.getByTestId('tile')).toHaveCount(1, { timeout: 30_000 })
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (() => Promise.resolve({ canceled: false, filePaths: [path] })) as never
  }, logo)
  await win.getByRole('button', { name: /Settings/ }).click()
  await expect(win.getByRole('heading', { name: 'Watermarks' })).toBeVisible()
})

test.afterAll(async () => {
  await app?.close()
})

test('add, edit and delete a text watermark', async () => {
  await section().getByRole('button', { name: 'Add watermark' }).click()
  await section().getByLabel('Name').fill('Proof')
  await section().getByLabel('Text', { exact: true }).fill('PROOF')
  await section().getByLabel('Place').selectOption('centre')
  await expect(section().getByTestId('watermark-preview').first()).toBeVisible()
  await section().getByRole('button', { name: 'Save' }).click()
  await expect(section().getByTestId('watermark-row')).toHaveText(['Proof · Text'])
  expect(await stored()).toMatchObject([
    { name: 'Proof', kind: 'text', place: 'centre', opacity: 60 }
  ])

  await section().getByRole('button', { name: 'Edit Proof' }).click()
  await section().getByLabel('Opacity').fill('30')
  await section().getByRole('button', { name: 'Save' }).click()
  await expect.poll(async () => (await stored())[0]?.opacity).toBe(30)

  await section().getByRole('button', { name: 'Delete Proof' }).click()
  await win.getByTestId('confirm-ok').click()
  await expect(section().getByTestId('watermark-row')).toHaveCount(0)
  expect(await stored()).toEqual([])
})

test('a logo watermark', async () => {
  await section().getByRole('button', { name: 'Add watermark' }).click()
  await section().getByLabel('Name').fill('Logo')
  await section().getByLabel('Kind').selectOption('logo')
  await section().getByRole('button', { name: 'Choose logo…' }).click()
  await expect(section().getByTestId('watermark-logo-chosen')).toBeVisible()
  await expect(section().getByTestId('watermark-preview').first()).toBeVisible()
  await section().getByRole('button', { name: 'Save' }).click()
  await expect(section().getByTestId('watermark-row')).toHaveText(['Logo · Logo'])
  const [w] = await stored()
  expect(w.logo).toMatch(/^[0-9a-f]{64}$/)
  expect(
    await win.evaluate((h) => fetch(`picx://watermark/${h}`).then((r) => r.status), w.logo)
  ).toBe(200)
})

test('a name is used once', async () => {
  await section().getByRole('button', { name: 'Add watermark' }).click()
  await section().getByLabel('Name').fill('logo')
  await section().getByRole('button', { name: 'Save' }).click()
  await expect(section()).toContainText('There is already a watermark called logo.')
  expect(await stored()).toHaveLength(1)
  await section().getByRole('button', { name: 'Cancel' }).click()
})

test('a watermark needs a name', async () => {
  await section().getByRole('button', { name: 'Add watermark' }).click()
  await section().getByRole('button', { name: 'Save' }).click()
  await expect(section()).toContainText('Give it a name.')
  await section().getByRole('button', { name: 'Cancel' }).click()
})

test('while a watermark is being written, the others can’t be edited or deleted', async () => {
  await section().getByRole('button', { name: 'Add watermark' }).click()
  await section().getByLabel('Name').fill('Draft')
  await expect(section().getByRole('button', { name: 'Delete Logo' })).toHaveCount(0)
  await expect(section().getByRole('button', { name: 'Edit Logo' })).toHaveCount(0)
  await section().getByRole('button', { name: 'Cancel' }).click()
  await expect(section().getByRole('button', { name: 'Delete Logo' })).toBeVisible()
})

test('numbers can be cleared and typed', async () => {
  await section().getByRole('button', { name: 'Edit Logo' }).click()
  const size = section().getByLabel('Size (% of the width)')
  await size.fill('')
  await size.pressSequentially('35')
  await expect(size).toHaveValue('35')
  await section().getByRole('button', { name: 'Save' }).click()
  await expect.poll(async () => (await stored())[0]?.size).toBe(35)
})
