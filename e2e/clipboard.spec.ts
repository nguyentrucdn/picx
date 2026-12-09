import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import { existsSync, readdirSync } from 'fs'
import { mkdtemp, realpath, rename } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import type {} from '../src/preload/index.d'
import { skipWithoutWebGL } from './webgl'

let app: ElectronApplication
let win: Page
let inbox: string // stands in for the clipboard: pictures copied
let saved: string // stands in for ~/Pictures/picx Clipboard
let copied: string // what picx put on the clipboard

const dir = async (n: string): Promise<string> =>
  realpath(await mkdtemp(join(tmpdir(), `picx-clip-${n}-`)))
const cards = (): ReturnType<Page['locator']> => win.getByTestId('clip-card')
let n = 0
/** Copy a picture "in another app". */
const copy = async (colour: string, w = 120): Promise<void> => {
  const f = join(inbox, `.p${++n}.png`)
  await sharp({ create: { width: w, height: 80, channels: 3, background: colour } })
    .png()
    .toFile(f)
  await rename(f, join(inbox, `p${n}.png`)) // appears whole
}

test.beforeAll(async () => {
  const ud = await dir('ud')
  const lib = await dir('lib')
  inbox = await dir('in')
  saved = await dir('saved')
  copied = join(await dir('out'), 'c.png')
  await sharp({ create: { width: 60, height: 40, channels: 3, background: '#888' } })
    .jpeg()
    .toFile(join(lib, 'a.jpg'))
  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: {
      ...process.env,
      PICX_USER_DATA: ud,
      PICX_AUTO_ANALYSIS: '0',
      PICX_TEST_CLIPBOARD_IN: inbox,
      PICX_TEST_CLIPBOARD_FOLDER: saved,
      PICX_TEST_CLIPBOARD: copied
    }
  })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1400, height: 860 })
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.locator('[data-testid="tile"] img')).toHaveCount(1, { timeout: 30_000 })
  await win.locator('.sidebar').getByText('Clipboard').click()
})
test.afterAll(async () => {
  await app?.close()
})

test('off until turned on; then the pictures copied, newest first, each once', async () => {
  await expect(win.getByTestId('clip-off')).toBeVisible()
  await copy('#0f0')
  await win.waitForTimeout(600)
  await expect(cards()).toHaveCount(0)

  await win.getByTestId('set-keep-clipboard').check()
  await copy('#f00')
  await expect(cards()).toHaveCount(1)
  await copy('#00f', 200)
  await expect(cards()).toHaveCount(2)
  await expect(cards().first()).toContainText('200 × 80')
  // the red one again: to the top, not twice
  await copy('#f00')
  await expect(cards().first()).toContainText('120 × 80')
  await expect(cards()).toHaveCount(2)
  expect((await win.evaluate(() => window.picx.getSettings())).keepClipboard).toBe(true)
})

test('Copy puts it back; what the clipboard then gives back is the same picture, not a new one', async () => {
  await cards().nth(1).getByRole('button', { name: 'Copy' }).click() // the blue one
  await expect.poll(() => existsSync(copied)).toBe(true)
  expect((await sharp(copied).metadata()).width).toBe(200)
  await copy('#01f', 200) // as the clipboard stored it: a little different
  await expect(cards().first()).toContainText('200 × 80')
  await expect(cards()).toHaveCount(2)
})

test('Save to library: into the Clipboard folder, which joins the library; then Show in library', async () => {
  const card = cards().first()
  await card.getByRole('button', { name: 'Save to library' }).click()
  await expect(card.getByRole('button', { name: 'Show in library' })).toBeVisible({
    timeout: 30_000
  })
  expect(readdirSync(saved)).toEqual([
    expect.stringMatching(/^Clipboard \d{4}-\d\d-\d\d at \d\d\.\d\d\.\d\d\.png$/)
  ])
  expect((await win.evaluate(() => window.picx.listFolders())).map((f) => f.path)).toContain(saved)
  // saved once
  await card.getByRole('button', { name: 'Show in library' }).click()
  await expect(win.locator('.viewer-bar .name')).toHaveText(/^Clipboard /)
  await win.keyboard.press('Escape')
  await win.locator('.sidebar').getByText('Clipboard').click()
  expect(readdirSync(saved)).toHaveLength(1)
})

test('Send to phone while it is off: says so, and offers to open it', async () => {
  await cards().first().getByRole('button', { name: 'Send to phone' }).click()
  await expect(win.locator('.clip-offer')).toContainText('Send to phone is off')
  await win.getByRole('button', { name: 'Open Send to phone' }).click()
  await expect(win.getByTestId('sync-nav')).toHaveClass(/active/)
  await win.locator('.sidebar').getByText('Clipboard').click()
})

