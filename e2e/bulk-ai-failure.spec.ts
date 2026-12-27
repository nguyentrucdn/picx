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
import { fakeModels } from './fakeModels'
import { skipWithoutWebGL } from './webgl'

// When the AI engine fails on a photo, bulk changes say so: nothing is saved as "changed" and nothing is kept to undo.

let app: ElectronApplication
let win: Page
let stop: () => void

const tile = (n: string): ReturnType<Page['locator']> =>
  win.locator(`[data-testid="tile"][title="${n}"]`)
const idOf = (n: string): Promise<number> =>
  win.evaluate(
    (nm) =>
      window.picx
        .queryMedia({ sort: 'taken_asc', text: nm }, 0, 9)
        .then((r) => r.find((m) => m.name === nm)!.id),
    n
  )
const more = async (label: string): Promise<void> => {
  await win.getByLabel('More', { exact: true }).last().click()
  await win.locator('.menu').getByRole('button', { name: label, exact: true }).click()
}

test.beforeAll(async () => {
  const models = await fakeModels(['colorize', 'text', 'erase'], ['colorize', 'text'])
  stop = models.close
  const lib = await mkdtemp(join(tmpdir(), 'picx-aifail-lib-'))
  const ud = await mkdtemp(join(tmpdir(), 'picx-aifail-ud-'))
  await sharp({
    create: { width: 160, height: 120, channels: 3, background: { r: 128, g: 128, b: 128 } }
  })
    .png()
    .toFile(join(lib, 'grey.png'))
  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: {
      ...process.env,
      PICX_USER_DATA: ud,
      PICX_AUTO_ANALYSIS: '0',
      PICX_AUTO_TEXT: '0',
      ...models.env
    }
  })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1400, height: 900 })
  await skipWithoutWebGL(win)
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.locator('[data-testid="tile"] img')).toHaveCount(1, { timeout: 30_000 })
})
test.afterAll(async () => {
  await app?.close()
  stop?.()
})

test('a fix the engine fails on is reported, not saved, and not kept to undo', async () => {
  await tile('grey.png').click()
  await more('Auto-enhance…')
  const d = win.getByTestId('enhance-dialog')
  await d.getByLabel('Light and colour').setChecked(false)
  await d.getByLabel('Colourise').setChecked(true)
  await d.getByTestId('enhance-download-colour').click()
  await d.getByRole('button', { name: 'Start' }).click()
  await expect(d).toContainText('1 photo couldn’t be changed.', { timeout: 60_000 })
  await expect(d).toContainText('0 photos changed.')
  await d.getByRole('button', { name: 'Close' }).click()
  expect(await win.evaluate((id) => window.picx.getEdits(id), await idOf('grey.png'))).toBeNull()
  expect(await win.evaluate(() => window.picx.getBulkRun())).toBeNull()
})

test('a photo the text reader fails on says so, not "Nothing found"', async () => {
  await tile('grey.png').click()
  await more('Remove text and logos…')
  const v = win.getByTestId('remove-marks')
  await v.getByTestId('marks-download-text').click()
  await expect(v.getByTestId('marks-photo')).toContainText('Couldn’t read this photo', {
    timeout: 30_000
  })
  await expect(v.getByTestId('marks-photo')).not.toContainText('Nothing found')
  await v.getByRole('button', { name: 'Cancel' }).click()
})
