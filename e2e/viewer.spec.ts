import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdir, mkdtemp, readdir, utimes } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import type {} from '../src/preload/index.d'
import { skipWithoutWebGL } from './webgl'

let app: ElectronApplication
let win: Page
let trash: string

const name = () => win.locator('.viewer-bar .name')
const tile = (n: string) => win.locator(`[data-testid="tile"][title="${n}"]`)
const idOf = (n: string): Promise<number> =>
  win.evaluate((nm) => window.picx.queryMedia({ sort: 'taken_asc', text: nm }, 0, 5).then((r) => r.find((m) => m.name === nm)!.id), n)

async function open(n: string): Promise<void> {
  await win.locator('.sidebar').getByText('Library').click()
  await tile(n).dblclick()
  await expect(name()).toHaveText(n)
}

test.beforeAll(async () => {
  const lib = await mkdtemp(join(tmpdir(), 'picx-vw-lib-'))
  trash = await mkdtemp(join(tmpdir(), 'picx-vw-trash-'))
  const ud = await mkdtemp(join(tmpdir(), 'picx-vw-ud-'))
  await mkdir(join(lib, 'trip'))
  await mkdir(join(lib, 'other'))
  const t0 = new Date(2026, 5, 1, 9).getTime()
  const files: [string, number, number, number][] = [
    ['trip/t1.jpg', 3000, 2000, 1],
    ['trip/t2.jpg', 600, 400, 2],
    ['trip/t3.jpg', 600, 400, 3],
    ['trip/t4.jpg', 600, 400, 4],
    ['other/o1.jpg', 600, 400, 5]
  ]
  for (const [f, w, h, i] of files) {
    await sharp({ create: { width: w, height: h, channels: 3, background: { r: 40 * i, g: 90, b: 120 } } }).jpeg().toFile(join(lib, f))
    const d = new Date(t0 + i * 60_000)
    await utimes(join(lib, f), d, d)
  }
  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0', PICX_TEST_TRASH_DIR: trash }
  })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1400, height: 860 })
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.getByTestId('status')).toHaveText(/Up to date/, { timeout: 30_000 })
  await expect(win.getByTestId('tile')).toHaveCount(5)
  await expect(win.getByTestId('tile').locator('img')).toHaveCount(5, { timeout: 20_000 })
})

test.afterAll(async () => {
  await app?.close()
})

test('the strip lists the photo’s folder, click jumps, arrows follow the folder', async () => {
  await open('t2.jpg')
  const items = win.getByTestId('strip-item')
  await expect(items).toHaveCount(4)
  await expect(win.locator('[data-testid="strip-item"].current')).toHaveAttribute('title', 't2.jpg')
  await items.nth(2).click()
  await expect(name()).toHaveText('t3.jpg')
  await win.keyboard.press('ArrowRight')
  await expect(name()).toHaveText('t4.jpg')
  await win.keyboard.press('ArrowRight') // end of the folder: stays
  await expect(name()).toHaveText('t4.jpg')
  await win.keyboard.press('ArrowLeft')
  await win.keyboard.press('ArrowLeft')
  await win.keyboard.press('ArrowLeft')
  await expect(name()).toHaveText('t1.jpg')
  await expect(win.locator('.viewer-bar .pos')).toHaveText('1 / 4')
  await win.keyboard.press('Escape')
})

test('the strip docks on any side, collapses with S, and remembers', async () => {
  await open('t1.jpg')
  await expect(win.locator('.viewer-main')).toHaveClass(/dock-bottom/)
  await win.getByTestId('strip-menu').click()
  await win.getByRole('button', { name: 'Dock left' }).click()
  await expect(win.locator('.viewer-main')).toHaveClass(/dock-left/)
  await win.keyboard.press('Escape')
  await open('t3.jpg')
  await expect(win.locator('.viewer-main')).toHaveClass(/dock-left/)
  await win.getByTestId('strip-menu').click()
  await win.getByRole('button', { name: 'Dock top' }).click()
  await expect(win.locator('.viewer-main')).toHaveClass(/dock-top/)
  await win.keyboard.press('s')
  await expect(win.getByTestId('strip-item')).toHaveCount(0)
  await expect(win.getByTestId('strip-toggle')).toBeVisible()
  await win.keyboard.press('Escape')
  await open('t3.jpg')
  await expect(win.getByTestId('strip-item')).toHaveCount(0)
  await win.getByTestId('strip-toggle').click()
  await expect(win.getByTestId('strip-item')).toHaveCount(4)
  await win.getByTestId('strip-menu').click()
  await win.getByRole('button', { name: 'Dock bottom' }).click()
  await win.keyboard.press('Escape')
})