test('Send to phone: the Clipboard folder is sent, and the picture waits for the phone, even one saved before', async () => {
  await win.evaluate(() => window.picx.setPhoneSync(true))
  await copy('#ff0', 90)
  await expect(cards()).toHaveCount(3)
  await cards().first().getByRole('button', { name: 'Save to library' }).click()
  await expect(cards().first().getByRole('button', { name: 'Show in library' })).toBeVisible({
    timeout: 30_000
  })
  await cards().first().getByRole('button', { name: 'Send to phone' }).click()
  await expect(win.getByRole('status')).toHaveText('Saved, and waiting for your phone')
  const s = await win.evaluate(() => window.picx.phoneSync())
  expect(s.folders).toEqual([saved])
  expect(s.waiting).toBe(1)
  await win.evaluate(() => window.picx.setPhoneSync(false))
})

test('Edit: the clip itself, kept out of the library; the page then shows and copies the edited picture, and editing again starts from those edits', async () => {
  await skipWithoutWebGL(win)
  const files = readdirSync(saved).length
  const red = cards().filter({ hasText: '120 × 80' })
  await red.getByRole('button', { name: 'Edit' }).click()
  await expect(win.getByTestId('editor-done')).toBeEnabled({ timeout: 30_000 })
  await expect(win.getByRole('button', { name: 'Export…' })).toBeHidden()
  await win.getByTestId('slider-saturation').locator('input').fill('-100')
  await win.getByTestId('editor-done').click()
  await expect(win.getByTestId('editor')).toBeHidden()
  expect(readdirSync(saved)).toHaveLength(files) // not saved to the library

  await expect(red.locator('img')).toHaveAttribute('src', /^picx:\/\/clip\/[0-9a-f]{16}\?v=1$/)
  const shownGreen = await red.locator('img').evaluate(async (shown: HTMLImageElement) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.src = shown.src
    await img.decode()
    const c = new OffscreenCanvas(img.naturalWidth, img.naturalHeight)
    const x = c.getContext('2d')!
    x.drawImage(img, 0, 0)
    return x.getImageData(10, 10, 1, 1).data[1]
  })
  expect(shownGreen).toBeGreaterThan(40) // grey now, not red
  const green = async (): Promise<number> => (await sharp(copied).stats()).channels[1].mean
  await red.getByRole('button', { name: 'Copy' }).click()
  await expect.poll(green, { timeout: 15_000 }).toBeGreaterThan(40)
  await expect(cards()).toHaveCount(3)

  await red.getByRole('button', { name: 'Edit' }).click()
  await expect(win.getByTestId('slider-saturation').locator('input')).toHaveValue('-100')
  await win.getByRole('button', { name: 'Cancel' }).click()
  await expect(win.getByTestId('editor')).toBeHidden()
})

test('each picture says when it was copied', async () => {
  await expect(cards().first()).toContainText(/Copied \d{1,2}[:.]\d\d/)
})

test('delete: from the right-click menu, the button or the Delete key; Delete all asks first', async () => {
  await copy('#0ff', 70)
  await expect(cards()).toHaveCount(4)
  await app.evaluate(() => {
    ;(globalThis as { picxTestMenu?: { pick: string | null; shown?: string[] } }).picxTestMenu = {
      pick: 'Delete'
    }
  })
  await cards().first().click({ button: 'right' })
  const shown = await app.evaluate(
    () => (globalThis as { picxTestMenu?: { shown?: string[] } }).picxTestMenu?.shown
  )
  expect(shown).toEqual(
    expect.arrayContaining(['Copy', 'Save to library', 'Edit', 'Send to phone', 'Delete'])
  )
  await expect(cards()).toHaveCount(3)

  await cards().first().getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(cards()).toHaveCount(2)

  await cards().first().focus()
  await win.keyboard.press('Delete')
  await expect(cards()).toHaveCount(1)

  await win.getByRole('button', { name: 'Delete all' }).click()
  await win.getByRole('button', { name: 'Cancel' }).click()
  await expect(cards()).toHaveCount(1)
  await win.getByRole('button', { name: 'Delete all' }).click()
  await win.getByTestId('confirm-ok').click()
  await expect(cards()).toHaveCount(0)
  expect(readdirSync(saved).length).toBeGreaterThan(0) // what was saved to the library stays
})
