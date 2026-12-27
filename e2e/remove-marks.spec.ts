import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import { mkdtemp, utimes } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import type {} from '../src/preload/index.d'
import { fakeModels } from './fakeModels'
import { skipWithoutWebGL } from './webgl'

// The fake text model finds text where a photo is bright: each photo is dark, with white "text" where it has some.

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
type Erasure = { id: string; strokes: { pts: [number, number][]; r: number }[] }
const erasures = async (n: string): Promise<Erasure[] | null> =>
  win.evaluate(
    (id) => window.picx.getEdits(id).then((e) => (e ? (e.params.erasures as Erasure[]) : null)),
    await idOf(n)
  )
const select = async (...names: string[]): Promise<void> => {
  await tile(names[0]).click()
  for (const n of names.slice(1)) await tile(n).click({ modifiers: ['ControlOrMeta'] })
}
const view = (): ReturnType<Page['locator']> => win.getByTestId('remove-marks')
const open = async (...names: string[]): Promise<void> => {
  await select(...names)
  await win.getByLabel('More', { exact: true }).last().click()
  await win
    .locator('.menu')
    .getByRole('button', { name: 'Remove text and logos…', exact: true })
    .click()
  await expect(view()).toBeVisible()
}
const count = (): ReturnType<Page['locator']> => view().getByTestId('marks-count')

/** A dark photo with white boxes at these places (px). */
async function photo(
  file: string,
  w: number,
  h: number,
  boxes: [number, number, number, number][]
): Promise<void> {
  const white = await Promise.all(
    boxes.map(async ([l, t, bw, bh]) => ({
      input: await sharp({ create: { width: bw, height: bh, channels: 3, background: '#ffffff' } })
        .png()
        .toBuffer(),
      left: l,
      top: t
    }))
  )
  await sharp({ create: { width: w, height: h, channels: 3, background: '#202020' } })
    .composite(white)
    .png()
    .toFile(file)
}

test.beforeAll(async () => {
  const models = await fakeModels(['text', 'erase'])
  stop = models.close
  const lib = await mkdtemp(join(tmpdir(), 'picx-marks-lib-'))
  const ud = await mkdtemp(join(tmpdir(), 'picx-marks-ud-'))
  await photo(join(lib, 'stamp.png'), 400, 300, [[290, 260, 90, 20]]) // a date stamp, bottom right
  await photo(join(lib, 'middle.png'), 400, 300, [[160, 140, 80, 20]]) // a sign in the middle
  await photo(join(lib, 'caption.png'), 400, 300, [
    [40, 240, 200, 16],
    [40, 262, 200, 16]
  ]) // two lines of a caption
  await photo(join(lib, 'plain.png'), 400, 300, [])
  await photo(join(lib, 'tall.png'), 300, 400, [])
  for (const [i, n] of [
    'stamp.png',
    'middle.png',
    'plain.png',
    'tall.png',
    'caption.png'
  ].entries()) {
    const d = new Date(2026, 5, 1, 9, i)
    await utimes(join(lib, n), d, d)
  }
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
  await expect(win.locator('[data-testid="tile"] img')).toHaveCount(5, { timeout: 30_000 })
})
test.afterAll(async () => {
  await app?.close()
  stop?.()
})

test('find text: models downloaded first, then review and erase', async () => {
  await open('stamp.png', 'plain.png')
  await view().getByTestId('marks-download-text').click()
  await view().getByTestId('marks-download-erase').click()
  await expect(count()).toHaveText('1 area on 1 photo will be erased', { timeout: 30_000 })
  await expect(view().getByTestId('marks-photo').filter({ hasText: 'Nothing found' })).toHaveCount(
    1
  )
  await view().getByRole('button', { name: 'Erase', exact: true }).click()
  await expect(view()).toBeHidden({ timeout: 30_000 })
  await expect(win.getByText('1 photo changed.', { exact: true })).toBeVisible()
  const [e] = (await erasures('stamp.png'))!
  // every stroke lies on the stamp (290–380 × 260–280 of 400 × 300), give or take its growing
  for (const s of e.strokes)
    for (const [x, y] of s.pts) {
      expect(x * 400).toBeGreaterThan(270)
      expect(y * 300).toBeGreaterThan(240)
    }
  expect(await erasures('plain.png')).toBeNull()
})

test('untick an area', async () => {
  await open('stamp.png')
  await expect(count()).toHaveText('1 area on 1 photo will be erased', { timeout: 30_000 })
  await view().getByTestId('mark-area').first().click()
  await expect(count()).toHaveText('0 areas on 0 photos will be erased')
  await expect(view().getByRole('button', { name: 'Erase', exact: true })).toBeDisabled()
  await view().getByRole('button', { name: 'Cancel' }).click()
  await expect(view()).toBeHidden()
})

test('only near the edges leaves the sign in the middle', async () => {
  await open('stamp.png', 'middle.png')
  await expect(count()).toHaveText('2 areas on 2 photos will be erased', { timeout: 30_000 })
  await view().getByLabel('Only near the edges').check()
  await expect(count()).toHaveText('1 area on 1 photo will be erased')
  await view().getByRole('button', { name: 'Cancel' }).click()
})

test('same spot on photos of other shapes', async () => {
  await open('plain.png', 'tall.png')
  await view().getByRole('tab', { name: 'Same spot' }).click()
  const large = view().getByTestId('marks-large')
  const b = (await large.boundingBox())!
  await win.mouse.move(b.x + b.width * 0.8, b.y + b.height * 0.85)
  await win.mouse.down()
  await win.mouse.move(b.x + b.width * 0.95, b.y + b.height * 0.95, { steps: 5 })
  await win.mouse.up()
  await expect(count()).toHaveText('2 areas on 2 photos will be erased')
  await view().getByRole('button', { name: 'Erase', exact: true }).click()
  await expect(view()).toBeHidden({ timeout: 30_000 })
  await expect(win.getByText('2 photos changed.', { exact: true })).toBeVisible({ timeout: 30_000 })
  for (const n of ['plain.png', 'tall.png']) {
    const [e] = (await erasures(n))!
    for (const s of e.strokes) for (const [x, y] of s.pts) expect(x > 0.5 && y > 0.5).toBe(true)
  }
})

test('undo removes the erasures', async () => {
  await select('tall.png')
  await win.getByLabel('More', { exact: true }).last().click()
  await win
    .locator('.menu')
    .getByRole('button', { name: 'Undo Remove text and logos (2 photos)', exact: true })
    .click()
  await expect.poll(() => erasures('tall.png')).toBeNull()
  expect(await erasures('plain.png')).toBeNull()
})

test('a caption’s lines are erased together', async () => {
  await open('caption.png')
  await expect(count()).toHaveText('2 areas on 1 photo will be erased', { timeout: 30_000 })
  await view().getByRole('button', { name: 'Erase', exact: true }).click()
  await expect(win.getByText('1 photo changed.', { exact: true })).toBeVisible({ timeout: 30_000 })
  expect(await erasures('caption.png')).toHaveLength(1)
})
