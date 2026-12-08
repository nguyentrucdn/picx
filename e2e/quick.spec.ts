import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, readFileSync } from 'fs'
import { copyFile, mkdir, mkdtemp, readdir, realpath, rename, rm, writeFile } from 'fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import type {} from '../src/preload/index.d'

let app: ElectronApplication
let ud: string
let out: string // a folder outside the library
let lib: string
let trash: string
let copied: string // stands in for the clipboard

const dir = async (n: string): Promise<string> => realpath(await mkdtemp(join(tmpdir(), `picx-q-${n}-`)))
const picture = (p: string, w = 300): Promise<unknown> => {
  const s = sharp({ create: { width: w, height: 200, channels: 3, background: '#48a' } })
  return (/\.tif$/.test(p) ? s.tiff() : s.jpeg()).toFile(p)
}

async function launch(...files: string[]): Promise<Page> {
  app = await electron.launch({
    args: [resolve('out/main/index.js'), ...files],
    env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0', PICX_TEST_TRASH_DIR: trash, PICX_TEST_CLIPBOARD: copied, PICX_TEST_SHARE: join(trash, 'shared.txt') }
  })
  return app.firstWindow()
}
const page = (kind: 'quick' | 'index'): Page | undefined => app.windows().find((w) => w.url().includes(`/${kind}.html`))
const waitPage = async (kind: 'quick' | 'index'): Promise<Page> => {
  await expect.poll(() => !!page(kind), { timeout: 15_000 }).toBe(true)
  return page(kind)!
}
/** As the system does when picx is running. */
const openFile = (...paths: string[]): Promise<void> =>
  app.evaluate(({ app: a }, ps) => {
    for (const p of ps) a.emit('open-file', { preventDefault: () => undefined }, p)
  }, paths)
