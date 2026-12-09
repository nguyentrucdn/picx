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

let app: ElectronApplication
let win: Page
let ud: string

const tile = (n: string) => win.locator(`[data-testid="tile"][title="${n}"]`)
const slider = () => win.locator('.statusbar').getByLabel('Thumbnail size')
const width = async (): Promise<number> =>
  (await win.getByTestId('tile').first().boundingBox())!.width
const sidebar = (n: string) => win.locator('.sidebar').getByText(n)

async function launch(): Promise<void> {
  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0' }
  })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 800 })
}

test.beforeAll(async () => {
  const lib = await mkdtemp(join(tmpdir(), 'picx-ts-lib-'))
  ud = await mkdtemp(join(tmpdir(), 'picx-ts-ud-'))
  for (let i = 0; i < 90; i++) {
    const p = join(lib, `p${String(i).padStart(2, '0')}.jpg`)
    await sharp({
      create: {
        width: 900,
        height: 600,
        channels: 3,
        background: { r: (i * 37) % 255, g: (i * 71) % 255, b: 120 }
      }
    })
      .jpeg()
      .toFile(p)
    const d = new Date(2026, 5, 1, 9, 90 - i) // p00 is the newest: first in the grid
    await utimes(p, d, d)
  }
  await launch()
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.getByTestId('status')).toHaveText(/Up to date/, { timeout: 60_000 })
  await win.evaluate(() => window.picx.createAlbum('Trip'))
})
test.afterAll(async () => {
  await app.close()
})

test('the slider resizes every grid, and the size is remembered', async () => {
  const usual = await width()
  await slider().fill('100')
  await expect.poll(width).toBeLessThan(usual * 0.75)
  await slider().fill('400')
  await expect.poll(width).toBeGreaterThan(usual * 1.8)
  await expect(tile('p00.jpg').locator('img')).toHaveAttribute('src', /picx:\/\/preview\//)
  await sidebar('Folders').click()
  await win.getByTestId('dir-node').first().locator('.dir-name').click()
  await expect.poll(width).toBeGreaterThan(usual * 1.5)
  await sidebar('Albums').click()
  const card = async (): Promise<number> =>
    (await win.locator('.album-card').first().boundingBox())!.width
  const big = await card()
  await slider().fill('100')
  await expect.poll(card).toBeLessThan(big / 2)
  await app.close()
  await launch()
  await expect(slider()).toHaveValue('100')
  await expect.poll(width).toBeLessThan(usual * 0.75)
  await slider().dblclick()
  await expect(slider()).toHaveValue('180')
  await expect.poll(width).toBe(usual)
})

test('resizing keeps the same photos in view, and the keyboard stays with the photos', async () => {
  await sidebar('Library').click()
  await expect(tile('p00.jpg')).toBeVisible()
  await tile('p00.jpg').hover()
  await win.mouse.wheel(0, 900)
  const inView = (): Promise<string> =>
    win.getByTestId('grid').evaluate((g) => {
      const top = g.getBoundingClientRect().top
      return [...g.querySelectorAll('[data-testid=tile]')]
        .find((t) => t.getBoundingClientRect().bottom > top + 1)!
        .getAttribute('title')!
    })
  await expect.poll(inView).not.toBe('p00.jpg')
  const first = await inView()
  for (const size of ['300', '90', '240', '180']) {
    await slider().fill(size)
    await expect(tile(first)).toBeInViewport()
  }
  await slider().click()
  expect(await win.evaluate(() => document.activeElement?.tagName)).not.toBe('INPUT')
  await slider().dblclick()
})

test('the viewer’s folder strip has its own size', async () => {
  await sidebar('Albums').click()
  await sidebar('Library').click()
  await tile('p00.jpg').dblclick()
  const item = async (): Promise<number> =>
    (await win.getByTestId('strip-item').first().boundingBox())!.width
  await expect(win.getByTestId('strip-item').first()).toBeVisible()
  expect(await item()).toBe(84)
  await win.getByTestId('strip').getByLabel('Thumbnail size').fill('160')
  await expect.poll(item).toBe(160)
  await expect(win.locator('.strip-item.current')).toBeInViewport()
  await win.getByTestId('strip').getByLabel('Thumbnail size').dispatchEvent('pointerup')
  for (const dock of ['right', 'top', 'left', 'bottom', 'left']) {
    await win.getByTestId('strip-menu').click()
    for (const d of ['left', 'right', 'top', 'bottom'])
      await expect(win.getByText(`Dock ${d}`)).toBeInViewport({ ratio: 1 })
    await win.getByText(`Dock ${dock}`).click()
    await expect.poll(item).toBe(160)
    await expect(win.getByTestId('strip').getByLabel('Thumbnail size')).toBeInViewport({ ratio: 1 })
  }
  await win.keyboard.press('Escape')
  await expect(slider()).toHaveValue('180')
})

test('the small and big icons step the size; ⌘/Ctrl + scroll over the photos changes it too', async () => {
  await sidebar('Library').click()
  await slider().fill('180')
  await win.locator('.statusbar').getByRole('button', { name: 'Bigger thumbnails' }).click()
  await expect(slider()).toHaveValue('220')
  await win.locator('.statusbar').getByRole('button', { name: 'Smaller thumbnails' }).click()
  await win.locator('.statusbar').getByRole('button', { name: 'Smaller thumbnails' }).click()
  await expect(slider()).toHaveValue('140')

  const grid = (await win.getByTestId('grid').boundingBox())!
  await win.mouse.move(grid.x + grid.width / 2, grid.y + grid.height / 2)
  const top = await win.getByTestId('grid').evaluate((g) => g.scrollTop)
  await win.keyboard.down('Control')
  await win.mouse.wheel(0, -300) // up: bigger
  await win.keyboard.up('Control')
  await expect.poll(async () => Number(await slider().inputValue())).toBeGreaterThan(140)
  expect(await win.getByTestId('grid').evaluate((g) => g.scrollTop)).toBe(top) // it didn't scroll
  const now = Number(await slider().inputValue())
  await win.keyboard.down('Control')
  await win.mouse.wheel(0, 300)
  await win.keyboard.up('Control')
  await expect.poll(async () => Number(await slider().inputValue())).toBeLessThan(now)
  // and a plain scroll still scrolls
  await win.mouse.wheel(0, 400)
  await expect.poll(() => win.getByTestId('grid').evaluate((g) => g.scrollTop)).toBeGreaterThan(top)
})

test('…and over the viewer’s folder strip, its size', async () => {
  await win.getByTestId('grid').evaluate((g) => (g.scrollTop = 0))
  await tile('p00.jpg').dblclick()
  await win.getByTestId('strip-menu').click()
  await win.getByText('Dock bottom').click() // the icons are hidden in the narrow side strip
  const strip = win.getByTestId('strip').getByLabel('Thumbnail size')
  await expect(strip).toBeVisible()
  const before = Number(await strip.inputValue())
  await win.getByTestId('strip').getByRole('button', { name: 'Bigger thumbnails' }).click()
  await expect.poll(async () => Number(await strip.inputValue())).toBeGreaterThan(before)
  await expect(win.locator('.strip-item.current')).toBeInViewport()
  const box = (await win.locator('.strip-item.current').boundingBox())!
  await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  const mid = Number(await strip.inputValue())
  await win.keyboard.down('Control')
  await win.mouse.wheel(0, 300)
  await win.keyboard.up('Control')
  await expect.poll(async () => Number(await strip.inputValue())).toBeLessThan(mid)
  await win.keyboard.press('Escape')
})