test('zoom: Z toggles fit and 100 %, + and − step', async () => {
  await open('t1.jpg') // 3000 px wide: fit is below 100 %
  const readout = win.getByTestId('zoom-readout')
  await expect(win.getByTestId('strip-item')).toHaveCount(4) // the strip takes space: fit size settles after it shows
  await expect(readout).toHaveText(/^\d+%$/)
  // the photo resizes a frame after the strip appears: wait until the fit reading is steady
  let prev = ''
  await expect.poll(async () => {
    const cur = await readout.innerText()
    const steady = cur === prev
    prev = cur
    return steady
  }, { intervals: [200] }).toBe(true)
  const fit = Number((await readout.innerText()).replace('%', ''))
  expect(fit).toBeLessThan(100)
  await win.keyboard.press('z')
  await expect(readout).toHaveText('100%')
  await win.keyboard.press('z')
  await expect(readout).toHaveText(`${fit}%`)
  await win.getByRole('button', { name: 'Zoom in' }).click()
  await expect.poll(async () => Number((await readout.innerText()).replace('%', ''))).toBeGreaterThan(fit)
  await win.keyboard.press('-')
  await win.keyboard.press('-')
  await expect(readout).toHaveText(`${fit}%`) // never below fit
  await win.keyboard.press('Escape')
})

test('rotate and flip are saved as edits; the thumbnail turns', async () => {
  await skipWithoutWebGL(win)
  await open('t2.jpg')
  const id = await idOf('t2.jpg')
  await win.keyboard.press(']')
  await expect.poll(() => win.evaluate((i) => window.picx.getEdits(i).then((e) => e?.params.rotate90 ?? 0), id)).toBe(1)
  // the edit is saved before its thumbnail is written
  await expect.poll(() => win.evaluate((i) => window.picx.getEdits(i).then((e) => e?.derivativesReady), id)).toBe(true)
  const dims = await win.evaluate(async (i) => {
    const e = await window.picx.getEdits(i)
    const img = new Image()
    img.src = `picx://thumb/${i}?v=${e!.version}`
    await img.decode()
    return [img.naturalWidth, img.naturalHeight]
  }, id)
  expect(dims[1]).toBeGreaterThan(dims[0])
  await win.keyboard.press('[')
  await expect.poll(() => win.evaluate((i) => window.picx.getEdits(i), id)).toBeNull()
  await win.getByRole('button', { name: 'Flip horizontal' }).click()
  await expect.poll(() => win.evaluate((i) => window.picx.getEdits(i).then((e) => e?.params.flipH ?? false), id)).toBe(true)
  await win.getByRole('button', { name: 'Flip horizontal' }).click()
  await expect.poll(() => win.evaluate((i) => window.picx.getEdits(i), id)).toBeNull()
  await win.keyboard.press('Escape')
})

test('slideshow advances through the folder; Esc stops it and keeps the viewer open', async () => {
  await open('t1.jpg')
  await win.getByRole('button', { name: 'Slideshow' }).click()
  await expect(name()).toHaveText('t2.jpg', { timeout: 5_000 })
  await win.keyboard.press('Escape')
  await expect(win.getByTestId('viewer')).toBeVisible()
  const now = await name().innerText()
  await win.waitForTimeout(3_500)
  await expect(name()).toHaveText(now)
  await win.keyboard.press('Escape')
  await expect(win.getByTestId('viewer')).toHaveCount(0)
})

test('opening the trash dialog stops the slideshow; cancelling keeps the same photo', async () => {
  await open('t1.jpg')
  await win.getByRole('button', { name: 'Slideshow' }).click()
  await win.keyboard.press('Delete')
  await expect(win.locator('dialog[open]')).toHaveCount(1)
  await win.waitForTimeout(3_500)
  await expect(name()).toHaveText('t1.jpg')
  await win.locator('dialog[open]').getByRole('button', { name: 'Cancel' }).click()
  await win.waitForTimeout(3_500)
  await expect(name()).toHaveText('t1.jpg')
  await win.keyboard.press('Escape')
})