const name = (w: Page) => w.locator('.viewer-bar .name')
const pos = (w: Page) => w.locator('.viewer-bar .pos')
const loaded = (w: Page) => expect.poll(() => w.locator('.stage img').evaluate((i: HTMLImageElement) => i.naturalWidth).catch(() => 0)).toBeGreaterThan(0)
const count = (table: string): number => {
  const d = new DatabaseSync(join(ud, 'library.db'))
  try {
    return (d.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n
  } finally {
    d.close()
  }
}

/** Add the library folder and wait for its three photos ("Up to date" also shows before the scan starts). */
const addLibrary = async (w: Page): Promise<void> => {
  await w.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect.poll(() => w.evaluate(() => window.picx.queryMedia({ sort: 'taken_asc' }, 0, 9).then((l) => l.filter((m) => m.thumbState === 'ready').length)), { timeout: 30_000 }).toBe(3)
  await expect(w.getByTestId('status')).toHaveText(/Up to date/, { timeout: 30_000 })
}

test.beforeEach(async () => {
  ud = await dir('ud')
  out = await dir('out')
  lib = await dir('lib')
  trash = await dir('trash')
  copied = join(await dir('clip'), 'c.png')
  for (const n of ['p1.jpg', 'p2.jpg', 'p10.jpg']) await picture(join(out, n))
  await mkdir(join(lib, 'trip'))
  for (const n of ['a.jpg', 'b.jpg', 'c.jpg']) await picture(join(lib, 'trip', n))
})
test.afterEach(async () => {
  await app.close().catch(() => undefined) // closing the last window may have quit it
})

test('a photo outside the library opens alone, with its folder, and changes nothing', async () => {
  const w = await launch(join(out, 'p2.jpg'))
  await expect(name(w)).toHaveText('p2.jpg')
  await expect(pos(w)).toHaveText('2 of 3')
  await loaded(w)
  await w.keyboard.press('ArrowRight')
  await expect(name(w)).toHaveText('p10.jpg')
  await w.keyboard.press('ArrowRight')
  await expect(name(w)).toHaveText('p10.jpg')
  await w.keyboard.press('ArrowLeft')
  await w.keyboard.press('ArrowLeft')
  await expect(name(w)).toHaveText('p1.jpg')
  await loaded(w)
  const fit = await w.getByTestId('zoom-readout').textContent()
  await w.keyboard.press('+')
  await expect(w.getByTestId('zoom-readout')).not.toHaveText(fit!)
  expect(page('index')).toBeUndefined()
  expect([count('media'), count('folders')]).toEqual([0, 0])
  expect((await readdir(out)).sort()).toEqual(['p1.jpg', 'p10.jpg', 'p2.jpg'])
})

test('another photo reuses the window; several at once show just those; Open picx shows the library', async () => {
  const w = await launch(join(out, 'p1.jpg'))
  await expect(pos(w)).toHaveText('1 of 3')
  await openFile(join(lib, 'trip', 'b.jpg'))
  await expect(name(w)).toHaveText('b.jpg')
  await expect(pos(w)).toHaveText('2 of 3')
  await openFile(join(out, 'p10.jpg'), join(lib, 'trip', 'a.jpg'))
  await expect(name(w)).toHaveText('p10.jpg')
  await expect(pos(w)).toHaveText('1 of 2')
  // Windows and Linux: a second launch hands over its files
  await app.evaluate(({ app: a }, f) => void a.emit('second-instance', {}, ['picx', f], '/'), join(out, 'p2.jpg'))
  await expect(name(w)).toHaveText('p2.jpg')
  expect(app.windows()).toHaveLength(1)
  await w.getByText('Open picx').click()
  await expect((await waitPage('index')).locator('.sidebar')).toBeVisible()
  await expect(name(w)).toHaveText('p2.jpg')
})

test('a library photo opens in the normal viewer, also when another is already open there', async () => {
  let w = await launch()
  await addLibrary(w)
  await openFile(join(lib, 'trip', 'b.jpg'))
  await expect(w.getByTestId('viewer')).toBeVisible()
  await expect(name(w)).toHaveText('b.jpg')
  await openFile(join(lib, 'trip', 'c.jpg'))
  await expect(name(w)).toHaveText('c.jpg')
  await w.keyboard.press('ArrowLeft')
  await expect(name(w)).toHaveText('b.jpg')
  await w.keyboard.press('Escape')
  await expect(w.getByTestId('viewer')).toBeHidden()
  // opening normally afterwards is not affected
  await w.locator('[data-testid="tile"][title="a.jpg"]').dblclick()
  await expect(name(w)).toHaveText('a.jpg')
  await app.close()
  w = await launch(join(lib, 'trip', 'c.jpg'))
  await expect(w.getByTestId('viewer')).toBeVisible()
  await expect(name(w)).toHaveText('c.jpg')
  expect(page('quick')).toBeUndefined()
})

test('Add folder to picx adds it and shows the photo in the library', async () => {
  const w = await launch(join(out, 'p2.jpg'))
  await expect(pos(w)).toHaveText('2 of 3')
  await w.getByText('Add folder to picx').click()
  const main = await waitPage('index')
  await expect(main.getByTestId('viewer')).toBeVisible({ timeout: 20_000 })
  await expect(name(main)).toHaveText('p2.jpg')
  await expect.poll(() => page('quick')).toBeUndefined()
  expect(count('media')).toBe(3)
})

test('videos play; unplayable videos, unreadable and missing photos say so; TIFF is shown', async () => {
  await copyFile(resolve('e2e/fixtures/clip.webm'), join(out, 'v1.webm'))
  await writeFile(join(out, 'v2.mkv'), 'not a video')
  await writeFile(join(out, 'q-broken.jpg'), 'not a photo')
  await picture(join(out, 'r.tif'))
  const w = await launch(join(out, 'v1.webm'))
  await expect(pos(w)).toHaveText('6 of 7')
  await rm(join(out, 'p10.jpg')) // after it was listed
  const v = w.locator('video')
  await expect.poll(() => v.evaluate((e: HTMLVideoElement) => e.currentTime)).toBeGreaterThan(0)
  await w.keyboard.press('ArrowRight')
  await expect(w.getByText('can’t be played here')).toBeVisible()
  await expect(w.getByText('Open in another app')).toBeVisible()
  await w.keyboard.press('ArrowLeft')
  await expect(v).toBeVisible()
  await w.keyboard.press('ArrowLeft')
  await expect(name(w)).toHaveText('r.tif')
  await loaded(w)
  await w.keyboard.press('ArrowLeft')
  await expect(name(w)).toHaveText('q-broken.jpg')
  await expect(w.getByText('can’t be shown')).toBeVisible()
  await w.keyboard.press('ArrowLeft')
  await expect(w.getByText('can’t be shown')).toBeVisible()
  await w.keyboard.press('ArrowLeft')
  await expect(name(w)).toHaveText('p2.jpg')
  await loaded(w)
  await w.locator('body').click({ position: { x: 5, y: 300 } })
  const closed = w.waitForEvent('close')
  await w.keyboard.press('Escape').catch(() => undefined)
  await closed
})

test('Settings explains how to make picx the default', async () => {
  const w = await launch()
  await w.evaluate((p) => window.picx.addFolderPath(p), lib)
  await w.locator('.sidebar').getByText('Settings').click()
  await expect(w.getByTestId('default-viewer')).toContainText('Open')
})

const size = async (): Promise<(number | undefined)[]> => {
  await expect.poll(() => existsSync(copied)).toBe(true)
  const m = await sharp(copied).metadata()
  await rm(copied)
  return [m.width, m.height]
}
const copyKey = process.platform === 'darwin' ? 'Meta+c' : 'Control+c'

test('Delete asks, moves the photo to the trash and shows the next; the last one closes the window', async () => {
  await writeFile(join(out, 'p2.mov'), 'its Live Photo clip')
  const w = await launch(join(out, 'p2.jpg'))
  await expect(pos(w)).toHaveText('2 of 3')
  await loaded(w)
  await w.keyboard.press('Delete')
  await expect(w.locator('dialog')).toContainText('Move “p2.jpg” to the trash?')
  await expect(w.locator('dialog')).toContainText('p2.mov')
  await w.getByText('Cancel').click()
  expect(await readdir(trash)).toEqual([])
  await w.getByLabel('Delete').click()
  await w.getByTestId('confirm-ok').click()
  await expect(name(w)).toHaveText('p10.jpg')
  await expect(pos(w)).toHaveText('2 of 2')
  expect((await readdir(out)).sort()).toEqual(['p1.jpg', 'p10.jpg'])
  expect(await readdir(trash)).toHaveLength(2)
  // at the end: the one before
  await w.keyboard.press('Delete')
  await w.getByTestId('confirm-ok').click()
  await expect(name(w)).toHaveText('p1.jpg')
  // a file that can't be moved stays, and says so
  await rename(join(out, 'p1.jpg'), join(out, 'x'))
  await w.keyboard.press('Delete')
  await w.getByTestId('confirm-ok').click()
  await expect(w.getByText('couldn’t be moved to the trash')).toBeVisible()
  await rename(join(out, 'x'), join(out, 'p1.jpg'))
  await openFile(join(out, 'p1.jpg'))
  await expect(w.getByText('couldn’t be moved to the trash')).toBeHidden()
  await loaded(w)
  await w.keyboard.press('Delete')
  const closed = w.waitForEvent('close')
  await w.getByTestId('confirm-ok').click().catch(() => undefined)
  await closed
})

test('rotating is only on screen; Copy copies the photo as shown; Info shows its details', async () => {
  const w = await launch(join(out, 'p2.jpg'))
  await loaded(w)
  const box = async (): Promise<{ width: number; height: number }> => (await w.locator('.stage img').boundingBox())!
  expect((await box()).width).toBeGreaterThan((await box()).height)
  await w.keyboard.press(copyKey)
  await expect(w.getByText('Copied')).toBeVisible()
  expect(await size()).toEqual([300, 200])
  const before = await sharp(join(out, 'p2.jpg')).metadata()
  await w.keyboard.press(']')
  await expect.poll(async () => (await box()).height > (await box()).width).toBe(true)
  await w.getByText('Copy', { exact: true }).click()
  expect(await size()).toEqual([200, 300])
  expect(await sharp(join(out, 'p2.jpg')).metadata()).toEqual(before)
  await w.keyboard.press('[')
  await expect.poll(async () => (await box()).width > (await box()).height).toBe(true)
  await w.keyboard.press('i')
  await expect(w.getByTestId('quick-info')).toContainText('300 × 200')
  await w.keyboard.press('ArrowRight')
  await expect(w.getByTestId('quick-info')).toContainText('p10.jpg')
})

test('every button fits in the narrowest window', async () => {
  const w = await launch(join(out, 'p2.jpg'))
  await loaded(w)
  await w.setViewportSize({ width: 720, height: 480 })
  for (const b of ['Copy', 'Add folder to picx', 'Open picx']) await expect(w.getByText(b, { exact: true })).toBeInViewport({ ratio: 1 })
})

test('a photo turned sideways still fits the window', async () => {
  await picture(join(out, 'wide.jpg'), 4000)
  const w = await launch(join(out, 'wide.jpg'))
  await loaded(w)
  await w.keyboard.press(']')
  await expect
    .poll(async () => {
      const i = (await w.locator('.stage img').boundingBox())!
      const s = (await w.locator('.stage').boundingBox())!
      return Math.round(i.height - s.height) === 0 && i.width <= s.width && Math.abs(i.y - s.y) < 1
    })
    .toBe(true)
})

test('the photos on either side are ready before they are shown', async () => {
  const w = await launch(join(out, 'p2.jpg'))
  await loaded(w)
  await expect(pos(w)).toHaveText('2 of 3')
  await w.waitForTimeout(700)
  for (const n of ['p1.jpg', 'p10.jpg']) await rename(join(out, n), join(out, `${n}.gone`)) // only what was loaded can show now
  await w.keyboard.press('ArrowRight')
  await expect(name(w)).toHaveText('p10.jpg')
  await loaded(w)
})

test('the main viewer copies photos, edited ones as edited', async () => {
  const w = await launch()
  await addLibrary(w)
  await openFile(join(lib, 'trip', 'a.jpg'))
  await expect(name(w)).toHaveText('a.jpg')
  await loaded(w)
  await w.keyboard.press(copyKey)
  await expect(w.getByText('Copied')).toBeVisible()
  expect(await size()).toEqual([300, 200])
  test.skip(!!process.env.PICX_E2E_NO_GPU, 'no WebGL here')
  await w.keyboard.press(']')
  await expect(w.locator('.stage img')).toHaveAttribute('src', /preview/)
  await w.getByLabel('Copy').click()
  expect(await size()).toEqual([200, 300])
})

test('the real clipboard gets a picture', async () => {
  test.skip(!process.env.CI, 'would replace what you last copied')
  copied = ''
  const w = await launch(join(out, 'p2.jpg'))
  await loaded(w)
  await w.keyboard.press(copyKey)
  await expect(w.getByText('Copied')).toBeVisible()
  expect(await app.evaluate(({ clipboard }) => clipboard.has('image/png'))).toBe(true)
})

test('the thumbnail strip is hidden until asked for, and is remembered', async () => {
  await copyFile(resolve('e2e/fixtures/clip.webm'), join(out, 'v.webm'))
  let w = await launch(join(out, 'p2.jpg'))
  await loaded(w)
  await expect(w.getByTestId('strip-item')).toHaveCount(0)
  await w.keyboard.press('s')
  await expect(w.getByTestId('strip-item')).toHaveCount(4)
  await expect.poll(() => w.locator('.strip-item img').evaluateAll((l) => l.every((i) => (i as HTMLImageElement).naturalWidth > 0))).toBe(true)
  await expect.poll(() => w.locator('.strip-item video').evaluate((v: HTMLVideoElement) => v.videoWidth)).toBeGreaterThan(0)
  await w.locator('.strip-item[title="p10.jpg"]').click()
  await expect(name(w)).toHaveText('p10.jpg')
  await app.close()
  w = await launch(join(out, 'p2.jpg'))
  await expect(w.getByTestId('strip-item')).toHaveCount(4)
})

test('the slideshow moves on by itself, and Esc stops it without closing', async () => {
  const w = await launch(join(out, 'p1.jpg'))
  await loaded(w)
  await w.getByLabel('Slideshow').click()
  await expect(name(w)).toHaveText('p2.jpg', { timeout: 6000 })
  await w.keyboard.press('Escape')
  await w.waitForTimeout(3500)
  await expect(name(w)).toHaveText('p2.jpg')
})

test('a Live Photo plays, here and in the library; one that can’t says so', async () => {
  for (const d of [out, join(lib, 'trip')]) await copyFile(resolve('e2e/fixtures/clip.webm'), join(d, d === out ? 'p2.mov' : 'b.mov'))
  await writeFile(join(out, 'p1.mov'), 'not a video')
  let w = await launch(join(out, 'p2.jpg'))
  await loaded(w)
  await expect(pos(w)).toHaveText('2 of 3')
  const plays = async (): Promise<void> => {
    await w.keyboard.press('l')
    await expect.poll(() => w.getByTestId('live-clip').evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0)
    await expect(w.getByTestId('live-clip')).toHaveCount(0, { timeout: 20_000 }) // back to the photo at the end
  }
  await plays()
  await w.keyboard.press('ArrowLeft')
  await w.getByText('LIVE').click()
  await expect(w.getByText('can’t be played here')).toBeVisible()
  await w.keyboard.press('ArrowRight')
  await w.keyboard.press('ArrowRight')
  await expect(name(w)).toHaveText('p10.jpg')
  await expect(w.getByText('LIVE')).toHaveCount(0)
  await app.close()
  w = await launch()
  await addLibrary(w)
  await openFile(join(lib, 'trip', 'b.jpg'))
  await loaded(w)
  await plays()
})

test('printing puts the photo alone on one page; sharing hands over the file', async () => {
  const w = await launch(join(out, 'p2.jpg'))
  await loaded(w)
  // the print window can't be driven: stand in for it, leaving the page as it would be printed
  await w.evaluate(() => (window.print = () => void (document.title = 'printing')))
  await w.keyboard.press(process.platform === 'darwin' ? 'Meta+p' : 'Control+p')
  await expect(w).toHaveTitle('printing')
  const pdf = Buffer.from(
    await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.printToPDF({ preferCSSPageSize: true })).toString('base64')),
    'base64'
  ).toString('latin1')
  expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(1)
  const [, pw, ph] = /\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/.exec(pdf)!
  expect(Number(pw)).toBeGreaterThan(Number(ph)) // a wide photo: landscape
  await w.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await expect(w.locator('.print-photo')).toHaveCount(0)
  await w.getByLabel('More').click()
  await expect(w.getByText('Print…')).toBeInViewport({ ratio: 1 })
  if (process.platform === 'darwin') {
    await w.getByText('Share…').click()
    await expect.poll(() => existsSync(join(trash, 'shared.txt'))).toBe(true)
    expect(readFileSync(join(trash, 'shared.txt'), 'utf8')).toBe(join(out, 'p2.jpg'))
  }
})

