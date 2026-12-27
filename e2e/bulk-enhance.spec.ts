import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import { copyFile, mkdtemp } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import { DEFAULT_EDITS } from '../src/shared/edits'
import type {} from '../src/preload/index.d'
import { fakeModels } from './fakeModels'
import { skipWithoutWebGL } from './webgl'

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
const edits = async (n: string): Promise<Record<string, unknown> | null> =>
  win.evaluate(
    (id) =>
      window.picx
        .getEdits(id)
        .then((e) => (e?.params as unknown as Record<string, unknown>) ?? null),
    await idOf(n)
  )
const select = async (...names: string[]): Promise<void> => {
  await tile(names[0]).click()
  for (const n of names.slice(1)) await tile(n).click({ modifiers: ['ControlOrMeta'] })
}
const dialog = (): ReturnType<Page['locator']> => win.getByTestId('enhance-dialog')
/** Open Auto-enhance… with only these fixes ticked. */
const enhance = async (...fixes: string[]): Promise<void> => {
  await win.getByLabel('More', { exact: true }).last().click()
  await win.locator('.menu').getByRole('button', { name: 'Auto-enhance…', exact: true }).click()
  for (const f of ['Light and colour', 'Fix shake', 'Restore faces', 'Clear haze', 'Colourise'])
    await dialog().getByLabel(f).setChecked(fixes.includes(f))
}

test.beforeAll(async () => {
  const models = await fakeModels(['colorize', 'deblur', 'restore', 'depth'])
  stop = models.close
  const lib = await mkdtemp(join(tmpdir(), 'picx-enh-lib-'))
  const ud = await mkdtemp(join(tmpdir(), 'picx-enh-ud-'))
  await sharp({
    create: { width: 160, height: 120, channels: 3, background: { r: 128, g: 128, b: 128 } }
  })
    .png()
    .toFile(join(lib, 'grey.png'))
  await sharp({
    create: { width: 160, height: 120, channels: 3, background: { r: 200, g: 40, b: 40 } }
  })
    .png()
    .toFile(join(lib, 'red.png'))
  await copyFile(resolve('engine/tests/fixtures/face.jpg'), join(lib, 'face.jpg')) // NASA, public domain
  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0', ...models.env }
  })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1400, height: 900 })
  await skipWithoutWebGL(win)
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.locator('[data-testid="tile"] img')).toHaveCount(3, { timeout: 30_000 })
})
test.afterAll(async () => {
  await app?.close()
  stop?.()
})

test('colourise only the black-and-white photo; its model is downloaded first', async () => {
  await select('grey.png', 'red.png')
  await enhance('Colourise')
  const go = dialog().getByRole('button', { name: 'Start' })
  await expect(go).toBeDisabled()
  await dialog().getByTestId('enhance-download-colour').click()
  await expect(go).toBeEnabled({ timeout: 20_000 })
  await go.click()
  await expect(dialog()).toContainText('1 photo changed.', { timeout: 60_000 })
  await expect(dialog()).toContainText('Colourise skipped on 1 colour photo.')
  expect(await edits('grey.png')).toMatchObject({ colorize: 100 })
  expect(await edits('red.png')).toBeNull()
  await dialog().getByRole('button', { name: 'Close' }).click()
})

test('restore faces only where there are faces', async () => {
  await select('face.jpg', 'red.png')
  await enhance('Restore faces')
  await dialog().getByTestId('enhance-download-faces').click()
  await dialog().getByRole('button', { name: 'Start' }).click()
  await expect(dialog()).toContainText('Restore faces skipped on 1 photo without faces.', {
    timeout: 60_000
  })
  expect(await edits('face.jpg')).toMatchObject({ restore: 70 })
  expect(await edits('red.png')).toBeNull()
  await dialog().getByRole('button', { name: 'Close' }).click()
})

test('other edits stay, and undo puts them back', async () => {
  const id = await idOf('red.png')
  const preview = [
    ...(await sharp({ create: { width: 10, height: 10, channels: 3, background: '#c82828' } })
      .jpeg()
      .toBuffer())
  ]
  await win.evaluate(
    ([i, p, b]) => window.picx.saveEdits(i as number, p as never, new Uint8Array(b as number[])),
    [id, { ...DEFAULT_EDITS, exposure: 0.5 }, preview] as const
  )
  await select('red.png')
  await enhance('Fix shake')
  await dialog().getByTestId('enhance-download-shake').click()
  await dialog().getByRole('button', { name: 'Start' }).click()
  await expect(dialog()).toContainText('1 photo changed.', { timeout: 60_000 })
  await dialog().getByRole('button', { name: 'Close' }).click()
  expect(await edits('red.png')).toMatchObject({ deblur: 60, exposure: 0.5 })
  await win.getByLabel('More', { exact: true }).last().click()
  await win
    .locator('.menu')
    .getByRole('button', { name: 'Undo Auto-enhance (1 photo)', exact: true })
    .click()
  await expect.poll(async () => (await edits('red.png'))?.deblur).toBe(0)
  expect(await edits('red.png')).toMatchObject({ exposure: 0.5 })
})