test('arrow presses made while the viewer is still opening are not lost', async () => {
  await win.locator('.sidebar').getByText('Library').click()
  await tile('t1.jpg').dblclick()
  await win.keyboard.press('ArrowRight')
  await win.keyboard.press('ArrowRight')
  await expect(name()).toHaveText('t3.jpg')
  await expect(win.locator('.viewer-bar .pos')).toHaveText('3 / 4')
  await win.keyboard.press('Escape')
})

test('rating then moving on at once does not jump back', async () => {
  await open('t1.jpg')
  for (let i = 0; i < 3; i++) {
    await win.keyboard.press(String(i + 2))
    await win.keyboard.press('ArrowRight')
  }
  await expect(name()).toHaveText('t4.jpg')
  await win.waitForTimeout(1_000)
  await expect(name()).toHaveText('t4.jpg')
  await win.keyboard.press('Escape')
})

test('rotating updates the strip thumbnail of the current photo', async () => {
  await skipWithoutWebGL(win)
  await open('t3.jpg')
  const cur = win.locator('[data-testid="strip-item"].current img')
  await expect(cur).toHaveAttribute('src', /\?v=0$/)
  await win.keyboard.press(']')
  await expect(cur).toHaveAttribute('src', /\?v=[1-9]/)
  await win.keyboard.press('[')
  await expect(cur).toHaveAttribute('src', /\?v=0$/)
  await win.keyboard.press('Escape')
})

test('the viewer stays on the same photo while new, earlier photos arrive in its folder', async () => {
  await open('o1.jpg')
  await expect(win.locator('.viewer-bar .pos')).toHaveText('1 / 1')
  const dir = await win.evaluate(async (i) => (await window.picx.locateMedia(i))!.dir, await idOf('o1.jpg'))
  const t0 = new Date(2026, 4, 1, 9).getTime()
  for (let i = 0; i < 3; i++) {
    const f = join(dir, `early${i}.jpg`)
    await sharp({ create: { width: 300, height: 200, channels: 3, background: { r: 200, g: 20 * i, b: 20 } } }).jpeg().toFile(f)
    await utimes(f, new Date(t0 + i * 1000), new Date(t0 + i * 1000))
    await win.waitForTimeout(300)
  }
  await expect(win.locator('.viewer-bar .pos')).toHaveText('4 / 4', { timeout: 20_000 })
  await expect(name()).toHaveText('o1.jpg')
  await win.keyboard.press('Escape')
})

test('Delete moves the photo to the trash and shows the next; the last one closes the viewer', async () => {
  await open('t3.jpg')
  await win.keyboard.press('Delete')
  await win.getByTestId('confirm-ok').click()
  await expect(name()).toHaveText('t4.jpg')
  await expect(win.getByTestId('strip-item')).toHaveCount(3)
  expect(await readdir(trash)).toHaveLength(1)
  await win.keyboard.press('Delete') // last in the folder: the previous one shows
  await win.getByTestId('confirm-ok').click()
  await expect(name()).toHaveText('t2.jpg')
  for (let i = 0; i < 2; i++) {
    await expect(win.locator('dialog[open]')).toHaveCount(0)
    const del = win.locator('.viewer-bar').getByRole('button', { name: 'Delete', exact: true })
    await expect(del).toBeVisible()
    await expect(del).toHaveText(/Delete/) // a labelled button, not a bare icon
    await del.click()
    await win.getByTestId('confirm-ok').click()
  }
  await expect(win.getByTestId('viewer')).toHaveCount(0)
  expect(await readdir(trash)).toHaveLength(4)
})

test('the viewer toolbar stays on one line and its text is not selected by the double-click that opened it', async () => {
  await win.setViewportSize({ width: 1024, height: 760 })
  await win.locator('.sidebar').getByText('Library').click()
  await win.getByTestId('tile').first().dblclick()
  const bar = await win.locator('.viewer-bar').boundingBox()
  expect(bar!.height).toBeLessThan(56)
  expect(await win.evaluate(() => String(window.getSelection()))).toBe('')
  await win.keyboard.press('Escape')
  await win.setViewportSize({ width: 1400, height: 860 })
})