test('the main viewer’s More menu prints and shares, edits included', async () => {
  test.skip(!!process.env.PICX_E2E_NO_GPU, 'no WebGL here')
  const w = await launch()
  await w.setViewportSize({ width: 1024, height: 760 })
  await addLibrary(w)
  await openFile(join(lib, 'trip', 'a.jpg'))
  await loaded(w)
  await w.keyboard.press(']')
  await expect(w.locator('.stage img')).toHaveAttribute('src', /preview/)
  await w.evaluate(() => (window.print = () => void (document.title = 'printing')))
  await expect(w.getByLabel('More')).toBeInViewport({ ratio: 1 })
  await w.getByLabel('More').click()
  await w.getByText('Print…').click()
  await expect(w).toHaveTitle('printing')
  expect(await w.locator('.print-photo').evaluate((i: HTMLImageElement) => [i.naturalWidth, i.naturalHeight])).toEqual([200, 300])
  if (process.platform === 'darwin') {
    await w.getByLabel('More').click()
    await w.getByText('Share…').click()
    await expect.poll(() => existsSync(join(trash, 'shared.txt'))).toBe(true)
    const f = readFileSync(join(trash, 'shared.txt'), 'utf8')
    const m = await sharp(f).metadata()
    expect([m.width, m.height, m.format]).toEqual([200, 300, 'jpeg'])
  }
})
